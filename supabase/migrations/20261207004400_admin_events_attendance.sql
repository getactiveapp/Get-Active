-- =============================================================================
-- 4400: Phase 10 — university event list and attendance corrections (spec §15
-- "Manage events, attendance", §22 "administrators can view attendance according
-- to permissions", §42 "Events and attendance").
--
--   * public.admin_event_list(scope, search, limit, offset)
--       events.manage_any, attendance.view_university or analytics.view_university
--       (Faculty see it through university analytics). Aggregate counts per event,
--       never who attended. Drafts stay private to their creators.
--   * public.reinstate_attendance(attendance_id, reason)
--       University Admins only: undo a removed check-in (or a rejected manual
--       request) when it was a mistake. Audited; the member is told. Hosts still
--       can't create or change attendance (Phase 5 decision).
--   * public.attendance_corrections(event_id)
--       University Admins (audit_log.view): removals, reinstatements and manual
--       decisions for one event, from the audit log.
-- =============================================================================

create or replace function public.admin_event_list(
  p_scope  text default 'upcoming',
  p_search text default null,
  p_limit  integer default 30,
  p_offset integer default 0
)
returns table (
  id                uuid,
  title             text,
  starts_at         timestamptz,
  ends_at           timestamptz,
  status            public.event_status,
  host_kind         public.event_host_kind,
  host_name         text,
  organization_name text,
  location_name     text,
  capacity          integer,
  registrations     integer,
  check_ins         integer,
  pending_check_ins integer,
  removed_check_ins integer,
  featured          boolean,
  has_check_in_area boolean,
  total_count       bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uni    uuid := private.current_university_id();
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
begin
  if v_uni is null or not (
       private.has_permission('events.manage_any', v_uni)
       or private.has_permission('attendance.view_university', v_uni)
       or private.has_permission('analytics.view_university', v_uni)) then
    raise exception 'Only University Admins and authorized Faculty can see every event'
      using errcode = '42501';
  end if;
  if p_scope not in ('upcoming', 'past', 'cancelled') then
    raise exception 'Unknown list' using errcode = '22023';
  end if;
  if v_search is not null and char_length(v_search) > 100 then
    raise exception 'Search is too long' using errcode = '22023';
  end if;
  return query
  select e.id, e.title, e.starts_at, e.ends_at, e.status, e.host_kind, e.host_name, o.name,
         e.location_name, e.capacity, e.going_count,
         (select count(*)::integer from public.event_attendance a where a.event_id = e.id and a.status = 'verified'),
         (select count(*)::integer from public.event_attendance a where a.event_id = e.id and a.status = 'pending'),
         (select count(*)::integer from public.event_attendance a where a.event_id = e.id and a.status = 'revoked'),
         exists (select 1 from public.event_features f where f.event_id = e.id),
         exists (select 1 from public.event_geofences g where g.event_id = e.id),
         count(*) over ()
  from public.events e
  left join public.organizations o on o.id = e.organization_id
  where e.university_id = v_uni
    and case p_scope
          when 'upcoming' then e.status = 'published' and e.ends_at > now()
          when 'past' then e.status = 'published' and e.ends_at <= now()
          else e.status = 'cancelled' end
    and (v_search is null or e.title ilike '%' || v_search || '%'
         or e.host_name ilike '%' || v_search || '%'
         or coalesce(e.location_name, '') ilike '%' || v_search || '%')
  order by case when p_scope = 'upcoming' then e.starts_at end asc,
           case when p_scope <> 'upcoming' then e.starts_at end desc,
           e.id
  limit least(greatest(coalesce(p_limit, 30), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.admin_event_list(text, text, integer, integer) from public, anon;
grant execute on function public.admin_event_list(text, text, integer, integer) to authenticated;

create or replace function public.reinstate_attendance(p_attendance_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    public.event_attendance%rowtype;
  v_reason text;
  v_title  text;
begin
  select * into v_row from public.event_attendance ea where ea.id = p_attendance_id for update;
  if not found or not private.is_university_admin(v_row.university_id) then
    raise exception 'Only University Admins can restore a check-in' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);
  if v_row.status <> 'revoked' then
    raise exception 'Only removed check-ins can be restored' using errcode = '23514';
  end if;
  if v_row.user_id = auth.uid() then
    raise exception 'You can''t restore your own check-in' using errcode = '42501';
  end if;
  update public.event_attendance
  set status = 'verified', revoked_at = null, revoked_by = null, revoke_reason = null,
      reviewed_at = now(), reviewed_by = auth.uid()
  where id = p_attendance_id;
  perform private.write_audit(v_row.university_id, 'attendance.reinstated', 'event_attendance',
    p_attendance_id::text,
    jsonb_build_object('event_id', v_row.event_id, 'user_id', v_row.user_id, 'reason', v_reason,
                       'method', v_row.method, 'previous_reason', v_row.revoke_reason));
  select e.title into v_title from public.events e where e.id = v_row.event_id;
  perform private.notify(v_row.user_id, 'attendance', 'Check-in restored: ' || coalesce(v_title, 'event'),
    'A University Admin restored this check-in: ' || v_reason,
    jsonb_build_object('route', '/attendance'));
end;
$$;
revoke all on function public.reinstate_attendance(uuid, text) from public, anon;
grant execute on function public.reinstate_attendance(uuid, text) to authenticated;

create or replace function public.attendance_corrections(p_event_id uuid)
returns table (
  id          bigint,
  action      text,
  created_at  timestamptz,
  actor_name  text,
  member_name text,
  reason      text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uni uuid;
begin
  select e.university_id into v_uni from public.events e where e.id = p_event_id;
  if v_uni is null or not private.is_university_admin(v_uni)
     or not private.has_permission('audit_log.view', v_uni) then
    raise exception 'Only University Admins can see attendance corrections' using errcode = '42501';
  end if;
  return query
  select al.id, al.action, al.created_at,
         coalesce(nullif(ap.display_name, ''), case when al.actor_id is null then null else 'Member' end),
         coalesce(nullif(mp.display_name, ''), 'Member'),
         coalesce(al.metadata ->> 'reason', al.metadata ->> 'note')
  from public.audit_log al
  left join public.profiles ap on ap.id = al.actor_id
  left join public.profiles mp on mp.id::text = al.metadata ->> 'user_id'
  where al.university_id = v_uni
    and al.action in ('attendance.revoked', 'attendance.reinstated', 'attendance.manual_approved',
                      'attendance.manual_rejected')
    and al.metadata ->> 'event_id' = p_event_id::text
  order by al.id desc
  limit 100;
end;
$$;
revoke all on function public.attendance_corrections(uuid) from public, anon;
grant execute on function public.attendance_corrections(uuid) to authenticated;
