-- Audit fixes: F-01, F-03, F-04, F-23
-- 1. Retain hashed-email moderation records (zero PII) across account deletion so bans,
--    suspensions, Yard restrictions, and Yard strikes cannot be bypassed by deleting & re-registering.
-- 2. Protect organizations, campus events, attendance records, and App Owners from silent
--    ON DELETE CASCADE data loss on account deletion.
-- 3. Expand Stripe subscription check in delete_my_account() to cover trialing and unpaid statuses.

create table if not exists private.moderation_email_blocks (
  id             bigint generated always as identity primary key,
  email_hash     text not null,
  university_id  uuid references public.universities(id) on delete cascade,
  kind           text not null check (kind in ('suspension', 'yard_restriction', 'yard_strike', 'yard_auction_barred')),
  reason         text,
  listing_id     uuid,
  expires_at     timestamptz,
  created_at     timestamptz not null default now()
);

create index if not exists moderation_email_blocks_hash_idx
  on private.moderation_email_blocks (email_hash, kind);

create or replace function private.email_sha256(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when nullif(btrim(coalesce(p_email, '')), '') is null then null
    else encode(sha256(convert_to(lower(btrim(p_email)), 'UTF8')), 'hex')
  end;
$$;

-- Snapshot active moderation/restriction/strike state into hashed-email table before auth.users deletion.
create or replace function private.preserve_moderation_on_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := private.email_sha256(old.email);
begin
  if v_hash is null then
    return old;
  end if;

  -- Active member suspensions
  insert into private.moderation_email_blocks (email_hash, university_id, kind, reason, expires_at)
  select v_hash, s.university_id, 'suspension', s.reason, s.ends_at
  from public.member_suspensions s
  where s.user_id = old.id
    and s.lifted_at is null
    and (s.ends_at is null or s.ends_at > now());

  -- Active Yard restrictions
  insert into private.moderation_email_blocks (email_hash, university_id, kind, reason, expires_at)
  select v_hash, r.university_id, 'yard_restriction', r.reason, r.ends_at
  from public.yard_restrictions r
  where r.user_id = old.id
    and r.lifted_at is null
    and (r.ends_at is null or r.ends_at > now());

  -- Active Yard strikes (last 180 days)
  insert into private.moderation_email_blocks (email_hash, university_id, kind, reason, expires_at)
  select v_hash, st.university_id, 'yard_strike', st.reason, st.created_at + interval '180 days'
  from public.yard_strikes st
  where st.user_id = old.id
    and st.created_at > now() - interval '180 days';

  -- Yard auction bars
  insert into private.moderation_email_blocks (email_hash, university_id, kind, listing_id, expires_at)
  select v_hash, l.university_id, 'yard_auction_barred', b.listing_id, now() + interval '180 days'
  from private.yard_auction_barred b
  join private.yard_listings l on l.id = b.listing_id
  where b.user_id = old.id;

  return old;
end;
$$;

drop trigger if exists preserve_moderation_on_delete on auth.users;
create trigger preserve_moderation_on_delete
  before delete on auth.users
  for each row execute function private.preserve_moderation_on_delete();

-- F-04: Preserve campus events & attendance records when their creator deletes their account.
alter table public.events
  drop constraint if exists events_created_by_fkey,
  add constraint events_created_by_fkey
    foreign key (created_by) references public.profiles(id) on delete set null;

-- Update private.account_storage_files so surviving events' images are NOT deleted on user deletion.
create or replace function private.account_storage_files(p_uid uuid)
returns table(bucket_id text, object_name text)
language sql
stable
security definer
set search_path = ''
as $$
  with owned_orgs as (
    select o.id from public.organizations o where o.owner_id = p_uid
  ),
  gone_posts as (
    select p.id, p.image_path from public.posts p
    where p.author_id = p_uid or p.organization_id in (select id from owned_orgs)
  ),
  referenced as (
    select 'avatars'::text b, pr.avatar_path n from public.profiles pr
      where pr.id = p_uid and pr.avatar_path is not null
    union
    select 'post-images', gp.image_path from gone_posts gp where gp.image_path is not null
    union
    select 'yard-photos', ph from private.yard_listings l, unnest(l.photo_paths) ph
      where l.seller_id = p_uid
    union
    select 'organization-logos', o.logo_path from public.organizations o
      where o.id in (select id from owned_orgs) and o.logo_path is not null
  )
  select distinct o.bucket_id, o.name
  from storage.objects o
  where
    -- Personal folders: {university}/{user}/...
    (o.bucket_id in ('avatars', 'post-images', 'yard-photos')
        and (storage.foldername(o.name))[2] = p_uid::text)
    -- Files the account's deleted rows point to.
    or exists (select 1 from referenced r where r.b = o.bucket_id and r.n = o.name)
    -- Logos of organizations that disappear with the account.
    or (o.bucket_id = 'organization-logos'
        and (storage.foldername(o.name))[2] in (select id::text from owned_orgs))
    -- Folder of a post that disappears with the account.
    or (o.bucket_id = 'post-images'
        and (storage.foldername(o.name))[2] in (select id::text from gone_posts));
$$;

-- Hardened delete_my_account(): F-01, F-04, F-23
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_university uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- F-04: App Owners cannot silently delete themselves.
  if exists (
    select 1 from public.app_owners ao
    where ao.user_id = v_uid and ao.revoked_at is null
  ) then
    raise exception 'App Owners can''t delete their own account. Have another Owner remove your owner access first.'
      using errcode = '42501';
  end if;

  -- F-04: Organization owners must transfer or close active organizations first.
  if exists (
    select 1 from public.organizations o
    where o.owner_id = v_uid and o.status = 'active'
  ) then
    raise exception 'You own an active organization. Transfer ownership or archive it before deleting your account.'
      using errcode = '23514';
  end if;

  -- F-01: Block self-service deletion while actively suspended or restricted from The Yard.
  if exists (
    select 1 from public.member_suspensions s
    where s.user_id = v_uid
      and s.lifted_at is null
      and (s.ends_at is null or s.ends_at > now())
  ) then
    raise exception 'Accounts with an active suspension can''t be deleted in-app. Contact support for help.'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.yard_restrictions r
    where r.user_id = v_uid
      and r.lifted_at is null
      and (r.ends_at is null or r.ends_at > now())
  ) then
    raise exception 'Accounts with an active Yard restriction can''t be deleted in-app. Contact support for help.'
      using errcode = '42501';
  end if;

  -- F-23: Cover active, past_due, trialing, and unpaid Stripe subscriptions.
  if exists (
    select 1 from public.alumni_memberships m
    where m.user_id = v_uid and m.source = 'stripe'
      and m.status in ('active', 'past_due', 'trialing', 'unpaid')
      and not m.cancel_at_period_end
  ) then
    raise exception 'Cancel your Active Alum membership in Manage membership first, so you aren''t charged again. Then you can delete your account.'
      using errcode = '23514';
  end if;

  if exists (
    select 1 from public.active_member_memberships m
    where m.user_id = v_uid and m.source = 'stripe'
      and m.status in ('active', 'past_due', 'trialing', 'unpaid')
      and not m.cancel_at_period_end
  ) then
    raise exception 'Cancel your Active Member subscription in Manage subscription first, so you aren''t charged again. Then you can delete your account.'
      using errcode = '23514';
  end if;

  select university_id into v_university from public.profiles where id = v_uid;

  -- Clean up unpublished drafts by this user; published/historical events remain with created_by = null.
  delete from public.events where created_by = v_uid and status = 'draft';

  perform private.write_audit(v_university, 'account.deleted', 'profiles', v_uid::text, '{}'::jsonb);
  delete from auth.users where id = v_uid;
end;
$$;

-- F-01: Enforce hashed-email ban blocks & re-attach retained Yard restrictions/strikes on re-registration.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta          jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  requested     text := meta ->> 'account_type';
  v_type        public.account_type;
  v_university  uuid;
  v_name        text := btrim(coalesce(meta ->> 'display_name', ''));
  v_job_title   text := nullif(btrim(coalesce(meta ->> 'job_title', '')), '');
  v_grad_text   text := nullif(btrim(coalesce(meta ->> 'graduation_year', '')), '');
  v_grad        smallint;
  v_email_hash  text := private.email_sha256(new.email);
begin
  -- Block re-registration if this email has an active retained campus suspension.
  if v_email_hash is not null and exists (
    select 1 from private.moderation_email_blocks b
    where b.email_hash = v_email_hash
      and b.kind = 'suspension'
      and (b.expires_at is null or b.expires_at > now())
  ) then
    raise exception 'GA_SIGNUP: This email address cannot register while a campus suspension is active.'
      using errcode = '42501';
  end if;

  if requested is null or requested not in ('student', 'faculty', 'staff', 'alumni') then
    raise exception 'GA_SIGNUP: Choose Student, Faculty, Staff or Alumni. Active Member and Active Alum are earned after joining.'
      using errcode = '22023';
  end if;
  v_type := requested::public.account_type;

  begin
    v_university := (meta ->> 'university_id')::uuid;
  exception when invalid_text_representation then
    v_university := null;
  end;
  if v_university is null
     or not exists (select 1 from public.universities u where u.id = v_university and u.is_active) then
    raise exception 'GA_SIGNUP: Choose your university.' using errcode = '22023';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    raise exception 'GA_SIGNUP: Enter your name (2-80 characters).' using errcode = '22023';
  end if;

  if v_type in ('student', 'faculty', 'staff')
     and not private.email_matches_rule(new.email, v_university, v_type) then
    raise exception 'GA_SIGNUP: That email is not a % address for this university.', v_type
      using errcode = '22023';
  end if;

  if v_type in ('faculty', 'staff') and (v_job_title is null or char_length(v_job_title) > 120) then
    raise exception 'GA_SIGNUP: Faculty and Staff accounts need a job title.' using errcode = '22023';
  end if;

  if v_grad_text is not null then
    if v_grad_text !~ '^\d{4}$' or v_grad_text::int not between 1900 and 2100 then
      raise exception 'GA_SIGNUP: Enter a valid graduation year.' using errcode = '22023';
    end if;
    v_grad := v_grad_text::smallint;
  end if;
  if v_type = 'alumni' and v_grad is null then
    raise exception 'GA_SIGNUP: Alumni accounts need a graduation year.' using errcode = '22023';
  end if;

  insert into public.profiles (id, university_id, account_type, display_name, job_title, graduation_year)
  values (new.id, v_university, v_type, v_name,
          case when v_type in ('faculty', 'staff') then v_job_title end, v_grad);

  -- Re-attach any retained Yard restrictions, strikes, or auction bars for this email hash.
  if v_email_hash is not null then
    insert into public.yard_restrictions (university_id, user_id, reason, ends_at, automatic)
    select coalesce(b.university_id, v_university), new.id,
           coalesce(b.reason, 'Retained Yard restriction'), b.expires_at, true
    from private.moderation_email_blocks b
    where b.email_hash = v_email_hash
      and b.kind = 'yard_restriction'
      and (b.expires_at is null or b.expires_at > now());

    insert into public.yard_strikes (university_id, user_id, reason)
    select coalesce(b.university_id, v_university), new.id,
           coalesce(b.reason, 'Retained Yard strike')
    from private.moderation_email_blocks b
    where b.email_hash = v_email_hash
      and b.kind = 'yard_strike'
      and (b.expires_at is null or b.expires_at > now());

    insert into private.yard_auction_barred (listing_id, user_id)
    select b.listing_id, new.id
    from private.moderation_email_blocks b
    join private.yard_listings l on l.id = b.listing_id
    where b.email_hash = v_email_hash
      and b.kind = 'yard_auction_barred'
      and b.listing_id is not null
      and (b.expires_at is null or b.expires_at > now())
    on conflict do nothing;

    delete from private.moderation_email_blocks b
    where b.email_hash = v_email_hash
      and b.kind in ('yard_restriction', 'yard_strike', 'yard_auction_barred');
  end if;

  -- Users created already-confirmed (e.g. by an admin) are evaluated immediately.
  if new.email_confirmed_at is not null then
    perform private.evaluate_affiliation(new.id);
  end if;
  return new;
end;
$$;

create index if not exists moderation_email_blocks_university_idx
  on private.moderation_email_blocks (university_id)
  where university_id is not null;
