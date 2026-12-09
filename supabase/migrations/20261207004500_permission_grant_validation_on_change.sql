-- Phase 10 fix: user_permission_grants_validate ran on every UPDATE, so revoking a grant
-- (revoked_at) or the granted_by "on delete set null" cascade failed once the member was no
-- longer verified: an admin couldn't revoke access from a member whose verification was removed,
-- and deleting the account of the admin who made the grant failed. Validate only new grants and
-- changes to who/what/where; revoking and the cascade are always allowed.

drop trigger if exists user_permission_grants_validate on public.user_permission_grants;

create trigger user_permission_grants_validate
  before insert or update of user_id, permission, university_id on public.user_permission_grants
  for each row execute function private.validate_permission_grant();
