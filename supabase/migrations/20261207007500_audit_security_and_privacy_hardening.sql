-- Audit fixes: F-07, F-10, F-13, F-17, F-21
-- F-07: Redact Yard push notification bodies on the lock screen (no private meetup places/times).
-- F-10: Mask internal moderation/appeal/screening/reviewer columns in public.yard_listings view.
-- F-13: Prevent duplicate active events with identical title + start time + host/organization.
-- F-17: Enforce case-insensitive lowercase usernames to prevent lookalike impersonation.
-- F-21: Index posts.reviewed_by FK and add missing UPDATE policy on yard-photos storage bucket.

-- F-07: Lock-screen privacy for Yard meetup details
create or replace function private.push_body(p_category public.notification_category, p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_category in ('account', 'attendance', 'yard') then 'Open Get Active for the details.'
    else left(coalesce(nullif(btrim(p_body), ''), 'Open Get Active for the details.'), 178)
  end;
$$;

-- F-10: Mask internal moderation columns in public.yard_listings
create or replace view public.yard_listings
with (security_barrier = true, security_invoker = false)
as
select
  id,
  university_id,
  seller_id,
  seller_kind,
  kind,
  category_id,
  exchange_type,
  title,
  description,
  condition,
  price_cents,
  trade_preference,
  service_terms,
  opening_bid_cents,
  bid_increment_cents,
  auction_ends_at,
  original_ends_at,
  current_bid_cents,
  bid_count,
  photo_paths,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or private.yard_can_see_general_spot(id, seller_id, status)
    then meetup_spot_id
    else null::uuid
  end as meetup_spot_id,
  status,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or private.yard_can_moderate(university_id)
      or private.is_app_owner()
    then screening
    else null::jsonb
  end as screening,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or seller_id = (select auth.uid())
      or private.yard_can_moderate(university_id)
      or private.is_app_owner()
    then rejection_reason
    else null::text
  end as rejection_reason,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or seller_id = (select auth.uid())
      or private.yard_can_moderate(university_id)
      or private.is_app_owner()
    then appeal_note
    else null::text
  end as appeal_note,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or seller_id = (select auth.uid())
      or private.yard_can_moderate(university_id)
      or private.is_app_owner()
    then appealed_at
    else null::timestamptz
  end as appealed_at,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or seller_id = (select auth.uid())
      or private.yard_can_moderate(university_id)
      or private.is_app_owner()
    then under_review_at
    else null::timestamptz
  end as under_review_at,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or private.yard_can_moderate(university_id)
      or private.is_app_owner()
    then moderation_note
    else null::text
  end as moderation_note,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or private.yard_can_moderate(university_id)
      or private.is_app_owner()
    then reviewed_by
    else null::uuid
  end as reviewed_by,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or private.yard_can_moderate(university_id)
      or private.is_app_owner()
    then reviewed_at
    else null::timestamptz
  end as reviewed_at,
  submitted_at,
  published_at,
  closed_at,
  created_at,
  updated_at,
  auction_reopen_count,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or private.yard_can_see_specific_meetup(id, seller_id)
    then meetup_place
    else null::text
  end as meetup_place,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or private.yard_can_see_specific_meetup(id, seller_id)
    then meetup_latitude
    else null::double precision
  end as meetup_latitude,
  case
    when (current_user <> all (array['authenticated'::name, 'anon'::name]))
      or private.yard_can_see_specific_meetup(id, seller_id)
    then meetup_longitude
    else null::double precision
  end as meetup_longitude
from private.yard_listings l
where (current_user <> all (array['authenticated'::name, 'anon'::name]))
   or private.yard_listing_row_visible(id, university_id, seller_id, seller_kind, status, under_review_at);

-- F-13: Prevent duplicate active events (same university, host/org, title, start time)
create unique index if not exists events_no_duplicate_active_idx
  on public.events (university_id, coalesce(organization_id, created_by), lower(btrim(title)), starts_at)
  where status <> 'cancelled'::public.event_status and coalesce(organization_id, created_by) is not null;

-- F-17: Case-insensitive lowercase usernames
update public.profiles
   set username = lower(btrim(username))
 where username is not null
   and username <> lower(btrim(username));

alter table public.profiles
  drop constraint if exists profiles_username_lowercase_chk,
  add constraint profiles_username_lowercase_chk
    check (username is null or username = lower(username));

create unique index if not exists profiles_username_lower_key
  on public.profiles (lower(username))
  where username is not null;

create or replace function private.guard_profile_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    if new.username is not null then
      new.username := nullif(lower(btrim(new.username)), '');
    end if;
    return new;
  end if;

  if new.account_type is distinct from old.account_type
     or new.verification_status is distinct from old.verification_status
     or new.verified_at is distinct from old.verified_at
     or new.verification_note is distinct from old.verification_note then
    raise exception 'account_type and verification can only be changed by an administrator'
      using errcode = '42501';
  end if;

  if new.university_id is distinct from old.university_id
     and old.verification_status in ('pending', 'verified') then
    raise exception 'university cannot be changed after verification has started' using errcode = '42501';
  end if;

  if new.account_type in ('faculty', 'staff')
     and nullif(btrim(coalesce(new.job_title, '')), '') is null then
    raise exception 'Faculty and Staff accounts need a job title' using errcode = '23514';
  end if;

  if char_length(btrim(new.display_name)) < 2 then
    raise exception 'Display name must be at least 2 characters' using errcode = '23514';
  end if;

  if new.username is not null then
    new.username := nullif(lower(btrim(new.username)), '');
  end if;

  return new;
end;
$$;

-- F-21: Index unindexed FK on public.posts(moderation_reviewed_by) and add yard-photos UPDATE policy
create index if not exists posts_moderation_reviewed_by_idx
  on public.posts (moderation_reviewed_by)
  where moderation_reviewed_by is not null;

drop policy if exists "Sellers replace Yard photos" on storage.objects;
create policy "Sellers replace Yard photos"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'yard-photos'::text
    and (select private.can_manage_yard_folder((storage.foldername(objects.name))[1], (storage.foldername(objects.name))[2]))
  )
  with check (
    bucket_id = 'yard-photos'::text
    and (select private.can_manage_yard_folder((storage.foldername(objects.name))[1], (storage.foldername(objects.name))[2]))
  );
