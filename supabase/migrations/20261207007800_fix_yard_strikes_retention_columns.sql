-- Fix column name on public.yard_strikes (uses 'kind' and optional 'listing_id', not 'reason')
-- in private.preserve_moderation_on_delete() and private.handle_new_user().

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
  insert into private.moderation_email_blocks (email_hash, university_id, kind, listing_id, reason, expires_at)
  select v_hash, st.university_id, 'yard_strike', st.listing_id, st.kind, st.created_at + interval '180 days'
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

    insert into public.yard_strikes (university_id, user_id, listing_id, kind)
    select coalesce(b.university_id, v_university), new.id, b.listing_id,
           case when b.reason in ('auto_rejected', 'removed') then b.reason else 'removed' end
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

