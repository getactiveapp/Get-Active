-- 5100: University announcements (spec §32 "University announcements", roadmap Phase 12).
--
--   * Permission announcements.send: University Admins have it; it is grantable, so an admin can give
--     it to a Faculty / Staff member through the Phase 10 permission grants (with a reason, audited).
--   * public.university_announcements: official posts to the whole school or chosen account types.
--     Written only by send_university_announcement / withdraw_university_announcement. Members see
--     the ones meant for them; senders also see withdrawn ones.
--   * Sending notifies every verified member in the audience through private.notify (category
--     university_announcements, so preferences and push apply). At most 10 per university per day.
--   * Every send and withdrawal is in the audit log (who, audience, recipient count, reason).
--   * admin_announcements(): history for senders with recipients, opened and push totals.

insert into public.permissions (key, description, grantable)
values ('announcements.send', 'Send official university announcements', true)
on conflict (key) do nothing;

insert into public.role_permissions (role, permission)
values ('university_admin', 'announcements.send')
on conflict do nothing;

create table public.university_announcements (
  id              uuid primary key default gen_random_uuid(),
  university_id   uuid not null references public.universities (id) on delete cascade,
  author_id       uuid references public.profiles (id) on delete set null,
  title           text not null check (char_length(btrim(title)) between 3 and 80),
  body            text not null check (char_length(btrim(body)) between 1 and 1000),
  -- Empty = everyone at the school.
  audience        public.account_type[] not null default '{}',
  recipient_count integer not null default 0 check (recipient_count >= 0),
  created_at      timestamptz not null default now(),
  withdrawn_at    timestamptz,
  withdrawn_by    uuid references public.profiles (id) on delete set null,
  withdraw_reason text check (char_length(withdraw_reason) <= 300)
);

comment on table public.university_announcements is
  'Official university announcements (spec §32). Written only by the send / withdraw RPCs.';

create index university_announcements_university_idx
  on public.university_announcements (university_id, created_at desc);
create index university_announcements_author_idx on public.university_announcements (author_id);
create index university_announcements_withdrawn_by_idx on public.university_announcements (withdrawn_by);

-- Is this announcement meant for the signed-in member?
create or replace function private.viewer_in_announcement_audience(
  p_university_id uuid, p_audience public.account_type[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.university_id = p_university_id
      and p.verification_status = 'verified'
      and (cardinality(p_audience) = 0 or p.account_type = any (p_audience)));
$$;
revoke all on function private.viewer_in_announcement_audience(uuid, public.account_type[]) from public;
grant execute on function private.viewer_in_announcement_audience(uuid, public.account_type[]) to authenticated;

alter table public.university_announcements enable row level security;
create policy "Members read announcements meant for them"
  on public.university_announcements for select to authenticated
  using (
    (withdrawn_at is null and private.viewer_in_announcement_audience(university_id, audience))
    or private.has_permission('announcements.send', university_id)
  );
-- No INSERT / UPDATE / DELETE policies: only the RPCs below write.
revoke all on public.university_announcements from anon;
revoke insert, update, delete on public.university_announcements from authenticated;

create or replace function public.send_university_announcement(
  p_title    text,
  p_body     text,
  p_audience public.account_type[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_uni uuid := private.current_university_id();
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_audience public.account_type[];
  v_id uuid;
  v_count integer := 0;
  r record;
begin
  if v_uid is null or v_uni is null
     or not private.has_permission('announcements.send', v_uni) then
    raise exception 'You don''t have permission to send university announcements' using errcode = '42501';
  end if;
  if char_length(v_title) not between 3 and 80 then
    raise exception 'The title needs 3 to 80 characters' using errcode = '22023';
  end if;
  if char_length(v_body) not between 1 and 1000 then
    raise exception 'The message needs 1 to 1000 characters' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct a order by a), '{}') into v_audience
  from unnest(coalesce(p_audience, '{}')) a;
  if cardinality(v_audience) = 6 then
    v_audience := '{}';  -- every account type = everyone
  end if;
  -- Serialize sends per school so the daily limit holds.
  perform pg_advisory_xact_lock(hashtext('announcements:' || v_uni::text));
  if (select count(*) from public.university_announcements ua
      where ua.university_id = v_uni and ua.created_at > now() - interval '24 hours') >= 10 then
    raise exception 'Your school has sent 10 announcements in the last 24 hours. Try again later.'
      using errcode = '54000';
  end if;

  insert into public.university_announcements (university_id, author_id, title, body, audience)
  values (v_uni, v_uid, v_title, v_body, v_audience)
  returning id into v_id;

  for r in
    select p.id from public.profiles p
    where p.university_id = v_uni and p.verification_status = 'verified' and p.id <> v_uid
      and (cardinality(v_audience) = 0 or p.account_type = any (v_audience))
  loop
    perform private.notify(r.id, 'university_announcements', v_title, left(v_body, 300),
      jsonb_build_object('route', '/announcements/' || v_id::text, 'announcement_id', v_id));
    v_count := v_count + 1;
  end loop;

  update public.university_announcements set recipient_count = v_count where id = v_id;
  perform private.write_audit(v_uni, 'announcement.sent', 'university_announcements', v_id::text,
    jsonb_build_object('title', v_title, 'audience', to_jsonb(v_audience), 'recipients', v_count));
  return jsonb_build_object('id', v_id, 'recipients', v_count);
end;
$$;
revoke all on function public.send_university_announcement(text, text, public.account_type[]) from public, anon;
grant execute on function public.send_university_announcement(text, text, public.account_type[]) to authenticated;

-- Take an announcement back (e.g. sent by mistake): hidden from members, its notifications and any
-- unsent pushes are removed. Needs a reason; audited.
create or replace function public.withdraw_university_announcement(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.university_announcements;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_removed integer;
begin
  select * into v_row from public.university_announcements ua where ua.id = p_id for update;
  if v_row.id is null or not private.has_permission('announcements.send', v_row.university_id) then
    raise exception 'Announcement not found' using errcode = 'P0002';
  end if;
  if v_row.withdrawn_at is not null then
    raise exception 'This announcement was already withdrawn' using errcode = '23514';
  end if;
  if char_length(v_reason) not between 3 and 300 then
    raise exception 'Give a reason (3 to 300 characters)' using errcode = '22023';
  end if;
  update public.university_announcements
     set withdrawn_at = now(), withdrawn_by = auth.uid(), withdraw_reason = v_reason
   where id = p_id;
  delete from public.notifications n
   where n.category = 'university_announcements' and n.data ->> 'announcement_id' = p_id::text;
  get diagnostics v_removed = row_count;
  perform private.write_audit(v_row.university_id, 'announcement.withdrawn', 'university_announcements',
    p_id::text, jsonb_build_object('reason', v_reason, 'notifications_removed', v_removed));
end;
$$;
revoke all on function public.withdraw_university_announcement(uuid, text) from public, anon;
grant execute on function public.withdraw_university_announcement(uuid, text) to authenticated;

-- History for senders: totals only (recipients, opened in the app, push outcomes).
create or replace function public.admin_announcements(p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uni uuid := private.current_university_id();
begin
  if v_uni is null or not private.has_permission('announcements.send', v_uni) then
    raise exception 'You don''t have permission to manage announcements' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(x.j order by x.created_at desc) from (
      select ua.created_at, jsonb_build_object(
        'id', ua.id,
        'title', ua.title,
        'body', ua.body,
        'audience', to_jsonb(ua.audience),
        'author_name', (select p.display_name from public.profiles p where p.id = ua.author_id),
        'created_at', ua.created_at,
        'recipient_count', ua.recipient_count,
        'withdrawn_at', ua.withdrawn_at,
        'withdraw_reason', ua.withdraw_reason,
        'opened_count', (select count(*) from public.notifications n
                         where n.category = 'university_announcements'
                           and n.data ->> 'announcement_id' = ua.id::text and n.read_at is not null),
        'push', coalesce((select jsonb_object_agg(s.status, s.n) from (
                  select o.status, count(*) as n
                  from private.push_outbox o
                  join public.notifications n on n.id = o.notification_id
                  where n.category = 'university_announcements'
                    and n.data ->> 'announcement_id' = ua.id::text
                  group by o.status) s), '{}'::jsonb)
      ) as j
      from public.university_announcements ua
      where ua.university_id = v_uni
      order by ua.created_at desc
      limit least(greatest(coalesce(p_limit, 30), 1), 100)
    ) x), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_announcements(integer) from public, anon;
grant execute on function public.admin_announcements(integer) to authenticated;

create index notifications_announcement_idx on public.notifications ((data ->> 'announcement_id'))
  where category = 'university_announcements';
