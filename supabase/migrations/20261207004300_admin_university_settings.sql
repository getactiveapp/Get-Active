-- =============================================================================
-- 4300: Phase 10 — university settings and the audit log viewer (spec §15
-- "Manage campus information and settings", "Manage safety systems, restrictions,
-- and audit records", §42 "Campus information", "University settings", §44 audit
-- logs, §46 university-specific geofences).
--
-- University Admins already update their university, email rules and organization
-- limits through RLS (Phases 1, 2, 6). These triggers make every such change
-- validated and audited whichever path wrote it:
--   * universities: valid IANA time zone; slug and is_active stay platform-only
--     for signed-in clients; changes audited as university.settings_changed.
--   * university_email_rules: the example must fit the rule; at least one Student
--     rule always remains; audited as university.email_rule_added|changed|removed.
--   * university_organization_limits: audited as organization.limits_changed.
--   * public.admin_audit_log(category, before_id, limit): audit_log.view, newest
--     first, with actor and subject names.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- universities
-- -----------------------------------------------------------------------------
create or replace function private.guard_university_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select current_setting('role', true)) = 'authenticated'
     and (new.slug is distinct from old.slug or new.is_active is distinct from old.is_active) then
    raise exception 'Only Get Active can change a university''s web name or turn it off'
      using errcode = '42501';
  end if;
  if new.timezone is distinct from old.timezone
     and not exists (select 1 from pg_catalog.pg_timezone_names tz where tz.name = new.timezone) then
    raise exception 'Unknown time zone: %', new.timezone using errcode = '22023';
  end if;
  new.name := btrim(new.name);
  new.short_name := nullif(btrim(coalesce(new.short_name, '')), '');
  new.city := nullif(btrim(coalesce(new.city, '')), '');
  new.state := nullif(btrim(coalesce(new.state, '')), '');
  return new;
end;
$$;
revoke all on function private.guard_university_update() from public;

create trigger universities_guard_update
  before update on public.universities
  for each row execute function private.guard_university_update();

create or replace function private.audit_university_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changes jsonb;
begin
  select coalesce(jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value)), '{}'::jsonb)
    into v_changes
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o on o.key = n.key
  where n.key not in ('updated_at', 'created_at') and n.value is distinct from o.value;
  if v_changes <> '{}'::jsonb then
    perform private.write_audit(new.id, 'university.settings_changed', 'universities', new.id::text,
      jsonb_build_object('changes', v_changes));
  end if;
  return new;
end;
$$;
revoke all on function private.audit_university_update() from public;

create trigger universities_audit_update
  after update on public.universities
  for each row execute function private.audit_university_update();

-- -----------------------------------------------------------------------------
-- university_email_rules
-- -----------------------------------------------------------------------------
create or replace function private.check_university_email_rule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uni uuid := coalesce(new.university_id, old.university_id);
begin
  if tg_op in ('INSERT', 'UPDATE')
     and not private.email_matches_rule(new.example, new.university_id, new.account_type) then
    raise exception 'The example address must fit the rule (for example jdoe%@%)',
      coalesce(new.required_local_suffix, ''), new.domain using errcode = '23514';
  end if;
  if not exists (select 1 from public.university_email_rules er
                 where er.university_id = v_uni and er.account_type = 'student')
     and exists (select 1 from public.universities u where u.id = v_uni) then
    raise exception 'Keep at least one Student email rule so students can sign up'
      using errcode = '23514';
  end if;
  perform private.write_audit(v_uni,
    case tg_op when 'INSERT' then 'university.email_rule_added'
               when 'UPDATE' then 'university.email_rule_changed'
               else 'university.email_rule_removed' end,
    'university_email_rules', coalesce(new.id, old.id)::text,
    jsonb_build_object('before', case when tg_op <> 'INSERT' then to_jsonb(old) end,
                       'after', case when tg_op <> 'DELETE' then to_jsonb(new) end));
  return null;
end;
$$;
revoke all on function private.check_university_email_rule() from public;

create trigger university_email_rules_check
  after insert or update or delete on public.university_email_rules
  for each row execute function private.check_university_email_rule();

-- -----------------------------------------------------------------------------
-- university_organization_limits
-- -----------------------------------------------------------------------------
create or replace function private.audit_organization_limits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.max_organizations_per_active_member is distinct from old.max_organizations_per_active_member
     or new.max_officers_per_organization is distinct from old.max_officers_per_organization then
    perform private.write_audit(new.university_id, 'organization.limits_changed',
      'university_organization_limits', new.university_id::text,
      jsonb_build_object(
        'max_organizations_per_active_member', jsonb_build_object(
          'from', old.max_organizations_per_active_member, 'to', new.max_organizations_per_active_member),
        'max_officers_per_organization', jsonb_build_object(
          'from', old.max_officers_per_organization, 'to', new.max_officers_per_organization)));
  end if;
  return new;
end;
$$;
revoke all on function private.audit_organization_limits() from public;

create trigger university_organization_limits_audit
  after update on public.university_organization_limits
  for each row execute function private.audit_organization_limits();

-- -----------------------------------------------------------------------------
-- Audit log viewer
-- -----------------------------------------------------------------------------
create or replace function public.admin_audit_log(
  p_category  text default null,
  p_before_id bigint default null,
  p_limit     integer default 50
)
returns table (
  id           bigint,
  action       text,
  created_at   timestamptz,
  actor_id     uuid,
  actor_name   text,
  target_table text,
  target_id    text,
  subject_name text,
  metadata     jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uni uuid := private.current_university_id();
begin
  if v_uni is null or not private.has_permission('audit_log.view', v_uni) then
    raise exception 'Only University Admins can see audit records' using errcode = '42501';
  end if;
  if p_category is not null and p_category !~ '^[a-z_]{2,30}$' then
    raise exception 'Unknown category' using errcode = '22023';
  end if;
  return query
  select al.id, al.action, al.created_at, al.actor_id,
         case when al.actor_id is null then null else coalesce(nullif(ap.display_name, ''), 'Member') end,
         al.target_table, al.target_id,
         coalesce(
           (select nullif(sp.display_name, '') from public.profiles sp
            where al.target_table = 'profiles' and sp.id::text = al.target_id),
           (select nullif(sp.display_name, '') from public.profiles sp
            where sp.id::text = al.metadata ->> 'user_id'),
           (select e.title from public.events e
            where al.target_table = 'events' and e.id::text = al.target_id),
           (select o.name from public.organizations o
            where al.target_table = 'organizations' and o.id::text = al.target_id),
           (select yl.title from public.yard_listings yl
            where al.target_table = 'yard_listings' and yl.id::text = al.target_id)),
         al.metadata
  from public.audit_log al
  left join public.profiles ap on ap.id = al.actor_id
  where al.university_id = v_uni
    and (p_category is null or al.action like p_category || '.%')
    and (p_before_id is null or al.id < p_before_id)
  order by al.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;
revoke all on function public.admin_audit_log(text, bigint, integer) from public, anon;
grant execute on function public.admin_audit_log(text, bigint, integer) to authenticated;
