-- =============================================================================
-- 6300: Phase 15 — pre-publish safety check for posts (approved by Jalen, Dec 20 2026).
-- Mirrors The Yard (migration 3700):
--   * Every new post (and every edited post text/photo) starts as 'screening', hidden from
--     everyone except its author and moderators.
--   * The post-submit Edge Function runs public.post_submit_screening as the author (database
--     banned-term screen, private.yard_screen), then OpenAI moderation on the text and photo
--     plus the meaning-based classifier, and records the result with
--     public.post_finish_screening (service role only):
--       published       – checks ran and found nothing
--       pending_review  – borderline/uncertain, or the checks could not run (fail closed)
--       rejected        – clearly disallowed, with a plain-language explanation
--   * Held posts appear in public.post_review_queue(); moderators (posts.moderate or
--     moderation.manage) approve or reject with public.moderate_held_post(). Rejecting needs a
--     reason. Every decision is written to the audit log.
--   * Posts that were already published before this migration stay published.
-- =============================================================================

alter table public.posts
  add column moderation_status text not null default 'published'
    check (moderation_status in ('screening', 'pending_review', 'published', 'rejected')),
  add column screening jsonb not null default '{}'::jsonb,
  add column rejection_reason text check (char_length(rejection_reason) <= 1000),
  add column moderation_note text check (char_length(moderation_note) <= 500),
  add column moderation_reviewed_by uuid references public.profiles (id) on delete set null,
  add column moderation_reviewed_at timestamptz,
  add column screening_submitted_at timestamptz;

comment on column public.posts.moderation_status is
  'Pre-publish safety check: screening (being checked), pending_review (held for a moderator), published, rejected. Only published posts are visible to other members.';

create index posts_moderation_queue_idx on public.posts (university_id, moderation_status)
  where moderation_status <> 'published';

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
    new.like_count := 0;
    new.share_count := 0;
    new.under_review_at := null;
    -- Phase 15: every new post waits for the safety check (post-submit) before anyone else sees it.
    new.moderation_status := 'screening';
    new.screening := '{}'::jsonb;
    new.rejection_reason := null;
    new.moderation_note := null;
    new.moderation_reviewed_by := null;
    new.moderation_reviewed_at := null;
    new.screening_submitted_at := null;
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
       or new.created_at is distinct from old.created_at
       or new.like_count is distinct from old.like_count
       or new.share_count is distinct from old.share_count
       or new.under_review_at is distinct from old.under_review_at
       or new.moderation_status is distinct from old.moderation_status
       or new.screening is distinct from old.screening
       or new.rejection_reason is distinct from old.rejection_reason
       or new.moderation_note is distinct from old.moderation_note
       or new.moderation_reviewed_by is distinct from old.moderation_reviewed_by
       or new.moderation_reviewed_at is distinct from old.moderation_reviewed_at
       or new.screening_submitted_at is distinct from old.screening_submitted_at then
      raise exception 'That post field can''t be changed' using errcode = '42501';
    end if;
    if new.body is distinct from old.body or new.image_path is distinct from old.image_path
       or new.event_id is distinct from old.event_id then
      new.edited_at := now();
    else
      new.edited_at := old.edited_at;
    end if;
  end if;

  -- Edited text or photo on a post that was already checked: hide it again until re-checked.
  if tg_op = 'UPDATE'
     and (new.body is distinct from old.body or new.image_path is distinct from old.image_path)
     and old.moderation_status <> 'screening' then
    new.moderation_status := 'screening';
    new.screening := '{}'::jsonb;
    new.rejection_reason := null;
    new.screening_submitted_at := null;
  end if;

  new.body := btrim(new.body);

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


-- -----------------------------------------------------------------------------
-- Visibility: other members only see published posts. Author and moderators see all states.
-- -----------------------------------------------------------------------------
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
               and (p.organization_id is null or private.can_view_org(p.organization_id))
               and p.under_review_at is null
               and p.moderation_status = 'published'
               and not private.is_blocked_between(auth.uid(), p.author_id)))
  );
$$;

create or replace function private.user_can_view_post(p_user_id uuid, p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.posts p
    join public.profiles u on u.id = p_user_id
    left join public.organizations o on o.id = p.organization_id
    where p.id = p_post_id
      and u.university_id = p.university_id
      and private.user_has_role_permission(p_user_id, 'posts.view', p.university_id)
      and (p.audience = 'university' or private.user_sees_member_events(p_user_id, p.university_id))
      and (p.organization_id is null or o.status = 'active')
      and p.under_review_at is null
      and p.moderation_status = 'published'
      and not private.is_blocked_between(p_user_id, p.author_id)
  );
$$;

alter policy "Members see posts they may see" on public.posts
  using (
    author_id = (select auth.uid())
    or (coalesce(university_id = any ((select private.permission_universities('posts.moderate'))::uuid[]), false))
    or ((coalesce(university_id = any ((select private.permission_universities('posts.view'))::uuid[]), false))
        and (audience = 'university' or (select private.viewer_sees_member_events()))
        and (organization_id is null or (select private.can_view_org(organization_id)))
        and under_review_at is null
        and moderation_status = 'published'
        and not coalesce(author_id = any ((select private.blocked_ids())::uuid[]), false))
  );

-- -----------------------------------------------------------------------------
-- Notifications about a new post wait until it is published.
-- -----------------------------------------------------------------------------
create or replace function private.notify_new_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_author public.profiles;
  v_org_name text;
  v_source text;
  v_from text;
  r record;
begin
  -- Posts held for review are announced only if they're published later (not here).
  -- Posts still being checked, held or rejected are announced only once published (trigger below).
  if new.under_review_at is not null or new.moderation_status <> 'published' then
    return null;
  end if;
  select * into v_author from public.profiles p where p.id = new.author_id;
  if v_author.id is null then
    return null;
  end if;
  if new.organization_id is not null then
    select o.name into v_org_name from public.organizations o where o.id = new.organization_id;
    v_source := 'organization:' || new.organization_id::text;
    v_from := coalesce(v_org_name, v_author.display_name);
  elsif v_author.account_type in ('faculty', 'staff', 'active_alum')
        or private.is_university_admin_user(v_author.id, new.university_id) then
    v_source := 'author:' || v_author.id::text;
    v_from := v_author.display_name;
  else
    return null;
  end if;

  for r in
    select distinct er.user_id
    from public.event_registrations er
    join public.events e on e.id = er.event_id
    where e.university_id = new.university_id
      and e.status = 'published' and e.ends_at > now()
      and (e.id = new.event_id
           or (new.organization_id is not null and e.organization_id = new.organization_id)
           or (new.organization_id is null and e.created_by = new.author_id))
      and er.user_id <> new.author_id
  loop
    continue when private.is_blocked_between(r.user_id, new.author_id);
    continue when not private.event_audience_allows(r.user_id, new.university_id, new.audience,
                                                    new.author_id);
    continue when exists (
      select 1 from public.notifications n
      where n.user_id = r.user_id and n.category = 'posts'
        and n.data ->> 'source' = v_source and n.created_at > now() - interval '24 hours');
    perform private.notify(r.user_id, 'posts', left('New post from ' || v_from, 120),
      left(regexp_replace(new.body, '\s+', ' ', 'g'), 140),
      jsonb_build_object('route', '/posts/' || new.id::text, 'post_id', new.id, 'source', v_source));
  end loop;
  return null;
end;
$$;
revoke all on function private.notify_new_post() from public;

create trigger posts_notify_published
  after update of moderation_status on public.posts
  for each row
  when (new.moderation_status = 'published' and old.moderation_status is distinct from 'published')
  execute function private.notify_new_post();

-- -----------------------------------------------------------------------------
-- Author submits a post for the safety check (called by the post-submit Edge Function with the
-- author's session). Returns {status, risk, labels, message}.
-- -----------------------------------------------------------------------------
create or replace function private.post_rejection_message(p_labels jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select format('Your post wasn''t published because it looks like it contains something that isn''t allowed (%s). '
                'Edit it and post again. If you think this is a mistake, contact your University Admin.',
                coalesce((select string_agg(replace(x, '/', ' or '), ', ')
                          from jsonb_array_elements_text(p_labels) x), 'not allowed content'));
$$;
revoke all on function private.post_rejection_message(jsonb) from public;

create or replace function public.post_submit_screening(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.posts;
  v_rule jsonb;
  v_message text;
begin
  select * into v_post from public.posts where id = p_post_id for update;
  if not found or v_post.author_id is distinct from auth.uid() then
    raise exception 'Post not found' using errcode = 'P0002';
  end if;
  if v_post.moderation_status <> 'screening' then
    return jsonb_build_object('status', v_post.moderation_status, 'message', v_post.rejection_reason);
  end if;

  v_rule := private.yard_screen(v_post.body);
  perform private.write_audit(v_post.university_id, 'post.submitted_for_check', 'posts',
    v_post.id::text, jsonb_build_object('risk', v_rule ->> 'risk', 'labels', v_rule -> 'labels'));

  if v_rule ->> 'risk' = 'high' then
    v_message := private.post_rejection_message(v_rule -> 'labels');
    update public.posts
       set moderation_status = 'rejected', screening = jsonb_build_object('rule', v_rule),
           rejection_reason = v_message, screening_submitted_at = now()
     where id = v_post.id;
    perform private.write_audit(v_post.university_id, 'post.rejected', 'posts', v_post.id::text,
      jsonb_build_object('by', 'text_screen', 'labels', v_rule -> 'labels'));
    return jsonb_build_object('status', 'rejected', 'risk', 'high', 'labels', v_rule -> 'labels',
                              'message', v_message);
  end if;

  update public.posts
     set screening = jsonb_build_object('rule', v_rule), screening_submitted_at = now(),
         rejection_reason = null
   where id = v_post.id;
  return jsonb_build_object('status', 'screening', 'risk', v_rule ->> 'risk', 'labels', v_rule -> 'labels');
end;
$$;
revoke all on function public.post_submit_screening(uuid) from public, anon;
grant execute on function public.post_submit_screening(uuid) to authenticated;

-- Records the automated result. Service role only (the post-submit Edge Function).
create or replace function public.post_finish_screening(p_post_id uuid, p_ai jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.posts;
  v_status text;
  v_message text;
  v_labels jsonb;
begin
  select * into v_post from public.posts where id = p_post_id for update;
  if not found then
    raise exception 'Post not found' using errcode = 'P0002';
  end if;
  if v_post.moderation_status <> 'screening' then
    return jsonb_build_object('status', v_post.moderation_status, 'message', v_post.rejection_reason);
  end if;
  v_labels := coalesce(p_ai -> 'categories', '[]'::jsonb);

  if coalesce((p_ai ->> 'high')::boolean, false) then
    v_status := 'rejected';
    v_message := private.post_rejection_message(v_labels);
  elsif coalesce((p_ai ->> 'available')::boolean, false) is false
        or coalesce((p_ai ->> 'flagged')::boolean, false)
        or v_post.screening -> 'rule' ->> 'risk' = 'uncertain'
        or v_post.screening -> 'rule' is null then
    v_status := 'pending_review';
  else
    v_status := 'published';
  end if;

  update public.posts
     set moderation_status = v_status,
         screening = v_post.screening || jsonb_build_object('ai', coalesce(p_ai, '{}'::jsonb)),
         rejection_reason = v_message
   where id = v_post.id;

  if v_status = 'rejected' then
    perform private.write_audit(v_post.university_id, 'post.rejected', 'posts', v_post.id::text,
      jsonb_build_object('by', 'ai_moderation', 'categories', v_labels));
    perform private.notify(v_post.author_id, 'account', 'Your post wasn''t published', v_message,
      jsonb_build_object('route', '/posts/' || v_post.id));
  elsif v_status = 'pending_review' then
    perform private.write_audit(v_post.university_id, 'post.held', 'posts', v_post.id::text,
      jsonb_build_object('ai_available', coalesce((p_ai ->> 'available')::boolean, false),
                         'rule_risk', v_post.screening -> 'rule' ->> 'risk',
                         'error', p_ai ->> 'error'));
    perform private.notify(v_post.author_id, 'account', 'Your post is being reviewed',
      'A University Admin will take a quick look at your post before it goes live.',
      jsonb_build_object('route', '/posts/' || v_post.id));
  else
    perform private.write_audit(v_post.university_id, 'post.published', 'posts', v_post.id::text,
      jsonb_build_object('by', 'ai_moderation'));
  end if;
  return jsonb_build_object('status', v_status, 'message', v_message);
end;
$$;
revoke all on function public.post_finish_screening(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.post_finish_screening(uuid, jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- Moderator queue: held posts, plus posts stuck in 'screening' for over 10 minutes (for example
-- if the app closed before the check finished). Those are never auto-published.
-- -----------------------------------------------------------------------------
create or replace function public.post_review_queue()
returns table (
  post_id          uuid,
  body             text,
  image_path       text,
  moderation_status text,
  author_id        uuid,
  author_name      text,
  organization_name text,
  queue_reason     text,
  screening        jsonb,
  rejection_reason text,
  submitted_at     timestamptz,
  created_at       timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_university uuid := private.current_university_id();
begin
  if not private.can_moderate_reports(v_university) then
    raise exception 'Only moderators can see posts waiting for review' using errcode = '42501';
  end if;
  return query
  select p.id, p.body, p.image_path, p.moderation_status, p.author_id,
         coalesce(nullif(pr.display_name, ''), 'Member'), o.name,
         case when p.moderation_status = 'screening' then 'stuck'
              when coalesce((p.screening -> 'ai' ->> 'available')::boolean, false) is false then 'check_unavailable'
              else 'held' end,
         p.screening, p.rejection_reason, p.screening_submitted_at, p.created_at
  from public.posts p
  left join public.profiles pr on pr.id = p.author_id
  left join public.organizations o on o.id = p.organization_id
  where p.university_id = v_university
    and (p.moderation_status = 'pending_review'
         or (p.moderation_status = 'screening'
             and coalesce(p.screening_submitted_at, p.edited_at, p.created_at) < now() - interval '10 minutes'))
  order by coalesce(p.screening_submitted_at, p.edited_at, p.created_at);
end;
$$;
revoke all on function public.post_review_queue() from public, anon;
grant execute on function public.post_review_queue() to authenticated;

-- Approve (publish) or reject a held post. Rejecting needs a reason. Both are audited.
create or replace function public.moderate_held_post(p_post_id uuid, p_action text, p_note text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post public.posts;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_message text;
begin
  select * into v_post from public.posts where id = p_post_id for update;
  if not found or not private.can_moderate_reports(v_post.university_id) then
    raise exception 'Only moderators can review posts' using errcode = '42501';
  end if;
  if p_action not in ('approve', 'reject') then
    raise exception 'Unknown action' using errcode = '22023';
  end if;
  if p_action = 'reject' and v_note is null then
    raise exception 'Add a reason for rejecting this post' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  if not (v_post.moderation_status in ('pending_review', 'screening')) then
    raise exception 'Only posts waiting for review can be decided' using errcode = '23514';
  end if;

  if p_action = 'approve' then
    update public.posts
       set moderation_status = 'published', rejection_reason = null, moderation_note = v_note,
           moderation_reviewed_by = auth.uid(), moderation_reviewed_at = now()
     where id = v_post.id;
    perform private.notify(v_post.author_id, 'account', 'Your post is live',
      'A University Admin approved your post.', jsonb_build_object('route', '/posts/' || v_post.id));
  else
    v_message := 'A University Admin reviewed your post and didn''t publish it: ' || v_note;
    update public.posts
       set moderation_status = 'rejected', rejection_reason = v_message, moderation_note = v_note,
           moderation_reviewed_by = auth.uid(), moderation_reviewed_at = now()
     where id = v_post.id;
    perform private.notify(v_post.author_id, 'account', 'Your post wasn''t published', v_message,
      jsonb_build_object('route', '/posts/' || v_post.id));
  end if;

  perform private.write_audit(v_post.university_id,
    case when p_action = 'approve' then 'post.review_approved' else 'post.review_rejected' end,
    'posts', v_post.id::text,
    jsonb_build_object('author_id', v_post.author_id, 'note', v_note,
                       'previous_status', v_post.moderation_status));
  return case when p_action = 'approve' then 'published' else 'rejected' end;
end;
$$;
revoke all on function public.moderate_held_post(uuid, text, text) from public, anon;
grant execute on function public.moderate_held_post(uuid, text, text) to authenticated;
