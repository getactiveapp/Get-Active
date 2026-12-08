-- =============================================================================
-- 2600: Phase 6 — posts by organizations and creators (spec §12, §14, §16, §23,
-- §26, §32). Phase 7 builds the campus feed, likes, shares and reports on top
-- of this table.
--
--   * Only Active Members, Faculty, Staff, Active Alum and University Admins
--     (posts.create) can publish. Enforced by RLS + trigger, not the UI (§16).
--   * A post can belong to an organization; only its managers can post for it,
--     and not while it is suspended.
--   * Audience follows the alumni rule: posts by Active Members or their
--     organizations (or linking a member event) are member content, hidden
--     from Alumni / Active Alum accounts; school posts are visible to all.
--   * Authors edit their own posts; authors, the organization's managers and
--     moderators (posts.moderate) delete. Deletions by others are audited.
--   * Followers of the organization are notified of new organization posts.
--   * Optional image (post-images bucket, private) and optional linked event
--     (chosen when posting; it can be removed later but not swapped).
-- =============================================================================

create table public.posts (
  id              uuid primary key default gen_random_uuid(),
  university_id   uuid not null references public.universities (id) on delete cascade,
  author_id       uuid not null references public.profiles (id) on delete cascade,
  organization_id uuid references public.organizations (id) on delete cascade,
  body            text not null check (char_length(btrim(body)) between 1 and 2000),
  image_path      text check (char_length(image_path) <= 512),
  event_id        uuid references public.events (id) on delete set null,
  audience        public.event_host_kind not null default 'member',
  edited_at       timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on column public.posts.audience is
  'university = school post (visible to alumni); member = Active Member content (hidden from alumni). Set by the database.';

create index posts_university_created_idx on public.posts (university_id, created_at desc);
create index posts_organization_created_idx on public.posts (organization_id, created_at desc);
create index posts_author_created_idx on public.posts (author_id, created_at desc);
create index posts_event_idx on public.posts (event_id);

create trigger posts_set_updated_at
  before update on public.posts
  for each row execute function private.set_updated_at();

create or replace function private.guard_post_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_recent integer;
  v_org public.organizations;
  v_event_kind public.event_host_kind;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.author_id := auth.uid();
    new.edited_at := null;
    new.created_at := now();
    select count(*) into v_recent from public.posts
    where author_id = auth.uid() and created_at > now() - interval '1 day';
    if v_recent >= 30 then
      raise exception 'You can publish up to 30 posts a day' using errcode = '54000';
    end if;
    if new.organization_id is not null then
      select * into v_org from public.organizations where id = new.organization_id;
      if not found or v_org.university_id <> new.university_id
         or not private.can_manage_org(new.organization_id) then
        raise exception 'You can only post for organizations you manage' using errcode = '42501';
      end if;
      if v_org.status <> 'active' then
        raise exception 'This organization is suspended and can''t post' using errcode = '23514';
      end if;
      new.audience := v_org.kind;
    else
      new.audience := case when private.is_school_host(auth.uid(), new.university_id)
                           then 'university'::public.event_host_kind else 'member' end;
    end if;
  else
    if new.author_id is distinct from old.author_id
       or new.university_id is distinct from old.university_id
       or new.organization_id is distinct from old.organization_id
       or new.event_id is distinct from old.event_id and new.event_id is not null
       or new.audience is distinct from old.audience
       or new.created_at is distinct from old.created_at then
      raise exception 'That post field can''t be changed' using errcode = '42501';
    end if;
    if new.body is distinct from old.body or new.image_path is distinct from old.image_path
       or new.event_id is distinct from old.event_id then
      new.edited_at := now();
    else
      new.edited_at := old.edited_at;
    end if;
  end if;

  new.body := btrim(new.body);

  -- A linked event must be one the author can see at the same university. A
  -- member event makes the post member content (alumni can't open it).
  if tg_op = 'INSERT' and new.event_id is not null then
    select e.host_kind into v_event_kind from public.events e
    where e.id = new.event_id and e.university_id = new.university_id and e.status = 'published';
    if not found then
      raise exception 'Link a published event from your university' using errcode = '23514';
    end if;
    if v_event_kind = 'member' then
      new.audience := 'member';
    end if;
  end if;

  if new.image_path is not null
     and new.image_path !~ ('^' || new.university_id::text || '/' || new.id::text || '/[A-Za-z0-9._-]{1,80}$') then
    raise exception 'Post images must be uploaded to the post''s own folder' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger posts_guard_write
  before insert or update on public.posts
  for each row execute function private.guard_post_write();

-- Followers hear about new organization posts.
create or replace function private.notify_organization_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_org public.organizations;
begin
  if new.organization_id is null then
    return null;
  end if;
  select * into v_org from public.organizations where id = new.organization_id;
  if not found or v_org.status <> 'active' then
    return null;
  end if;
  for r in
    select f.user_id from public.organization_followers f
    where f.organization_id = v_org.id
      and f.user_id is distinct from new.author_id
      and private.org_audience_allows(f.user_id, v_org.id)
      and (new.audience = 'university' or private.user_sees_member_events(f.user_id, new.university_id))
  loop
    perform private.notify(r.user_id, 'organizations', v_org.name || ' posted',
      left(new.body, 200),
      jsonb_build_object('route', '/organizations/' || v_org.id::text, 'organization_id', v_org.id,
                         'post_id', new.id));
  end loop;
  return null;
end;
$$;

create trigger posts_notify_followers
  after insert on public.posts
  for each row execute function private.notify_organization_post();

-- Moderation trail when someone other than the author removes a post.
create or replace function private.audit_post_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or old.author_id is not distinct from auth.uid()
     or not exists (select 1 from public.profiles p where p.id = old.author_id) then
    return null;
  end if;
  perform private.write_audit(old.university_id, 'post.deleted', 'posts', old.id::text,
    jsonb_build_object('author_id', old.author_id, 'organization_id', old.organization_id,
                       'excerpt', left(old.body, 120)));
  return null;
end;
$$;

create trigger posts_audit_delete
  after delete on public.posts
  for each row execute function private.audit_post_delete();

-- Can the signed-in user read this post?
create or replace function private.can_view_post(p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.posts p
    where p.id = p_post_id
      and (p.author_id = auth.uid()
           or private.has_permission('posts.moderate', p.university_id)
           or (private.has_permission('posts.view', p.university_id)
               and (p.audience = 'university' or private.viewer_sees_member_events())
               and (p.organization_id is null or private.can_view_org(p.organization_id))))
  );
$$;

revoke all on function private.can_view_post(uuid) from public;
grant execute on function private.can_view_post(uuid) to authenticated;

alter table public.posts enable row level security;
revoke all on public.posts from anon;

create policy "Members see posts they may see"
  on public.posts for select to authenticated
  using (
    author_id = (select auth.uid())
    or (select private.has_permission('posts.moderate', university_id))
    or ((select private.has_permission('posts.view', university_id))
        and (audience = 'university' or (select private.viewer_sees_member_events()))
        and (organization_id is null or (select private.can_view_org(organization_id))))
  );

create policy "Creators publish posts at their university"
  on public.posts for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and university_id = (select private.current_university_id())
    and (select private.has_permission('posts.create', university_id))
  );

create policy "Authors edit their posts"
  on public.posts for update to authenticated
  using (author_id = (select auth.uid()) and (select private.has_permission('posts.create', university_id)))
  with check (author_id = (select auth.uid()));

create policy "Authors, organization managers and moderators delete posts"
  on public.posts for delete to authenticated
  using (
    author_id = (select auth.uid())
    or (organization_id is not null and (select private.can_manage_org(organization_id)))
    or (select private.has_permission('posts.moderate', university_id))
  );

-- -----------------------------------------------------------------------------
-- Post images: private bucket, <university_id>/<post_id>/<file>. Authors upload.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('post-images', 'post-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_manage_post_folder(p_university text, p_post text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.posts p
    where p.id::text = p_post and p.university_id::text = p_university
      and (p.author_id = auth.uid()
           or (p.organization_id is not null and private.can_manage_org(p.organization_id))
           or private.has_permission('posts.moderate', p.university_id))
  );
$$;

create or replace function private.can_view_post_folder(p_university text, p_post text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.posts p
    where p.id::text = p_post and p.university_id::text = p_university
      and private.can_view_post(p.id)
  );
$$;

revoke all on function private.can_manage_post_folder(text, text) from public;
revoke all on function private.can_view_post_folder(text, text) from public;
grant execute on function private.can_manage_post_folder(text, text) to authenticated;
grant execute on function private.can_view_post_folder(text, text) to authenticated;

create policy "Post authors upload post images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'post-images'
    and array_length(storage.foldername(name), 1) = 2
    and (select private.can_manage_post_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

create policy "Post authors replace post images"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'post-images'
    and (select private.can_manage_post_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  )
  with check (
    bucket_id = 'post-images'
    and (select private.can_manage_post_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

create policy "Post managers delete post images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'post-images'
    and (select private.can_manage_post_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

create policy "Members see images of posts they can see"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'post-images'
    and (select private.can_view_post_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

revoke all on function private.guard_post_write() from public;
revoke all on function private.notify_organization_post() from public;
revoke all on function private.audit_post_delete() from public;
