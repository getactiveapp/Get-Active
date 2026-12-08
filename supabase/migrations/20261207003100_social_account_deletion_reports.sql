-- =============================================================================
-- 3100: Phase 7 fix — deleting an account whose posts have open reports.
--
-- Deleting a member deletes their profile, which deletes their posts. The
-- BEFORE DELETE trigger on posts (3000) closes the post's open reports by
-- updating them, but a post report also stores the post's author in
-- reported_user_id. When the author is the member being deleted, that profile
-- is already gone, so the update failed on the reported_user_id foreign key and
-- the whole account deletion failed (delete_my_account included).
--
-- Fix: reports about a member who no longer exists are removed (the same thing
-- the reported_user_id ON DELETE CASCADE does); every other open report on the
-- deleted post is closed as before.
-- =============================================================================

create or replace function private.close_reports_on_post_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.content_reports r
   where r.post_id = old.id
     and r.reported_user_id is not null
     and not exists (select 1 from public.profiles p where p.id = r.reported_user_id);

  update public.content_reports
     set status = 'actioned', resolution_note = coalesce(resolution_note, 'The post was deleted.'),
         reviewed_at = now()
   where post_id = old.id and status = 'open';
  return old;
end;
$$;
revoke all on function private.close_reports_on_post_delete() from public;
