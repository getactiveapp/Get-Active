-- =============================================================================
-- 1000: Phase 3 — profile photos (spec §44/§47 secure uploads, §46 separation).
--
-- Private bucket `avatars`. Objects live at <university_id>/<user_id>/<file>.
--   * Upload / replace / delete: only into your own folder at your university.
--   * Read: yourself, and members of the same university (signed URLs).
-- Size and type limits are enforced by Storage itself (bucket settings).
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "Members upload their own profile photo"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select private.current_university_id())::text
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 2
  );

create policy "Members replace their own profile photo"
  on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[2] = (select auth.uid())::text)
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = (select private.current_university_id())::text
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

create policy "Members delete their own profile photo"
  on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[2] = (select auth.uid())::text);

create policy "Members see profile photos at their university"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'avatars'
    and (
      (storage.foldername(name))[2] = (select auth.uid())::text
      or (storage.foldername(name))[1] = (select private.current_university_id())::text
    )
  );

-- profiles.avatar_path must point inside the member's own folder.
create or replace function private.validate_avatar_path()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.avatar_path is not null and (
       new.university_id is null
       or new.avatar_path !~ ('^' || new.university_id::text || '/' || new.id::text || '/[A-Za-z0-9._-]{1,80}$')
     ) then
    raise exception 'Profile photo must be uploaded to your own folder' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger profiles_validate_avatar
  before insert or update of avatar_path, university_id on public.profiles
  for each row execute function private.validate_avatar_path();
