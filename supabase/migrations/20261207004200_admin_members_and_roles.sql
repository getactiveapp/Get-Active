-- =============================================================================
-- 4200: Phase 10 — members and roles for University Admins (spec §15 "Manage
-- users and roles", §42 "Users and roles", §10 "Approve Active Member applications
-- when authorized", §44 audit logs).
--
--   * admin_list_members / admin_member         users.manage
--   * admin_set_university_admin                roles.manage; only verified Faculty
--                                               or Staff of the same school; never
--                                               leaves a school without an admin
--   * admin_grant_permission / admin_revoke_permission  roles.manage; grantable
--                                               permissions only (existing trigger)
--   * admin_change_account_type                 users.manage; Faculty <-> Staff only,
--                                               and the email must fit the new rule
--   * admin_set_verification                    users.manage; remove or restore a
--                                               member's verification, with a reason
-- Every change is audited with the reason and the member gets an Account notice.
-- A validation trigger on university_admins applies the same rules to direct
-- (RLS) writes by signed-in admins.
-- =============================================================================

create or replace function private.require_reason(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 or char_length(btrim(p_reason)) > 300 then
    raise exception 'Give a short reason (3–300 characters)' using errcode = '22023';
  end if;
  return btrim(p_reason);
end;
$$;
revoke all on function private.require_reason(text) from public;

-- -----------------------------------------------------------------------------
-- University Admin assignments: validation for every path
-- -----------------------------------------------------------------------------
create or replace function private.validate_university_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Appointing (or re-activating): signed-in admins may only appoint verified
  -- Faculty or Staff of the same school. The first admin of a school is created
  -- with the service role / SQL editor (AUTH_AND_ACCOUNTS.md "Bootstrap").
  if (tg_op = 'INSERT' and new.revoked_at is null)
     or (tg_op = 'UPDATE' and new.revoked_at is null and old.revoked_at is not null) then
    if (select current_setting('role', true)) = 'authenticated' and not exists (
      select 1 from public.profiles p
      where p.id = new.user_id and p.university_id = new.university_id
        and p.verification_status = 'verified' and p.account_type in ('faculty', 'staff')
    ) then
      raise exception 'Only verified Faculty or Staff at this university can be University Admins'
        using errcode = '23514';
    end if;
  end if;
  -- Removing: a school always keeps at least one University Admin.
  if tg_op = 'UPDATE' and new.revoked_at is not null and old.revoked_at is null
     and not exists (
       select 1 from public.university_admins ua
       where ua.university_id = new.university_id and ua.revoked_at is null and ua.id <> new.id
     ) then
    raise exception 'A university needs at least one University Admin' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.validate_university_admin() from public;

create trigger university_admins_validate
  before insert or update on public.university_admins
  for each row execute function private.validate_university_admin();

-- -----------------------------------------------------------------------------
-- Member directory
-- -----------------------------------------------------------------------------
create or replace function public.admin_list_members(
  p_search       text default null,
  p_account_type public.account_type default null,
  p_status       public.verification_status default null,
  p_admins_only  boolean default false,
  p_limit        integer default 50,
  p_offset       integer default 0
)
returns table (
  id                  uuid,
  display_name        text,
  username            text,
  email               text,
  avatar_path         text,
  account_type        public.account_type,
  verification_status public.verification_status,
  job_title           text,
  graduation_year     smallint,
  is_admin            boolean,
  grant_count         integer,
  created_at          timestamptz,
  total_count         bigint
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
  if v_uni is null or not private.has_permission('users.manage', v_uni) then
    raise exception 'Only University Admins can see the member directory' using errcode = '42501';
  end if;
  if v_search is not null and char_length(v_search) > 100 then
    raise exception 'Search is too long' using errcode = '22023';
  end if;
  return query
  with m as (
    select p.*, u.email::text as email,
           exists (select 1 from public.university_admins ua where ua.user_id = p.id
                   and ua.university_id = v_uni and ua.revoked_at is null) as is_admin
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.university_id = v_uni
      and (p_account_type is null or p.account_type = p_account_type)
      and (p_status is null or p.verification_status = p_status)
      and (v_search is null
           or p.display_name ilike '%' || v_search || '%'
           or p.username::text ilike '%' || v_search || '%'
           or u.email::text ilike '%' || v_search || '%')
  )
  select m.id, m.display_name, m.username::text, m.email, m.avatar_path, m.account_type,
         m.verification_status, m.job_title, m.graduation_year, m.is_admin,
         (select count(*)::integer from public.user_permission_grants g
          where g.user_id = m.id and g.university_id = v_uni and g.revoked_at is null
            and (g.expires_at is null or g.expires_at > now())),
         m.created_at,
         count(*) over ()
  from m
  where not p_admins_only or m.is_admin
  order by (m.verification_status = 'pending') desc, lower(m.display_name), m.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.admin_list_members(text, public.account_type, public.verification_status, boolean, integer, integer) from public, anon;
grant execute on function public.admin_list_members(text, public.account_type, public.verification_status, boolean, integer, integer) to authenticated;

create or replace function public.admin_member(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uni uuid := private.current_university_id();
  v_p   public.profiles;
begin
  if v_uni is null or not private.has_permission('users.manage', v_uni) then
    raise exception 'Only University Admins can see member details' using errcode = '42501';
  end if;
  select * into v_p from public.profiles p where p.id = p_user_id and p.university_id = v_uni;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', v_p.id,
    'display_name', v_p.display_name,
    'username', v_p.username,
    'email', (select u.email from auth.users u where u.id = v_p.id),
    'email_confirmed', (select u.email_confirmed_at is not null from auth.users u where u.id = v_p.id),
    'avatar_path', v_p.avatar_path,
    'account_type', v_p.account_type,
    'verification_status', v_p.verification_status,
    'verification_note', v_p.verification_note,
    'verified_at', v_p.verified_at,
    'job_title', v_p.job_title,
    'graduation_year', v_p.graduation_year,
    'created_at', v_p.created_at,
    'is_self', v_p.id = auth.uid(),
    'admin', (select jsonb_build_object('granted_at', ua.granted_at,
                                        'granted_by', nullif(gp.display_name, ''))
              from public.university_admins ua
              left join public.profiles gp on gp.id = ua.granted_by
              where ua.user_id = v_p.id and ua.university_id = v_uni and ua.revoked_at is null),
    'admin_count', (select count(*) from public.university_admins ua
                    where ua.university_id = v_uni and ua.revoked_at is null),
    'grants', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.id, 'permission', g.permission, 'granted_at', g.granted_at,
               'expires_at', g.expires_at, 'granted_by', nullif(gp.display_name, ''))
             order by g.granted_at desc)
      from public.user_permission_grants g
      left join public.profiles gp on gp.id = g.granted_by
      where g.user_id = v_p.id and g.university_id = v_uni and g.revoked_at is null
        and (g.expires_at is null or g.expires_at > now())), '[]'::jsonb),
    'role_permissions', coalesce((
      select jsonb_agg(rp.permission order by rp.permission)
      from public.role_permissions rp
      where rp.role = v_p.account_type::text::public.app_role), '[]'::jsonb),
    'yard_restriction', (
      select jsonb_build_object('id', r.id, 'reason', r.reason, 'ends_at', r.ends_at,
                                'automatic', r.automatic)
      from public.yard_restrictions r
      where r.user_id = v_p.id and r.lifted_at is null and (r.ends_at is null or r.ends_at > now())
      order by r.created_at desc limit 1),
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'role', om.role,
                                          'status', o.status) order by o.name)
      from public.organization_members om
      join public.organizations o on o.id = om.organization_id
      where om.user_id = v_p.id), '[]'::jsonb),
    'counts', jsonb_build_object(
      'events_created', (select count(*) from public.events e where e.created_by = v_p.id),
      'posts', (select count(*) from public.posts po where po.author_id = v_p.id),
      'check_ins', (select count(*) from public.event_attendance a
                    where a.user_id = v_p.id and a.status = 'verified'),
      'yard_listings', (select count(*) from public.yard_listings yl where yl.seller_id = v_p.id)
    ),
    'audit', case when private.has_permission('audit_log.view', v_uni) then coalesce((
      select jsonb_agg(x order by x.created_at desc) from (
        select al.id, al.action, al.created_at, nullif(ap.display_name, '') as actor_name,
               al.metadata ->> 'reason' as reason
        from public.audit_log al
        left join public.profiles ap on ap.id = al.actor_id
        where al.university_id = v_uni
          and (al.target_id = v_p.id::text or al.metadata ->> 'user_id' = v_p.id::text)
        order by al.created_at desc
        limit 20) x), '[]'::jsonb) end
  );
end;
$$;
revoke all on function public.admin_member(uuid) from public, anon;
grant execute on function public.admin_member(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Appoint / remove a University Admin
-- -----------------------------------------------------------------------------
create or replace function public.admin_set_university_admin(
  p_user_id uuid,
  p_make    boolean,
  p_reason  text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uni    uuid := private.current_university_id();
  v_reason text;
  v_p      public.profiles;
  v_row    public.university_admins;
begin
  if v_uni is null or not private.has_permission('roles.manage', v_uni) then
    raise exception 'Only University Admins can change admin roles' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);
  select * into v_p from public.profiles p where p.id = p_user_id and p.university_id = v_uni;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  select * into v_row from public.university_admins ua
  where ua.user_id = p_user_id and ua.university_id = v_uni and ua.revoked_at is null;

  if p_make then
    if v_row.id is not null then
      raise exception 'This member is already a University Admin' using errcode = '23505';
    end if;
    if v_p.verification_status <> 'verified' or v_p.account_type not in ('faculty', 'staff') then
      raise exception 'Only verified Faculty or Staff can be University Admins' using errcode = '23514';
    end if;
    insert into public.university_admins (university_id, user_id, granted_by)
    values (v_uni, p_user_id, auth.uid());
    perform private.write_audit(v_uni, 'admin.appointed', 'profiles', p_user_id::text,
      jsonb_build_object('user_id', p_user_id, 'reason', v_reason));
    perform private.notify(p_user_id, 'account', 'You''re now a University Admin',
      'You can manage members, events, moderation and settings for your university.',
      jsonb_build_object('route', '/dashboard'));
  else
    if v_row.id is null then
      raise exception 'This member isn''t a University Admin' using errcode = 'P0002';
    end if;
    update public.university_admins
    set revoked_at = now(), revoked_by = auth.uid()
    where id = v_row.id;
    perform private.write_audit(v_uni, 'admin.removed', 'profiles', p_user_id::text,
      jsonb_build_object('user_id', p_user_id, 'reason', v_reason));
    perform private.notify(p_user_id, 'account', 'University Admin role removed', v_reason,
      jsonb_build_object('route', '/profile'));
  end if;
end;
$$;
revoke all on function public.admin_set_university_admin(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_university_admin(uuid, boolean, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Individual permission grants ("when authorized" cases)
-- -----------------------------------------------------------------------------
create or replace function public.admin_grant_permission(
  p_user_id    uuid,
  p_permission text,
  p_expires_at timestamptz,
  p_reason     text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uni    uuid := private.current_university_id();
  v_reason text;
  v_p      public.profiles;
  v_desc   text;
  v_id     uuid;
begin
  if v_uni is null or not private.has_permission('roles.manage', v_uni) then
    raise exception 'Only University Admins can grant permissions' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);
  if p_user_id = auth.uid() then
    raise exception 'You can''t grant permissions to yourself' using errcode = '42501';
  end if;
  select * into v_p from public.profiles p where p.id = p_user_id and p.university_id = v_uni;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  select pm.description into v_desc from public.permissions pm
  where pm.key = p_permission and pm.grantable;
  if v_desc is null then
    raise exception 'That permission can''t be granted to individuals' using errcode = '42501';
  end if;
  if v_p.verification_status <> 'verified' then
    raise exception 'Only verified members can be granted permissions' using errcode = '23514';
  end if;
  if exists (select 1 from public.role_permissions rp
             where rp.role = v_p.account_type::text::public.app_role and rp.permission = p_permission) then
    raise exception 'This member already has that permission through their account type'
      using errcode = '23505';
  end if;
  if p_expires_at is not null and (p_expires_at <= now() or p_expires_at > now() + interval '2 years') then
    raise exception 'Pick an end date in the next 2 years, or no end date' using errcode = '22023';
  end if;
  if exists (select 1 from public.user_permission_grants g
             where g.user_id = p_user_id and g.university_id = v_uni and g.permission = p_permission
               and g.revoked_at is null and (g.expires_at is null or g.expires_at > now())) then
    raise exception 'This member already has that permission' using errcode = '23505';
  end if;
  -- An expired grant still occupies the "one active row" index until revoked.
  update public.user_permission_grants g
  set revoked_at = now(), revoked_by = auth.uid()
  where g.user_id = p_user_id and g.university_id = v_uni and g.permission = p_permission
    and g.revoked_at is null;

  insert into public.user_permission_grants (user_id, university_id, permission, granted_by, expires_at)
  values (p_user_id, v_uni, p_permission, auth.uid(), p_expires_at)
  returning id into v_id;
  perform private.write_audit(v_uni, 'permission.granted', 'user_permission_grants', v_id::text,
    jsonb_build_object('user_id', p_user_id, 'permission', p_permission,
                       'expires_at', p_expires_at, 'reason', v_reason));
  perform private.notify(p_user_id, 'account', 'New permission: ' || v_desc,
    'A University Admin gave you this permission' ||
      case when p_expires_at is not null then ' until ' ||
        to_char(p_expires_at at time zone (select u.timezone from public.universities u where u.id = v_uni),
                'Mon DD, YYYY') else '' end || '.',
    jsonb_build_object('route', '/dashboard'));
  return v_id;
end;
$$;
revoke all on function public.admin_grant_permission(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.admin_grant_permission(uuid, text, timestamptz, text) to authenticated;

create or replace function public.admin_revoke_permission(p_grant_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uni    uuid := private.current_university_id();
  v_reason text;
  v_g      public.user_permission_grants;
  v_desc   text;
begin
  if v_uni is null or not private.has_permission('roles.manage', v_uni) then
    raise exception 'Only University Admins can remove permissions' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);
  select * into v_g from public.user_permission_grants g
  where g.id = p_grant_id and g.university_id = v_uni;
  if not found or v_g.revoked_at is not null then
    raise exception 'Grant not found' using errcode = 'P0002';
  end if;
  update public.user_permission_grants set revoked_at = now(), revoked_by = auth.uid()
  where id = p_grant_id;
  perform private.write_audit(v_uni, 'permission.revoked', 'user_permission_grants', p_grant_id::text,
    jsonb_build_object('user_id', v_g.user_id, 'permission', v_g.permission, 'reason', v_reason));
  select pm.description into v_desc from public.permissions pm where pm.key = v_g.permission;
  perform private.notify(v_g.user_id, 'account', 'Permission removed: ' || coalesce(v_desc, v_g.permission),
    v_reason, jsonb_build_object('route', '/profile'));
end;
$$;
revoke all on function public.admin_revoke_permission(uuid, text) from public, anon;
grant execute on function public.admin_revoke_permission(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Correct Faculty <-> Staff
-- -----------------------------------------------------------------------------
create or replace function public.admin_change_account_type(
  p_user_id      uuid,
  p_account_type public.account_type,
  p_reason       text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uni    uuid := private.current_university_id();
  v_reason text;
  v_p      public.profiles;
  v_email  text;
begin
  if v_uni is null or not private.has_permission('users.manage', v_uni) then
    raise exception 'Only University Admins can change account types' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);
  if p_user_id = auth.uid() then
    raise exception 'You can''t change your own account type' using errcode = '42501';
  end if;
  select * into v_p from public.profiles p where p.id = p_user_id and p.university_id = v_uni for update;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  if v_p.account_type not in ('faculty', 'staff') or p_account_type not in ('faculty', 'staff') then
    raise exception 'Only Faculty and Staff can be switched here' using errcode = '23514';
  end if;
  if v_p.account_type = p_account_type then
    raise exception 'The account is already %', initcap(p_account_type::text) using errcode = '23505';
  end if;
  select u.email into v_email from auth.users u where u.id = p_user_id;
  if not private.email_matches_rule(v_email, v_uni, p_account_type) then
    raise exception 'Their email doesn''t fit the % email rule', initcap(p_account_type::text)
      using errcode = '23514';
  end if;
  update public.profiles set account_type = p_account_type where id = p_user_id;
  perform private.write_audit(v_uni, 'account.type_changed', 'profiles', p_user_id::text,
    jsonb_build_object('user_id', p_user_id, 'from', v_p.account_type, 'to', p_account_type,
                       'reason', v_reason));
  perform private.notify(p_user_id, 'account', 'Your account is now ' || initcap(p_account_type::text),
    v_reason, jsonb_build_object('route', '/profile'));
end;
$$;
revoke all on function public.admin_change_account_type(uuid, public.account_type, text) from public, anon;
grant execute on function public.admin_change_account_type(uuid, public.account_type, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Remove or restore verification (account action, §40 "account action for
-- serious/repeated violations")
-- -----------------------------------------------------------------------------
create or replace function public.admin_set_verification(
  p_user_id  uuid,
  p_verified boolean,
  p_reason   text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uni    uuid := private.current_university_id();
  v_reason text;
  v_p      public.profiles;
  v_email  text;
begin
  if v_uni is null or not private.has_permission('users.manage', v_uni) then
    raise exception 'Only University Admins can change verification' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);
  if p_user_id = auth.uid() then
    raise exception 'You can''t change your own verification' using errcode = '42501';
  end if;
  select * into v_p from public.profiles p where p.id = p_user_id and p.university_id = v_uni for update;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;

  if not p_verified then
    if v_p.verification_status <> 'verified' then
      raise exception 'Only verified accounts can have verification removed' using errcode = '23514';
    end if;
    if exists (select 1 from public.university_admins ua where ua.user_id = p_user_id
               and ua.university_id = v_uni and ua.revoked_at is null) then
      raise exception 'Remove their University Admin role first' using errcode = '23514';
    end if;
    update public.profiles
    set verification_status = 'rejected', verified_at = null, verification_note = v_reason
    where id = p_user_id;
    perform private.write_audit(v_uni, 'account.verification_removed', 'profiles', p_user_id::text,
      jsonb_build_object('user_id', p_user_id, 'account_type', v_p.account_type, 'reason', v_reason));
  else
    if v_p.verification_status <> 'rejected' then
      raise exception 'Only declined or removed accounts can be restored here (pending ones go through Verify accounts)'
        using errcode = '23514';
    end if;
    select u.email into v_email from auth.users u where u.id = p_user_id;
    if v_p.account_type in ('student', 'faculty', 'staff', 'active_member')
       and not private.email_matches_rule(
             v_email, v_uni,
             case when v_p.account_type = 'active_member' then 'student'::public.account_type
                  else v_p.account_type end) then
      raise exception 'Their email no longer fits the school email rule' using errcode = '23514';
    end if;
    update public.profiles
    set verification_status = 'verified', verified_at = now(), verification_note = null
    where id = p_user_id;
    perform private.write_audit(v_uni, 'account.verification_restored', 'profiles', p_user_id::text,
      jsonb_build_object('user_id', p_user_id, 'account_type', v_p.account_type, 'reason', v_reason));
    perform private.notify(p_user_id, 'account', 'Your account is verified again', v_reason,
      jsonb_build_object('route', '/'));
  end if;
end;
$$;
revoke all on function public.admin_set_verification(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_verification(uuid, boolean, text) to authenticated;
