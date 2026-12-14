-- =============================================================================
-- 4900: Phase 11 fix — deleting an account that granted or ended an Active Alum
-- membership failed: the foreign keys set granted_by / ended_by to null, that
-- update re-ran the membership trigger, and its "same university" check failed
-- because the member's profile was already being deleted in the same cascade.
--
-- The school check now runs only when a membership is created or moved to
-- another member / school, and the sync trigger only fires for columns that
-- affect Active Alum status. Found by the Phase 11 DEV e2e teardown.
-- =============================================================================

create or replace function private.alumni_membership_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.sync_active_alum(old.user_id);
    return old;
  end if;
  -- Memberships stay at the member's own school.
  if (tg_op = 'INSERT'
      or new.user_id is distinct from old.user_id
      or new.university_id is distinct from old.university_id)
     and not exists (select 1 from public.profiles p
                     where p.id = new.user_id and p.university_id = new.university_id) then
    raise exception 'The membership must be at the member''s university' using errcode = '23514';
  end if;
  perform private.sync_active_alum(new.user_id);
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    perform private.sync_active_alum(old.user_id);
  end if;
  return new;
end;
$$;
revoke all on function private.alumni_membership_changed() from public;

drop trigger if exists alumni_memberships_sync on public.alumni_memberships;
create trigger alumni_memberships_sync
  after insert or delete or update of user_id, university_id, status, starts_at, ends_at
  on public.alumni_memberships
  for each row execute function private.alumni_membership_changed();
