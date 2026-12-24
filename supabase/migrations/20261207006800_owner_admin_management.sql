-- =============================================================================
-- 6800: Owner power to add or remove any University Admin.
--
-- Regular University Admins keep the existing rules:
--   * Can only appoint verified Faculty or Staff at their school.
--   * Cannot remove the last University Admin at their school.
-- Owners (private.is_app_owner()):
--   * Can appoint any verified member at the university as a University Admin.
--   * Can remove any University Admin, even if they are the last one (because
--     the Owner still holds full administrative control).
-- Owners still cannot grant Owner to themselves (enforced in owner_set_app_owner
-- and by revoking all client writes on public.app_owners).
-- =============================================================================

create or replace function private.validate_university_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_is_owner boolean := private.is_app_owner();
begin
  -- Appointing (or re-activating):
  --   * Owners may appoint any verified member at the university.
  --   * Regular signed-in University Admins may only appoint verified Faculty or Staff.
  --   * Service role / SQL Editor bootstrap can appoint directly.
  if (tg_op = 'INSERT' and new.revoked_at is null)
     or (tg_op = 'UPDATE' and new.revoked_at is null and old.revoked_at is not null) then
    if (select current_setting('role', true)) = 'authenticated' then
      if v_is_owner then
        if not exists (
          select 1 from public.profiles p
          where p.id = new.user_id and p.university_id = new.university_id
            and p.verification_status = 'verified'
        ) then
          raise exception 'Only verified members at this university can be University Admins'
            using errcode = '23514';
        end if;
      elsif not exists (
        select 1 from public.profiles p
        where p.id = new.user_id and p.university_id = new.university_id
          and p.verification_status = 'verified' and p.account_type in ('faculty', 'staff')
      ) then
        raise exception 'Only verified Faculty or Staff at this university can be University Admins'
          using errcode = '23514';
      end if;
    end if;
  end if;

  -- Removing:
  --   * Owners can remove any University Admin (even the last one).
  --   * Regular University Admins cannot leave a school without a University Admin.
  if tg_op = 'UPDATE' and new.revoked_at is not null and old.revoked_at is null
     and not v_is_owner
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
  v_uni      uuid := private.current_university_id();
  v_reason   text;
  v_p        public.profiles;
  v_row      public.university_admins;
  v_is_owner boolean := private.is_app_owner();
begin
  if v_uni is null or not private.has_permission('roles.manage', v_uni) then
    raise exception 'Only University Admins can manage admin roles' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);

  select * into v_p from public.profiles p where p.id = p_user_id and p.university_id = v_uni for update;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  select * into v_row from public.university_admins ua
  where ua.user_id = p_user_id and ua.university_id = v_uni and ua.revoked_at is null;

  if p_make then
    if v_row.id is not null then
      raise exception 'This member is already a University Admin' using errcode = '23505';
    end if;
    if v_p.verification_status <> 'verified' then
      raise exception 'Only verified members can be University Admins' using errcode = '23514';
    end if;
    if not v_is_owner and v_p.account_type not in ('faculty', 'staff') then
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
