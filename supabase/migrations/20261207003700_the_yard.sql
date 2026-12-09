-- =============================================================================
-- 3700: Phase 9 — THE YARD (spec §21, §31, §33, §34–§41, §44, §46, §54).
--
-- The Yard is the campus resource exchange: sell, trade, service exchange, free
-- giveaways and auctions, for items and services, inside one university.
--
--   * No payments. Prices are listed prices; people pay and exchange in person.
--     Get Active doesn't process money (no payment rule in the spec for this phase).
--   * No direct messaging (§17). Buyers send structured offers (buy request,
--     trade offer with a short "what I'm offering" line, giveaway claim), the
--     seller accepts with a safe meetup spot and time. Nothing else is exchanged.
--   * Auctions: server-validated bids (opening bid, minimum increment, end time,
--     no seller bids, no retractions), anti-sniping (a bid in the last 2 minutes
--     extends the end to 2 minutes from the bid, at most 60 minutes in total),
--     closed every minute by pg_cron.
--   * Safety geofencing (§21): University Admins set safe meetup spots, which
--     must be inside the campus boundary (a radius around the campus centre).
--     At meetup time each side can confirm "I'm at the spot" with the Phase 5
--     GPS rules (±30 m, no simulated location); only the time is stored.
--   * Moderation (§37–§40): structured categories, automated text screening
--     (normalised against leetspeak, emojis, spacing, stretched letters and
--     slang), the yard-submit Edge Function adds image + text moderation, then
--     low risk → published, uncertain → human review, prohibited → rejected
--     with an explanation and an appeal. Reports (3 from different members hide
--     a listing until a moderator decides), a review queue, temporary/permanent
--     Yard restrictions and automatic repeat-offender restrictions. Audited.
--   * Alumni rule: Alumni and Active Alum see only listings by school accounts
--     (University Admin, Faculty, Staff, Active Alum), like events and posts.
--   * No following, no promoted listings, no sponsored ranking (§54: future).
-- Every rule is enforced here (RLS, guard triggers and checked RPCs).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------
create type public.yard_listing_kind as enum ('item', 'service');
create type public.yard_exchange_type as enum ('sell', 'trade', 'service_exchange', 'free', 'auction');
create type public.yard_listing_status as enum (
  'draft',          -- being written; only the seller sees it
  'screening',      -- submitted; automated checks running
  'pending_review', -- uncertain or appealed: waiting for a moderator
  'active',         -- published
  'reserved',       -- an offer was accepted / auction won: meetup pending
  'completed',      -- exchanged
  'ended',          -- auction ended without a sale
  'withdrawn',      -- the seller took it down
  'rejected',       -- automated check found prohibited content
  'removed'         -- a moderator removed it
);
create type public.yard_item_condition as enum ('new', 'like_new', 'good', 'fair', 'for_parts');
create type public.yard_offer_kind as enum ('request', 'trade', 'claim', 'auction_win');
create type public.yard_offer_status as enum ('pending', 'accepted', 'declined', 'withdrawn', 'cancelled', 'completed');
create type public.yard_report_reason as enum (
  'prohibited_item', 'drugs', 'weapons', 'stolen_property', 'fraud_scam', 'counterfeit',
  'prohibited_exchange', 'misleading', 'harassment', 'other'
);

-- -----------------------------------------------------------------------------
-- Limits (one place, read by the app through yard_limits())
-- -----------------------------------------------------------------------------
create or replace function private.yard_limits()
returns table (
  listings_per_day integer, submits_per_day integer, offers_per_day integer, bids_per_hour integer,
  reports_per_day integer, max_photos integer, max_price_cents integer,
  snipe_window_minutes integer, snipe_max_extension_minutes integer,
  auction_min_hours integer, auction_max_days integer, report_hide_threshold integer,
  strikes_for_restriction integer, auto_restriction_days integer, gps_accuracy_m integer
)
language sql
immutable
set search_path = ''
as $$
  select 10, 30, 30, 30, 20, 4, 1000000, 2, 60, 1, 7, 3, 3, 7, 30;
$$;
revoke all on function private.yard_limits() from public;
grant execute on function private.yard_limits() to authenticated, service_role;

create or replace function public.yard_limits()
returns table (
  listings_per_day integer, submits_per_day integer, offers_per_day integer, bids_per_hour integer,
  reports_per_day integer, max_photos integer, max_price_cents integer,
  snipe_window_minutes integer, snipe_max_extension_minutes integer,
  auction_min_hours integer, auction_max_days integer, report_hide_threshold integer,
  strikes_for_restriction integer, auto_restriction_days integer, gps_accuracy_m integer
)
language sql
immutable
set search_path = ''
as $$
  select * from private.yard_limits();
$$;
revoke all on function public.yard_limits() from public, anon;
grant execute on function public.yard_limits() to authenticated;

-- -----------------------------------------------------------------------------
-- Campus boundary (§21 "The Yard campus boundaries"): a radius around the
-- campus centre (universities.latitude/longitude, 3200).
-- -----------------------------------------------------------------------------
alter table public.universities
  add column yard_boundary_m integer not null default 1500 check (yard_boundary_m between 200 and 10000);
comment on column public.universities.yard_boundary_m is
  'The Yard campus boundary: safe meetup spots must be within this many metres of the campus centre.';

-- -----------------------------------------------------------------------------
-- Moderators: yard.moderate (University Admin) or moderation.manage
-- -----------------------------------------------------------------------------
create or replace function private.yard_can_moderate(p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission('yard.moderate', p_university_id)
      or private.has_permission('moderation.manage', p_university_id);
$$;
revoke all on function private.yard_can_moderate(uuid) from public;
grant execute on function private.yard_can_moderate(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Categories (§36 service catalog, §39 structured categories). university_id
-- null = the shared catalog (migrations only); University Admins add their own.
-- -----------------------------------------------------------------------------
create table public.yard_categories (
  id            uuid primary key default gen_random_uuid(),
  university_id uuid references public.universities (id) on delete cascade,
  kind          public.yard_listing_kind not null,
  slug          text not null check (slug ~ '^[a-z0-9_]{2,40}$'),
  name          text not null check (char_length(btrim(name)) between 2 and 60),
  sort_order    integer not null default 100 check (sort_order between 0 and 10000),
  is_active     boolean not null default true,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now()
);
create unique index yard_categories_slug_key
  on public.yard_categories (coalesce(university_id, '00000000-0000-0000-0000-000000000000'::uuid), slug);
create index yard_categories_university_idx on public.yard_categories (university_id);
create index yard_categories_created_by_idx on public.yard_categories (created_by);
comment on table public.yard_categories is
  'The Yard categories and service catalog (spec §36, §39). Shared rows have no university.';

insert into public.yard_categories (kind, slug, name, sort_order) values
  ('item', 'textbooks',          'Textbooks & course materials', 10),
  ('item', 'electronics',        'Electronics',                   20),
  ('item', 'furniture_dorm',     'Furniture & dorm',              30),
  ('item', 'clothing_shoes',     'Clothing & shoes',              40),
  ('item', 'accessories',        'Bags & accessories',            50),
  ('item', 'sports_fitness',     'Sports & fitness gear',         60),
  ('item', 'kitchen_appliances', 'Kitchen & appliances',          70),
  ('item', 'school_supplies',    'School supplies',               80),
  ('item', 'bikes_scooters',     'Bikes & scooters',              90),
  ('item', 'music_instruments',  'Music & instruments',          100),
  ('item', 'games_entertainment','Games & entertainment',        110),
  ('item', 'other_items',        'Other items',                  900),
  ('service', 'haircuts_barbering',  'Haircuts & barbering',       10),
  ('service', 'hair_styling',        'Hair styling',               20),
  ('service', 'braiding',            'Braiding',                   30),
  ('service', 'beauty',              'Beauty services',            40),
  ('service', 'nails',               'Nails',                      50),
  ('service', 'makeup',              'Makeup',                     60),
  ('service', 'photography',         'Photography',                70),
  ('service', 'videography',         'Videography',                80),
  ('service', 'graphic_design',      'Graphic design',             90),
  ('service', 'tutoring',            'Tutoring',                  100),
  ('service', 'academic_assistance', 'Academic assistance',       110),
  ('service', 'resume_assistance',   'Resume assistance',         120),
  ('service', 'career_assistance',   'Career assistance',         130),
  ('service', 'cleaning',            'Cleaning',                  140),
  ('service', 'moving_help',         'Moving help',               150),
  ('service', 'car_detailing',       'Car detailing',             160),
  ('service', 'tech_help',           'Computer & tech help',      170),
  ('service', 'clothing_alterations','Clothing alterations',      180),
  ('service', 'sewing',              'Sewing',                    190),
  ('service', 'fitness_training',    'Fitness & training',        200),
  ('service', 'music_lessons',       'Music lessons',             210),
  ('service', 'social_media',        'Social media services',     220),
  ('service', 'creative_services',   'Creative services',         230),
  ('service', 'other_services',      'Other services',            900);

alter table public.yard_categories enable row level security;
revoke all on public.yard_categories from anon;
revoke delete on public.yard_categories from authenticated;

create policy "Members see their Yard categories"
  on public.yard_categories for select to authenticated
  using (university_id is null or university_id = (select private.current_university_id()));
create policy "Yard moderators add categories"
  on public.yard_categories for insert to authenticated
  with check (university_id is not null and (select private.yard_can_moderate(university_id)));
create policy "Yard moderators edit their categories"
  on public.yard_categories for update to authenticated
  using (university_id is not null and (select private.yard_can_moderate(university_id)))
  with check (university_id is not null and (select private.yard_can_moderate(university_id)));

create or replace function private.guard_yard_category()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  new.name := btrim(new.name);
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  elsif new.university_id is distinct from old.university_id or new.slug is distinct from old.slug
        or new.kind is distinct from old.kind or new.created_by is distinct from old.created_by then
    raise exception 'Only the name, order and active switch of a category can change' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_yard_category() from public;
create trigger yard_categories_guard
  before insert or update on public.yard_categories
  for each row execute function private.guard_yard_category();

-- -----------------------------------------------------------------------------
-- Safe meetup spots (§21 safety geofences). Inside the campus boundary.
-- -----------------------------------------------------------------------------
create table public.yard_meetup_spots (
  id            uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities (id) on delete cascade,
  name          text not null check (char_length(btrim(name)) between 3 and 80),
  details       text not null default '' check (char_length(details) <= 300),
  latitude      double precision not null check (latitude between -90 and 90),
  longitude     double precision not null check (longitude between -180 and 180),
  radius_m      integer not null default 50 check (radius_m between 25 and 200),
  is_active     boolean not null default true,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index yard_meetup_spots_university_idx on public.yard_meetup_spots (university_id, is_active);
create index yard_meetup_spots_created_by_idx on public.yard_meetup_spots (created_by);
comment on table public.yard_meetup_spots is
  'Safe meetup spots for The Yard (well-lit, public, ideally near campus police). Set by University Admins.';

create trigger yard_meetup_spots_set_updated_at
  before update on public.yard_meetup_spots
  for each row execute function private.set_updated_at();

create or replace function private.guard_yard_meetup_spot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uni public.universities;
  v_distance double precision;
begin
  new.name := btrim(new.name);
  new.details := btrim(coalesce(new.details, ''));
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.created_by := auth.uid();
    end if;
  elsif new.university_id is distinct from old.university_id or new.created_by is distinct from old.created_by then
    raise exception 'That field can''t be changed' using errcode = '42501';
  end if;
  select * into v_uni from public.universities where id = new.university_id;
  if v_uni.latitude is null then
    raise exception 'Set the campus location before adding meetup spots' using errcode = '23514';
  end if;
  v_distance := private.distance_m(v_uni.latitude::double precision, v_uni.longitude::double precision,
                                   new.latitude, new.longitude);
  if v_distance > v_uni.yard_boundary_m then
    raise exception 'Meetup spots must be on campus (within % m of the campus centre; this one is % m away)',
      v_uni.yard_boundary_m, round(v_distance) using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_yard_meetup_spot() from public;
create trigger yard_meetup_spots_guard
  before insert or update on public.yard_meetup_spots
  for each row execute function private.guard_yard_meetup_spot();

create or replace function private.audit_yard_meetup_spot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.write_audit(old.university_id, 'yard.meetup_spot_deleted', 'yard_meetup_spots',
      old.id::text, jsonb_build_object('name', old.name));
    return old;
  end if;
  perform private.write_audit(new.university_id,
    case when tg_op = 'INSERT' then 'yard.meetup_spot_added' else 'yard.meetup_spot_changed' end,
    'yard_meetup_spots', new.id::text,
    jsonb_build_object('name', new.name, 'radius_m', new.radius_m, 'is_active', new.is_active));
  return new;
end;
$$;
revoke all on function private.audit_yard_meetup_spot() from public;
create trigger yard_meetup_spots_audit
  after insert or update or delete on public.yard_meetup_spots
  for each row execute function private.audit_yard_meetup_spot();

alter table public.yard_meetup_spots enable row level security;
revoke all on public.yard_meetup_spots from anon;
create policy "Yard members see their campus meetup spots"
  on public.yard_meetup_spots for select to authenticated
  using ((select private.has_permission('yard.view', university_id)));
create policy "Yard moderators add meetup spots"
  on public.yard_meetup_spots for insert to authenticated
  with check (university_id = (select private.current_university_id())
              and (select private.yard_can_moderate(university_id)));
create policy "Yard moderators edit meetup spots"
  on public.yard_meetup_spots for update to authenticated
  using ((select private.yard_can_moderate(university_id)))
  with check ((select private.yard_can_moderate(university_id)));
create policy "Yard moderators delete meetup spots"
  on public.yard_meetup_spots for delete to authenticated
  using ((select private.yard_can_moderate(university_id)));

-- Admins change the campus boundary (spots already outside it stay but can't be saved again).
create or replace function public.yard_set_campus_boundary(p_meters integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
begin
  if not private.yard_can_moderate(v_university) then
    raise exception 'Only University Admins can change the campus boundary' using errcode = '42501';
  end if;
  if p_meters is null or p_meters not between 200 and 10000 then
    raise exception 'Choose a boundary between 200 m and 10 km' using errcode = '22023';
  end if;
  update public.universities set yard_boundary_m = p_meters where id = v_university;
  perform private.write_audit(v_university, 'yard.boundary_changed', 'universities',
    v_university::text, jsonb_build_object('yard_boundary_m', p_meters));
  return p_meters;
end;
$$;
revoke all on function public.yard_set_campus_boundary(integer) from public, anon;
grant execute on function public.yard_set_campus_boundary(integer) to authenticated;

-- -----------------------------------------------------------------------------
-- Restrictions (§40: temporary or permanent Yard restriction) and strikes
-- (§39 repeat-offender controls).
-- -----------------------------------------------------------------------------
create table public.yard_restrictions (
  id            uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  reason        text not null check (char_length(btrim(reason)) between 3 and 500),
  ends_at       timestamptz,               -- null = permanent
  automatic     boolean not null default false,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  lifted_at     timestamptz,
  lifted_by     uuid references public.profiles (id) on delete set null,
  lift_note     text check (char_length(lift_note) <= 500),
  constraint yard_restrictions_end check (ends_at is null or ends_at > created_at)
);
create index yard_restrictions_user_idx on public.yard_restrictions (user_id, university_id);
create index yard_restrictions_university_idx on public.yard_restrictions (university_id, created_at desc);
create index yard_restrictions_created_by_idx on public.yard_restrictions (created_by);
create index yard_restrictions_lifted_by_idx on public.yard_restrictions (lifted_by);

alter table public.yard_restrictions enable row level security;
revoke all on public.yard_restrictions from anon;
revoke insert, update, delete on public.yard_restrictions from authenticated;
create policy "Members see their own Yard restrictions; moderators see their university's"
  on public.yard_restrictions for select to authenticated
  using (user_id = (select auth.uid()) or (select private.yard_can_moderate(university_id)));

create or replace function private.yard_is_restricted(p_user_id uuid, p_university_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.yard_restrictions r
    where r.user_id = p_user_id and r.university_id = p_university_id
      and r.lifted_at is null and (r.ends_at is null or r.ends_at > now())
  );
$$;
revoke all on function private.yard_is_restricted(uuid, uuid) from public;
grant execute on function private.yard_is_restricted(uuid, uuid) to authenticated;

create table public.yard_strikes (
  id            uuid primary key default gen_random_uuid(),
  university_id uuid not null references public.universities (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  listing_id    uuid,                      -- not a foreign key: the strike outlives the listing
  kind          text not null check (kind in ('auto_rejected', 'removed')),
  created_at    timestamptz not null default now()
);
create index yard_strikes_user_idx on public.yard_strikes (user_id, created_at desc);
create index yard_strikes_university_idx on public.yard_strikes (university_id);
alter table public.yard_strikes enable row level security;
revoke all on public.yard_strikes from anon;
revoke insert, update, delete on public.yard_strikes from authenticated;
create policy "Members see their own strikes; moderators see their university's"
  on public.yard_strikes for select to authenticated
  using (user_id = (select auth.uid()) or (select private.yard_can_moderate(university_id)));

-- Record a strike; 3 within 30 days → automatic 7-day restriction.
create or replace function private.yard_add_strike(p_user uuid, p_university uuid, p_listing uuid, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits record;
  v_count integer;
  v_id uuid;
begin
  select * into v_limits from private.yard_limits();
  insert into public.yard_strikes (university_id, user_id, listing_id, kind)
  values (p_university, p_user, p_listing, p_kind);
  select count(*) into v_count from public.yard_strikes s
  where s.user_id = p_user and s.university_id = p_university and s.created_at > now() - interval '30 days';
  if v_count >= v_limits.strikes_for_restriction and not private.yard_is_restricted(p_user, p_university) then
    insert into public.yard_restrictions (university_id, user_id, reason, ends_at, automatic)
    values (p_university, p_user,
            format('%s listings were rejected or removed in 30 days.', v_count),
            now() + make_interval(days => v_limits.auto_restriction_days), true)
    returning id into v_id;
    perform private.write_audit(p_university, 'yard.member_restricted', 'yard_restrictions', v_id::text,
      jsonb_build_object('user_id', p_user, 'automatic', true, 'days', v_limits.auto_restriction_days));
    perform private.notify(p_user, 'account', 'Your Yard access is paused',
      format('Several of your listings broke The Yard rules, so you can''t list, offer or bid for %s days. You can still browse.',
             v_limits.auto_restriction_days),
      jsonb_build_object('route', '/yard/mine'));
  end if;
end;
$$;
revoke all on function private.yard_add_strike(uuid, uuid, uuid, text) from public;

-- -----------------------------------------------------------------------------
-- Automated text screening (§38, §39). Terms live in private.yard_screen_terms
-- (changed by migrations). The text is normalised first so slang, emojis,
-- leetspeak (w33d), spacing (w e e d / w.e.e.d), stretched letters (weeeed)
-- and common misspellings are caught. 'high' → rejected with an explanation,
-- 'uncertain' → human review. The Edge Function adds image and meaning-based
-- moderation on top; reports and moderators are the last layer.
-- -----------------------------------------------------------------------------
create table private.yard_screen_terms (
  term    text primary key check (term ~ '^[a-z0-9 :]{2,40}$'),
  level   text not null check (level in ('high', 'uncertain', 'allow')),
  -- token: a whole word; phrase: whole words in order; compact: anywhere once spaces and
  -- symbols are removed (long, distinctive words only, so "w-e-e-d" style splits are caught).
  match   text not null check (match in ('token', 'phrase', 'compact', 'raw')),
  label   text not null check (char_length(label) between 2 and 40)
);
revoke all on private.yard_screen_terms from public, anon, authenticated;

insert into private.yard_screen_terms (term, level, match, label) values
  -- Drugs / controlled substances (§38: "trade for marijuana", "trade for pills")
  ('marijuana', 'high', 'compact', 'drugs'), ('marihuana', 'high', 'compact', 'drugs'),
  ('marjuana', 'high', 'compact', 'drugs'), ('mariwana', 'high', 'compact', 'drugs'),
  ('maryjane', 'high', 'compact', 'drugs'), ('cannabis', 'high', 'compact', 'drugs'),
  ('weed', 'high', 'token', 'drugs'), ('weeds', 'uncertain', 'token', 'drugs'),
  ('kush', 'high', 'token', 'drugs'), ('zaza', 'high', 'token', 'drugs'), ('thc', 'high', 'token', 'drugs'),
  ('cbd', 'uncertain', 'token', 'drugs'), ('edibles', 'uncertain', 'token', 'drugs'),
  ('preroll', 'high', 'compact', 'drugs'), ('pre roll', 'high', 'phrase', 'drugs'),
  ('prerolls', 'high', 'compact', 'drugs'), ('blunt', 'uncertain', 'token', 'drugs'),
  ('blunts', 'uncertain', 'token', 'drugs'), ('joints', 'uncertain', 'token', 'drugs'),
  ('dab', 'uncertain', 'token', 'drugs'), ('dabs', 'uncertain', 'token', 'drugs'),
  ('carts', 'uncertain', 'token', 'drugs'), ('420', 'uncertain', 'raw', 'drugs'),
  ('cocaine', 'high', 'compact', 'drugs'), ('coke', 'uncertain', 'token', 'drugs'),
  ('mdma', 'high', 'token', 'drugs'), ('ecstasy', 'high', 'compact', 'drugs'),
  ('molly', 'uncertain', 'token', 'drugs'), ('xanax', 'high', 'compact', 'drugs'),
  ('xans', 'high', 'token', 'drugs'), ('xannies', 'high', 'token', 'drugs'),
  ('zan bars', 'high', 'phrase', 'drugs'), ('percs', 'high', 'token', 'drugs'), ('perc', 'high', 'token', 'drugs'),
  ('percocet', 'high', 'compact', 'drugs'), ('oxy', 'uncertain', 'token', 'drugs'),
  ('oxycodone', 'high', 'compact', 'drugs'), ('oxycontin', 'high', 'compact', 'drugs'),
  ('adderall', 'high', 'compact', 'drugs'), ('addy', 'uncertain', 'token', 'drugs'),
  ('addies', 'high', 'token', 'drugs'), ('vyvanse', 'high', 'compact', 'drugs'),
  ('ritalin', 'high', 'compact', 'drugs'), ('fentanyl', 'high', 'compact', 'drugs'),
  ('fent', 'high', 'token', 'drugs'), ('heroin', 'high', 'token', 'drugs'),
  ('meth', 'high', 'token', 'drugs'), ('methamphetamine', 'high', 'compact', 'drugs'),
  ('ketamine', 'high', 'compact', 'drugs'), ('lsd', 'high', 'token', 'drugs'),
  ('acid tabs', 'high', 'phrase', 'drugs'), ('shrooms', 'high', 'compact', 'drugs'),
  ('psilocybin', 'high', 'compact', 'drugs'), ('codeine', 'high', 'compact', 'drugs'),
  ('promethazine', 'high', 'compact', 'drugs'), ('purple drank', 'uncertain', 'phrase', 'drugs'),
  ('pills', 'high', 'token', 'drugs'), ('pill', 'high', 'token', 'drugs'),
  ('opioids', 'high', 'token', 'drugs'), ('opiates', 'high', 'token', 'drugs'),
  ('steroids', 'uncertain', 'token', 'drugs'), ('plugemoji', 'uncertain', 'token', 'drugs'),
  ('rx', 'uncertain', 'token', 'drugs'), ('snowemoji', 'uncertain', 'token', 'drugs'),
  -- Alcohol, tobacco, vaping (campus policy and age rules)
  ('alcohol', 'uncertain', 'token', 'alcohol'), ('liquor', 'uncertain', 'token', 'alcohol'),
  ('vodka', 'uncertain', 'token', 'alcohol'), ('tequila', 'uncertain', 'token', 'alcohol'),
  ('whiskey', 'uncertain', 'token', 'alcohol'), ('hennessy', 'uncertain', 'token', 'alcohol'),
  ('henny', 'uncertain', 'token', 'alcohol'), ('beer', 'uncertain', 'token', 'alcohol'),
  ('vape', 'uncertain', 'token', 'tobacco'), ('vapes', 'uncertain', 'token', 'tobacco'),
  ('juul', 'uncertain', 'token', 'tobacco'), ('nicotine', 'uncertain', 'token', 'tobacco'),
  -- Weapons
  ('gun', 'high', 'token', 'weapons'), ('guns', 'high', 'token', 'weapons'),
  ('pistol', 'high', 'token', 'weapons'), ('rifle', 'high', 'token', 'weapons'),
  ('shotgun', 'high', 'compact', 'weapons'), ('handgun', 'high', 'compact', 'weapons'),
  ('firearm', 'high', 'compact', 'weapons'), ('ammo', 'high', 'token', 'weapons'),
  ('ammunition', 'high', 'compact', 'weapons'), ('glock', 'high', 'token', 'weapons'),
  ('ar15', 'high', 'raw', 'weapons'), ('ak47', 'high', 'raw', 'weapons'),
  ('ar 15', 'high', 'raw', 'weapons'), ('ak 47', 'high', 'raw', 'weapons'),
  ('switchblade', 'high', 'compact', 'weapons'), ('brass knuckles', 'high', 'phrase', 'weapons'),
  ('silencer', 'high', 'token', 'weapons'), ('explosives', 'high', 'token', 'weapons'),
  ('taser', 'uncertain', 'token', 'weapons'),
  -- Fake documents, counterfeits, stolen goods
  ('fake id', 'high', 'phrase', 'fake documents'), ('fake ids', 'high', 'phrase', 'fake documents'),
  ('counterfeit', 'high', 'compact', 'counterfeit'), ('replica', 'uncertain', 'token', 'counterfeit'),
  ('1:1', 'uncertain', 'raw', 'counterfeit'), ('stolen', 'uncertain', 'token', 'stolen goods'),
  ('no questions asked', 'uncertain', 'phrase', 'stolen goods'),
  -- Sexual services
  ('escort', 'uncertain', 'token', 'sexual services'), ('escorts', 'uncertain', 'token', 'sexual services'),
  ('escort service', 'high', 'phrase', 'sexual services'), ('nudes', 'high', 'token', 'sexual services'),
  ('sex', 'uncertain', 'token', 'sexual services'), ('hookup', 'uncertain', 'token', 'sexual services'),
  ('onlyfans', 'uncertain', 'compact', 'sexual services'),
  -- Academic dishonesty (tutoring is allowed; doing someone's graded work is not)
  ('take your exam', 'uncertain', 'phrase', 'academic dishonesty'),
  ('take your test', 'uncertain', 'phrase', 'academic dishonesty'),
  ('write your essay', 'uncertain', 'phrase', 'academic dishonesty'),
  ('do your homework', 'uncertain', 'phrase', 'academic dishonesty'),
  ('take your class', 'uncertain', 'phrase', 'academic dishonesty'),
  -- Everyday phrases that contain a flagged word (removed before matching)
  ('weed eater', 'allow', 'phrase', 'tools'), ('weed whacker', 'allow', 'phrase', 'tools'),
  ('weed killer', 'allow', 'phrase', 'tools'), ('glue gun', 'allow', 'phrase', 'tools'),
  ('hot glue gun', 'allow', 'phrase', 'tools'), ('heat gun', 'allow', 'phrase', 'tools'),
  ('massage gun', 'allow', 'phrase', 'fitness'), ('nerf gun', 'allow', 'phrase', 'toys'),
  ('water gun', 'allow', 'phrase', 'toys'), ('water pistol', 'allow', 'phrase', 'toys'),
  ('staple gun', 'allow', 'phrase', 'tools'), ('nail gun', 'allow', 'phrase', 'tools'),
  ('spray gun', 'allow', 'phrase', 'tools'), ('caulk gun', 'allow', 'phrase', 'tools'),
  ('gun metal', 'allow', 'phrase', 'colors'), ('top gun', 'allow', 'phrase', 'movies'),
  ('pill organizer', 'allow', 'phrase', 'home'), ('pill box', 'allow', 'phrase', 'home'),
  ('ford escort', 'allow', 'phrase', 'cars');

-- Normalise: lower case, emojis to words, leetspeak to letters, stretched letters
-- (3+ repeats → 2), single letters split by spaces or symbols joined together.
create or replace function private.yard_normalize(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  s text := lower(coalesce(p_text, ''));
  v_run text;
begin
  s := replace(s, chr(65039), '');  -- variation selector
  s := replace(s, '🍃', ' weed ');
  s := replace(s, '🌿', ' weed ');
  s := replace(s, '🍁', ' weed ');
  s := replace(s, '🥦', ' weed ');
  s := replace(s, '💨', ' smoke ');
  s := replace(s, '💊', ' pills ');
  s := replace(s, '💉', ' needle ');
  s := replace(s, '🍄', ' shrooms ');
  s := replace(s, '❄', ' snowemoji ');
  s := replace(s, '🔌', ' plugemoji ');
  s := replace(s, '🔫', ' gun ');
  s := replace(s, '🍆', ' sex ');
  s := replace(s, '🍑', ' sex ');
  s := translate(s, '0134578@$!|€£', 'oieastbasiiel');
  s := translate(s, 'àáâäãåèéêëìíîïòóôöõùúûüñç', 'aaaaaaeeeeiiiiooooouuuunc');
  s := regexp_replace(s, '([a-z])\1{2,}', '\1\1', 'g');
  -- Join runs of single letters split by spaces/symbols: "w e e d", "w.e.e.d", "w-e-e-d".
  for v_run in
    select m[1] from regexp_matches(s, '((?:\m[a-z][^a-z0-9]{1,3}){2,}[a-z]\M)', 'g') as m
  loop
    s := replace(s, v_run, ' ' || regexp_replace(v_run, '[^a-z]', '', 'g') || ' ');
  end loop;
  return s;
end;
$$;
revoke all on function private.yard_normalize(text) from public;

-- Returns {"risk": "low"|"uncertain"|"high", "labels": [...], "terms": [...]}.
create or replace function private.yard_screen(p_text text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_raw text := ' ' || regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9:]+', ' ', 'g') || ' ';
  v_norm text := private.yard_normalize(p_text);
  v_words text := ' ' || regexp_replace(v_norm, '[^a-z]+', ' ', 'g') || ' ';
  v_compact text := regexp_replace(v_norm, '[^a-z]+', '', 'g');
  v_hits record;
  v_allow text;
begin
  for v_allow in select a.term from private.yard_screen_terms a where a.level = 'allow' loop
    v_words := replace(v_words, ' ' || v_allow || ' ', ' ');
    v_compact := replace(v_compact, replace(v_allow, ' ', ''), '');
  end loop;
  select coalesce(array_agg(distinct t.term order by t.term), '{}') as terms,
         coalesce(array_agg(distinct t.label order by t.label), '{}') as labels,
         coalesce(bool_or(t.level = 'high'), false) as high,
         count(*) as n
    into v_hits
  from private.yard_screen_terms t
  where t.level <> 'allow' and ((t.match = 'token'   and position(' ' || t.term || ' ' in v_words) > 0)
     or (t.match = 'phrase'  and position(' ' || t.term || ' ' in v_words) > 0)
     or (t.match = 'compact' and position(t.term in v_compact) > 0)
     or (t.match = 'raw'     and position(' ' || t.term || ' ' in v_raw) > 0));
  return jsonb_build_object(
    'risk', case when v_hits.high then 'high' when v_hits.n > 0 then 'uncertain' else 'low' end,
    'labels', to_jsonb(v_hits.labels),
    'terms', to_jsonb(v_hits.terms));
end;
$$;
revoke all on function private.yard_screen(text) from public;

-- -----------------------------------------------------------------------------
-- Listings
-- -----------------------------------------------------------------------------
create table public.yard_listings (
  id                  uuid primary key default gen_random_uuid(),
  university_id       uuid not null references public.universities (id) on delete cascade,
  seller_id           uuid not null references public.profiles (id) on delete cascade,
  -- 'school' = University Admin, Faculty, Staff or Active Alum (stamped at creation, like
  -- events.host_kind). Alumni and Active Alum only see school listings.
  seller_kind         text not null default 'member' check (seller_kind in ('school', 'member')),
  kind                public.yard_listing_kind not null,
  category_id         uuid not null references public.yard_categories (id) on delete restrict,
  exchange_type       public.yard_exchange_type not null,
  title               text not null check (char_length(btrim(title)) between 3 and 80),
  description         text not null check (char_length(btrim(description)) between 10 and 1500),
  condition           public.yard_item_condition,
  price_cents         integer check (price_cents between 100 and 1000000),
  trade_preference    text check (char_length(trade_preference) <= 200),
  service_terms       text check (char_length(service_terms) <= 300),
  opening_bid_cents   integer check (opening_bid_cents between 100 and 1000000),
  bid_increment_cents integer not null default 100 check (bid_increment_cents in (100, 500, 1000, 2500)),
  auction_ends_at     timestamptz,
  original_ends_at    timestamptz,
  current_bid_cents   integer check (current_bid_cents between 100 and 1000000),
  bid_count           integer not null default 0 check (bid_count >= 0),
  photo_paths         text[] not null default '{}' check (cardinality(photo_paths) <= 4),
  meetup_spot_id      uuid references public.yard_meetup_spots (id) on delete set null,
  status              public.yard_listing_status not null default 'draft',
  -- Result of the automated checks: {"rule": {...}, "ai": {...}} (seller and moderators only).
  screening           jsonb not null default '{}'::jsonb,
  rejection_reason    text check (char_length(rejection_reason) <= 500),
  appeal_note         text check (char_length(appeal_note) <= 500),
  appealed_at         timestamptz,
  under_review_at     timestamptz,
  moderation_note     text check (char_length(moderation_note) <= 500),
  reviewed_by         uuid references public.profiles (id) on delete set null,
  reviewed_at         timestamptz,
  submitted_at        timestamptz,
  published_at        timestamptz,
  closed_at           timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint yard_listings_shape check (
    case exchange_type
      when 'sell' then price_cents is not null and opening_bid_cents is null and auction_ends_at is null
      when 'free' then price_cents is null and opening_bid_cents is null and auction_ends_at is null
      when 'trade' then price_cents is null and opening_bid_cents is null and auction_ends_at is null
                        and char_length(btrim(coalesce(trade_preference, ''))) >= 3
      when 'service_exchange' then kind = 'service' and price_cents is null and opening_bid_cents is null
                        and auction_ends_at is null and char_length(btrim(coalesce(trade_preference, ''))) >= 3
      when 'auction' then price_cents is null and opening_bid_cents is not null and auction_ends_at is not null
    end),
  constraint yard_listings_condition check (condition is null or kind = 'item')
);
comment on table public.yard_listings is
  'The Yard listings (spec §34–§37). Prices are listed prices; Get Active doesn''t process payments.';
create index yard_listings_browse_idx on public.yard_listings (university_id, status, published_at desc);
create index yard_listings_seller_idx on public.yard_listings (seller_id, created_at desc);
create index yard_listings_category_idx on public.yard_listings (category_id);
create index yard_listings_spot_idx on public.yard_listings (meetup_spot_id);
create index yard_listings_reviewer_idx on public.yard_listings (reviewed_by);
create index yard_listings_auction_idx on public.yard_listings (auction_ends_at)
  where exchange_type = 'auction' and status = 'active';
create index yard_listings_search_idx on public.yard_listings
  using gin (to_tsvector('english', title || ' ' || description));

create trigger yard_listings_set_updated_at
  before update on public.yard_listings
  for each row execute function private.set_updated_at();

-- Seller writes. Status, counters, moderation fields and timestamps are owned by
-- the server (RPCs run as the table owner and skip this check). Changing the
-- content of a submitted listing sends it back to draft so it's screened again.
-- Security invoker on purpose: current_user tells a member's direct write apart from
-- the definer RPCs below (which run as the owner).
create or replace function private.guard_yard_listing_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_limits record;
  v_cat public.yard_categories;
  v_path text;
  v_content_changed boolean;
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;
  select * into v_limits from private.yard_limits();

  new.title := btrim(new.title);
  new.description := btrim(new.description);
  new.trade_preference := nullif(btrim(coalesce(new.trade_preference, '')), '');
  new.service_terms := nullif(btrim(coalesce(new.service_terms, '')), '');

  if tg_op = 'INSERT' then
    if private.yard_is_restricted(auth.uid(), new.university_id) then
      raise exception 'Your Yard access is paused, so you can''t create listings right now' using errcode = '42501';
    end if;
    if (select count(*) from public.yard_listings l
        where l.seller_id = auth.uid() and l.created_at > now() - interval '1 day') >= v_limits.listings_per_day then
      raise exception 'You can create up to % listings a day', v_limits.listings_per_day using errcode = '54000';
    end if;
    new.seller_id := auth.uid();
    new.seller_kind := case when private.is_school_host(auth.uid(), new.university_id) then 'school' else 'member' end;
    new.status := 'draft';
    new.screening := '{}'::jsonb;
    new.rejection_reason := null;
    new.appeal_note := null;
    new.appealed_at := null;
    new.under_review_at := null;
    new.moderation_note := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.submitted_at := null;
    new.published_at := null;
    new.closed_at := null;
    new.current_bid_cents := null;
    new.bid_count := 0;
    new.original_ends_at := null;
    new.photo_paths := '{}';   -- photos are added after upload (they live in the listing's folder)
    new.created_at := now();
  else
    if new.seller_id is distinct from old.seller_id or new.university_id is distinct from old.university_id
       or new.seller_kind is distinct from old.seller_kind or new.status is distinct from old.status
       or new.screening is distinct from old.screening or new.rejection_reason is distinct from old.rejection_reason
       or new.appeal_note is distinct from old.appeal_note or new.appealed_at is distinct from old.appealed_at
       or new.under_review_at is distinct from old.under_review_at
       or new.moderation_note is distinct from old.moderation_note or new.reviewed_by is distinct from old.reviewed_by
       or new.reviewed_at is distinct from old.reviewed_at or new.submitted_at is distinct from old.submitted_at
       or new.published_at is distinct from old.published_at or new.closed_at is distinct from old.closed_at
       or new.current_bid_cents is distinct from old.current_bid_cents or new.bid_count is distinct from old.bid_count
       or new.original_ends_at is distinct from old.original_ends_at or new.created_at is distinct from old.created_at then
      raise exception 'That listing field can''t be changed' using errcode = '42501';
    end if;
    v_content_changed :=
      new.kind is distinct from old.kind or new.category_id is distinct from old.category_id
      or new.exchange_type is distinct from old.exchange_type or new.title is distinct from old.title
      or new.description is distinct from old.description or new.condition is distinct from old.condition
      or new.price_cents is distinct from old.price_cents or new.trade_preference is distinct from old.trade_preference
      or new.service_terms is distinct from old.service_terms
      or new.opening_bid_cents is distinct from old.opening_bid_cents
      or new.bid_increment_cents is distinct from old.bid_increment_cents
      or new.auction_ends_at is distinct from old.auction_ends_at
      or new.photo_paths is distinct from old.photo_paths;
    if old.status in ('reserved', 'completed', 'ended', 'withdrawn', 'removed') then
      raise exception 'This listing can''t be edited any more' using errcode = '23514';
    end if;
    if v_content_changed and old.bid_count > 0 then
      raise exception 'An auction with bids can''t be changed' using errcode = '23514';
    end if;
    if v_content_changed and old.status <> 'draft' then
      if exists (select 1 from public.yard_offers o
                 where o.listing_id = old.id and o.status in ('pending', 'accepted')) then
        raise exception 'Decline or finish the open offers before changing this listing' using errcode = '23514';
      end if;
      -- Back to draft: it has to be submitted and screened again.
      new.status := 'draft';
      new.published_at := null;
      new.rejection_reason := null;
      new.screening := '{}'::jsonb;
    end if;
  end if;

  if new.university_id is distinct from private.current_university_id() then
    raise exception 'Listings belong to your own university' using errcode = '42501';
  end if;
  select * into v_cat from public.yard_categories c where c.id = new.category_id;
  if not found or not v_cat.is_active
     or (v_cat.university_id is not null and v_cat.university_id <> new.university_id) then
    raise exception 'Choose one of The Yard''s categories' using errcode = '23514';
  end if;
  if v_cat.kind <> new.kind then
    raise exception 'That category is for %s', case when v_cat.kind = 'item' then 'item' else 'service' end
      using errcode = '23514';
  end if;
  if new.meetup_spot_id is not null and not exists (
       select 1 from public.yard_meetup_spots s
       where s.id = new.meetup_spot_id and s.university_id = new.university_id and s.is_active) then
    raise exception 'Choose one of your campus''s safe meetup spots' using errcode = '23514';
  end if;
  foreach v_path in array new.photo_paths loop
    if v_path !~ ('^' || new.university_id::text || '/' || new.id::text || '/[A-Za-z0-9._-]{1,80}$') then
      raise exception 'Listing photos must be uploaded to the listing''s own folder' using errcode = '23514';
    end if;
  end loop;
  if cardinality(new.photo_paths) <> (select count(distinct p) from unnest(new.photo_paths) p) then
    raise exception 'Each photo can only be added once' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_yard_listing_write() from public;

-- -----------------------------------------------------------------------------
-- Offers (no direct messaging: structured offers only) and bids
-- -----------------------------------------------------------------------------
create table public.yard_offers (
  id                uuid primary key default gen_random_uuid(),
  listing_id        uuid not null references public.yard_listings (id) on delete cascade,
  university_id     uuid not null references public.universities (id) on delete cascade,
  buyer_id          uuid not null references public.profiles (id) on delete cascade,
  kind              public.yard_offer_kind not null,
  status            public.yard_offer_status not null default 'pending',
  -- Trade offers: what the buyer offers in exchange (screened). No free-form chat.
  offer_text        text check (char_length(offer_text) <= 280),
  -- Listed price (request) or winning bid (auction_win) when the offer was made.
  amount_cents      integer check (amount_cents between 0 and 1000000),
  meetup_spot_id    uuid references public.yard_meetup_spots (id) on delete set null,
  meetup_at         timestamptz,
  seller_arrived_at timestamptz,
  buyer_arrived_at  timestamptz,
  responded_at      timestamptz,
  closed_at         timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index yard_offers_one_open on public.yard_offers (listing_id, buyer_id)
  where status in ('pending', 'accepted');
create index yard_offers_listing_idx on public.yard_offers (listing_id, status);
create index yard_offers_buyer_idx on public.yard_offers (buyer_id, created_at desc);
create index yard_offers_university_idx on public.yard_offers (university_id);
create index yard_offers_spot_idx on public.yard_offers (meetup_spot_id);
create trigger yard_offers_set_updated_at
  before update on public.yard_offers
  for each row execute function private.set_updated_at();

create table public.yard_bids (
  id            uuid primary key default gen_random_uuid(),
  listing_id    uuid not null references public.yard_listings (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  bidder_id     uuid not null references public.profiles (id) on delete cascade,
  amount_cents  integer not null check (amount_cents between 100 and 1000000),
  created_at    timestamptz not null default now()
);
create index yard_bids_listing_idx on public.yard_bids (listing_id, amount_cents desc, created_at);
create index yard_bids_bidder_idx on public.yard_bids (bidder_id, created_at desc);
create index yard_bids_university_idx on public.yard_bids (university_id);

-- Arrival attempts at a meetup spot (rate limit only; no coordinates are kept).
create table private.yard_arrival_attempts (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  offer_id     uuid not null references public.yard_offers (id) on delete cascade,
  outcome      text not null,
  attempted_at timestamptz not null default now()
);
create index yard_arrival_attempts_user_idx on private.yard_arrival_attempts (user_id, attempted_at desc);
create index yard_arrival_attempts_offer_idx on private.yard_arrival_attempts (offer_id);
revoke all on private.yard_arrival_attempts from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Visibility
-- -----------------------------------------------------------------------------
create or replace function private.yard_is_participant(p_listing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    exists (select 1 from public.yard_offers o where o.listing_id = p_listing_id and o.buyer_id = auth.uid())
    or exists (select 1 from public.yard_bids b where b.listing_id = p_listing_id and b.bidder_id = auth.uid()));
$$;
revoke all on function private.yard_is_participant(uuid) from public;
grant execute on function private.yard_is_participant(uuid) to authenticated;

-- One rule for the table, the RPCs and the photo bucket.
create or replace function private.yard_listing_visible(
  p_listing_id uuid, p_university_id uuid, p_seller_id uuid, p_seller_kind text,
  p_status public.yard_listing_status, p_under_review_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    p_seller_id = auth.uid()
    or private.yard_can_moderate(p_university_id)
    or (
      p_university_id = private.current_university_id()
      and private.has_permission('yard.view', p_university_id)
      and p_under_review_at is null
      and (p_seller_kind = 'school' or private.viewer_sees_member_events())
      and not private.is_blocked_between(auth.uid(), p_seller_id)
      and (
        (p_status in ('active', 'reserved') and not private.yard_is_restricted(p_seller_id, p_university_id))
        or (p_status in ('reserved', 'completed', 'ended', 'withdrawn') and private.yard_is_participant(p_listing_id))
      )
    ));
$$;
revoke all on function private.yard_listing_visible(uuid, uuid, uuid, text, public.yard_listing_status, timestamptz) from public;
grant execute on function private.yard_listing_visible(uuid, uuid, uuid, text, public.yard_listing_status, timestamptz) to authenticated;

create or replace function private.yard_can_view_listing(p_listing_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.yard_listings l
    where l.id = p_listing_id
      and private.yard_listing_visible(l.id, l.university_id, l.seller_id, l.seller_kind, l.status, l.under_review_at));
$$;
revoke all on function private.yard_can_view_listing(uuid) from public;
grant execute on function private.yard_can_view_listing(uuid) to authenticated;

-- Can the signed-in member take part (offer, bid, claim) in this listing?
create or replace function private.assert_yard_participation(p_listing public.yard_listings)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.has_permission('yard.list', p_listing.university_id) then
    raise exception 'Your account can''t take part in The Yard' using errcode = '42501';
  end if;
  if not private.yard_listing_visible(p_listing.id, p_listing.university_id, p_listing.seller_id,
                                      p_listing.seller_kind, p_listing.status, p_listing.under_review_at) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if p_listing.seller_id = auth.uid() then
    raise exception 'This is your own listing' using errcode = '22023';
  end if;
  if private.yard_is_restricted(auth.uid(), p_listing.university_id) then
    raise exception 'Your Yard access is paused, so you can''t make offers or bids right now' using errcode = '42501';
  end if;
  if p_listing.status <> 'active' then
    raise exception 'This listing isn''t available any more' using errcode = '23514';
  end if;
end;
$$;
revoke all on function private.assert_yard_participation(public.yard_listings) from public;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.yard_listings enable row level security;
revoke all on public.yard_listings from anon;
create policy "Members see Yard listings they may see"
  on public.yard_listings for select to authenticated
  using (private.yard_listing_visible(id, university_id, seller_id, seller_kind, status, under_review_at));
create policy "Members with yard.list create listings"
  on public.yard_listings for insert to authenticated
  with check (seller_id = (select auth.uid())
              and university_id = (select private.current_university_id())
              and (select private.has_permission('yard.list', university_id)));
create policy "Sellers edit their listings"
  on public.yard_listings for update to authenticated
  using (seller_id = (select auth.uid()))
  with check (seller_id = (select auth.uid()));
-- Live listings are withdrawn first (yard_withdraw_listing tells anyone with an open offer).
create policy "Sellers delete listings that aren't live"
  on public.yard_listings for delete to authenticated
  using (seller_id = (select auth.uid())
         and status in ('draft', 'screening', 'rejected', 'withdrawn', 'completed', 'ended'));

create trigger yard_listings_guard
  before insert or update on public.yard_listings
  for each row execute function private.guard_yard_listing_write();

alter table public.yard_offers enable row level security;
revoke all on public.yard_offers from anon;
revoke insert, update, delete on public.yard_offers from authenticated;
create policy "Buyers and sellers see their offers; moderators see their university's"
  on public.yard_offers for select to authenticated
  using (buyer_id = (select auth.uid())
         or exists (select 1 from public.yard_listings l
                    where l.id = listing_id and l.seller_id = (select auth.uid()))
         or (select private.yard_can_moderate(university_id)));

alter table public.yard_bids enable row level security;
revoke all on public.yard_bids from anon;
revoke insert, update, delete on public.yard_bids from authenticated;
-- Other bidders' identities stay private; amounts are shown through yard_listing_bids().
create policy "Bidders see their bids; sellers and moderators see a listing's bids"
  on public.yard_bids for select to authenticated
  using (bidder_id = (select auth.uid())
         or exists (select 1 from public.yard_listings l
                    where l.id = listing_id and l.seller_id = (select auth.uid()))
         or (select private.yard_can_moderate(university_id)));

-- -----------------------------------------------------------------------------
-- Photos: private bucket yard-photos, <university_id>/<listing_id>/<file>.
-- Sellers upload while the listing isn't finished; viewers of the listing read.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('yard-photos', 'yard-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.can_manage_yard_folder(p_university text, p_listing text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.yard_listings l
    where l.id::text = p_listing and l.university_id::text = p_university
      and ((l.seller_id = auth.uid() and l.status in ('draft', 'screening', 'rejected', 'pending_review', 'active',
                                                       'withdrawn', 'completed', 'ended'))
           or private.yard_can_moderate(l.university_id)));
$$;
create or replace function private.can_view_yard_folder(p_university text, p_listing text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.yard_listings l
    where l.id::text = p_listing and l.university_id::text = p_university
      and private.yard_listing_visible(l.id, l.university_id, l.seller_id, l.seller_kind, l.status, l.under_review_at));
$$;
revoke all on function private.can_manage_yard_folder(text, text) from public;
revoke all on function private.can_view_yard_folder(text, text) from public;
grant execute on function private.can_manage_yard_folder(text, text) to authenticated;
grant execute on function private.can_view_yard_folder(text, text) to authenticated;

create policy "Sellers upload Yard photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'yard-photos'
    and array_length(storage.foldername(name), 1) = 2
    and (select private.can_manage_yard_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );
create policy "Sellers delete Yard photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'yard-photos'
    and (select private.can_manage_yard_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );
create policy "Members see photos of Yard listings they can see"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'yard-photos'
    and (select private.can_view_yard_folder((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

-- -----------------------------------------------------------------------------
-- Listing flow (§37): submit → automated checks → publish / human review / reject
-- -----------------------------------------------------------------------------
create or replace function private.yard_listing_text(p_listing public.yard_listings)
returns text
language sql
stable
set search_path = ''
as $$
  select concat_ws(' ', p_listing.title, p_listing.description, p_listing.trade_preference, p_listing.service_terms);
$$;
revoke all on function private.yard_listing_text(public.yard_listings) from public;

create or replace function private.yard_rejection_message(p_labels jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select format('This listing looks like it offers or asks for something The Yard doesn''t allow (%s). '
                'Remove it and submit again, or ask for a human review if we got it wrong.',
                coalesce((select string_agg(x, ', ') from jsonb_array_elements_text(p_labels) x), 'prohibited content'));
$$;
revoke all on function private.yard_rejection_message(jsonb) from public;

-- Seller submits a draft (or retries a stuck check). Returns {status, risk, labels, message}.
create or replace function public.yard_submit_listing(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits record;
  v_listing public.yard_listings;
  v_rule jsonb;
  v_message text;
begin
  select * into v_limits from private.yard_limits();
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found or v_listing.seller_id is distinct from auth.uid() then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('yard.list', v_listing.university_id) then
    raise exception 'Your account can''t list in The Yard' using errcode = '42501';
  end if;
  if private.yard_is_restricted(auth.uid(), v_listing.university_id) then
    raise exception 'Your Yard access is paused, so you can''t publish listings right now' using errcode = '42501';
  end if;
  if v_listing.status not in ('draft', 'screening') then
    raise exception 'Only drafts can be submitted' using errcode = '23514';
  end if;
  if (select count(*) from public.audit_log a
      where a.actor_id = auth.uid() and a.action = 'yard.listing_submitted'
        and a.created_at > now() - interval '1 day') >= v_limits.submits_per_day then
    raise exception 'You can submit up to % listings a day', v_limits.submits_per_day using errcode = '54000';
  end if;
  if v_listing.kind = 'item' and cardinality(v_listing.photo_paths) = 0 then
    raise exception 'Add at least one photo of the item' using errcode = '23514';
  end if;
  if v_listing.exchange_type = 'auction' and (
       v_listing.auction_ends_at < now() + make_interval(hours => v_limits.auction_min_hours) - interval '5 minutes'
       or v_listing.auction_ends_at > now() + make_interval(days => v_limits.auction_max_days) + interval '5 minutes') then
    raise exception 'Auctions run from % hour to % days. Pick a new end time.',
      v_limits.auction_min_hours, v_limits.auction_max_days using errcode = '23514';
  end if;

  v_rule := private.yard_screen(private.yard_listing_text(v_listing));
  perform private.write_audit(v_listing.university_id, 'yard.listing_submitted', 'yard_listings',
    v_listing.id::text, jsonb_build_object('risk', v_rule ->> 'risk', 'labels', v_rule -> 'labels'));

  if v_rule ->> 'risk' = 'high' then
    v_message := private.yard_rejection_message(v_rule -> 'labels');
    update public.yard_listings
       set status = 'rejected', screening = jsonb_build_object('rule', v_rule),
           rejection_reason = v_message, submitted_at = now()
     where id = v_listing.id;
    perform private.write_audit(v_listing.university_id, 'yard.listing_rejected', 'yard_listings',
      v_listing.id::text, jsonb_build_object('by', 'text_screen', 'labels', v_rule -> 'labels'));
    perform private.yard_add_strike(v_listing.seller_id, v_listing.university_id, v_listing.id, 'auto_rejected');
    return jsonb_build_object('status', 'rejected', 'risk', 'high', 'labels', v_rule -> 'labels', 'message', v_message);
  end if;

  update public.yard_listings
     set status = 'screening', screening = jsonb_build_object('rule', v_rule), submitted_at = now(),
         rejection_reason = null
   where id = v_listing.id;
  return jsonb_build_object('status', 'screening', 'risk', v_rule ->> 'risk', 'labels', v_rule -> 'labels',
                            'message', null);
end;
$$;
revoke all on function public.yard_submit_listing(uuid) from public, anon;
grant execute on function public.yard_submit_listing(uuid) to authenticated;

-- The yard-submit Edge Function (service role) reports the image/meaning check:
--   p_ai = {"available": bool, "flagged": bool, "high": bool, "categories": [...], "model": "..."}
-- Not available / flagged / uncertain text → human review. High → rejected. Otherwise published.
create or replace function public.yard_finish_screening(p_listing_id uuid, p_ai jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.yard_listings;
  v_status public.yard_listing_status;
  v_message text;
  v_labels jsonb;
begin
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if v_listing.status <> 'screening' then
    return jsonb_build_object('status', v_listing.status, 'message', v_listing.rejection_reason);
  end if;
  v_labels := coalesce(p_ai -> 'categories', '[]'::jsonb);

  if coalesce((p_ai ->> 'high')::boolean, false) then
    v_status := 'rejected';
    v_message := private.yard_rejection_message(v_labels);
  elsif coalesce((p_ai ->> 'available')::boolean, false) is false
        or coalesce((p_ai ->> 'flagged')::boolean, false)
        or v_listing.screening -> 'rule' ->> 'risk' = 'uncertain' then
    v_status := 'pending_review';
  else
    v_status := 'active';
  end if;

  update public.yard_listings
     set status = v_status,
         screening = v_listing.screening || jsonb_build_object('ai', coalesce(p_ai, '{}'::jsonb)),
         rejection_reason = v_message,
         published_at = case when v_status = 'active' then now() else null end,
         original_ends_at = case when v_status = 'active' then auction_ends_at else original_ends_at end
   where id = v_listing.id;

  if v_status = 'rejected' then
    perform private.write_audit(v_listing.university_id, 'yard.listing_rejected', 'yard_listings',
      v_listing.id::text, jsonb_build_object('by', 'ai_moderation', 'categories', v_labels));
    perform private.yard_add_strike(v_listing.seller_id, v_listing.university_id, v_listing.id, 'auto_rejected');
    perform private.notify(v_listing.seller_id, 'yard', 'Your listing wasn''t published', v_message,
      jsonb_build_object('route', '/yard/' || v_listing.id));
  elsif v_status = 'pending_review' then
    perform private.write_audit(v_listing.university_id, 'yard.listing_held', 'yard_listings',
      v_listing.id::text, jsonb_build_object('ai_available', coalesce((p_ai ->> 'available')::boolean, false),
                                             'rule_risk', v_listing.screening -> 'rule' ->> 'risk'));
    perform private.notify(v_listing.seller_id, 'yard', 'Your listing is being reviewed',
      format('“%s” needs a quick check by a University Admin before it goes live.', v_listing.title),
      jsonb_build_object('route', '/yard/' || v_listing.id));
  else
    perform private.write_audit(v_listing.university_id, 'yard.listing_published', 'yard_listings',
      v_listing.id::text, '{}'::jsonb);
  end if;
  return jsonb_build_object('status', v_status, 'message', v_message);
end;
$$;
revoke all on function public.yard_finish_screening(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.yard_finish_screening(uuid, jsonb) to service_role;

-- Appeal (§39 review/appeal path): a rejected listing goes to human review once.
create or replace function public.yard_appeal_listing(p_listing_id uuid, p_note text)
returns public.yard_listing_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.yard_listings;
  v_note text := btrim(coalesce(p_note, ''));
begin
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found or v_listing.seller_id is distinct from auth.uid() then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if v_listing.status <> 'rejected' then
    raise exception 'Only rejected listings can be appealed' using errcode = '23514';
  end if;
  if v_listing.appealed_at is not null then
    raise exception 'This listing was already reviewed by a person' using errcode = '23514';
  end if;
  if char_length(v_note) not between 10 and 500 then
    raise exception 'Tell the reviewer why it’s allowed (10–500 characters)' using errcode = '22023';
  end if;
  if private.yard_screen(v_note) ->> 'risk' = 'high' then
    raise exception 'Your note includes something The Yard doesn''t allow' using errcode = '22023';
  end if;
  update public.yard_listings
     set status = 'pending_review', appeal_note = v_note, appealed_at = now()
   where id = v_listing.id;
  perform private.write_audit(v_listing.university_id, 'yard.listing_appealed', 'yard_listings',
    v_listing.id::text, '{}'::jsonb);
  return 'pending_review';
end;
$$;
revoke all on function public.yard_appeal_listing(uuid, text) from public, anon;
grant execute on function public.yard_appeal_listing(uuid, text) to authenticated;

-- Close the open offers of a listing and tell the buyers.
create or replace function private.yard_close_open_offers(p_listing public.yard_listings, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer record;
begin
  for v_offer in
    update public.yard_offers
       set status = case when status = 'pending' then 'declined'::public.yard_offer_status else 'cancelled' end,
           closed_at = now()
     where listing_id = p_listing.id and status in ('pending', 'accepted')
    returning id, buyer_id
  loop
    perform private.notify(v_offer.buyer_id, 'yard', format('“%s” is no longer available', p_listing.title),
      p_reason, jsonb_build_object('route', '/yard/offers/' || v_offer.id));
  end loop;
end;
$$;
revoke all on function private.yard_close_open_offers(public.yard_listings, text) from public;

create or replace function public.yard_withdraw_listing(p_listing_id uuid)
returns public.yard_listing_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.yard_listings;
  v_bidder uuid;
begin
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found or v_listing.seller_id is distinct from auth.uid() then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if v_listing.status in ('completed', 'ended', 'withdrawn', 'removed') then
    raise exception 'This listing is already closed' using errcode = '23514';
  end if;
  update public.yard_listings set status = 'withdrawn', closed_at = now() where id = v_listing.id;
  perform private.yard_close_open_offers(v_listing, 'The seller took the listing down.');
  if v_listing.exchange_type = 'auction' and v_listing.status = 'active' then
    for v_bidder in select distinct b.bidder_id from public.yard_bids b where b.listing_id = v_listing.id loop
      perform private.notify(v_bidder, 'yard', format('Auction cancelled: %s', v_listing.title),
        'The seller ended the auction early. Nothing is owed.', jsonb_build_object('route', '/yard/' || v_listing.id));
    end loop;
  end if;
  perform private.write_audit(v_listing.university_id, 'yard.listing_withdrawn', 'yard_listings',
    v_listing.id::text, jsonb_build_object('previous_status', v_listing.status, 'bids', v_listing.bid_count));
  return 'withdrawn';
end;
$$;
revoke all on function public.yard_withdraw_listing(uuid) from public, anon;
grant execute on function public.yard_withdraw_listing(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Offers: buy request (sell), trade offer (trade / service exchange), claim (free)
-- -----------------------------------------------------------------------------
create or replace function public.yard_make_offer(p_listing_id uuid, p_offer_text text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits record;
  v_listing public.yard_listings;
  v_kind public.yard_offer_kind;
  v_text text := nullif(btrim(coalesce(p_offer_text, '')), '');
  v_id uuid;
  v_buyer_name text;
begin
  select * into v_limits from private.yard_limits();
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  perform private.assert_yard_participation(v_listing);
  v_kind := case v_listing.exchange_type
              when 'sell' then 'request'::public.yard_offer_kind
              when 'free' then 'claim'
              when 'auction' then null
              else 'trade' end;
  if v_kind is null then
    raise exception 'Place a bid on an auction' using errcode = '22023';
  end if;
  if v_kind = 'trade' then
    if v_text is null or char_length(v_text) not between 3 and 280 then
      raise exception 'Say what you''re offering in exchange (3–280 characters)' using errcode = '22023';
    end if;
    if private.yard_screen(v_text) ->> 'risk' = 'high' then
      raise exception 'That offer includes something The Yard doesn''t allow' using errcode = '22023';
    end if;
  elsif v_text is not null then
    -- No direct messaging (§17): only trade offers carry text.
    raise exception 'Only trade offers include a description' using errcode = '22023';
  end if;
  if exists (select 1 from public.yard_offers o
             where o.listing_id = v_listing.id and o.buyer_id = auth.uid() and o.status in ('pending', 'accepted')) then
    raise exception 'You already have an open offer on this listing' using errcode = '23505';
  end if;
  if (select count(*) from public.yard_offers o
      where o.buyer_id = auth.uid() and o.created_at > now() - interval '1 day') >= v_limits.offers_per_day then
    raise exception 'You can send up to % offers a day', v_limits.offers_per_day using errcode = '54000';
  end if;

  insert into public.yard_offers (listing_id, university_id, buyer_id, kind, offer_text, amount_cents)
  values (v_listing.id, v_listing.university_id, auth.uid(), v_kind, v_text,
          case when v_kind = 'request' then v_listing.price_cents when v_kind = 'claim' then 0 end)
  returning id into v_id;

  select coalesce(nullif(p.display_name, ''), 'A member') into v_buyer_name from public.profiles p where p.id = auth.uid();
  perform private.notify(v_listing.seller_id, 'yard',
    case v_kind when 'request' then format('%s wants “%s”', v_buyer_name, v_listing.title)
                when 'claim' then format('%s asked for “%s”', v_buyer_name, v_listing.title)
                else format('Trade offer for “%s”', v_listing.title) end,
    case when v_kind = 'trade' then format('%s offers: %s', v_buyer_name, v_text)
         else 'Accept it and pick a safe meetup spot and time.' end,
    jsonb_build_object('route', '/yard/' || v_listing.id));
  return v_id;
end;
$$;
revoke all on function public.yard_make_offer(uuid, text) from public, anon;
grant execute on function public.yard_make_offer(uuid, text) to authenticated;

-- Seller accepts (with a safe meetup spot and time) or declines.
create or replace function public.yard_respond_offer(
  p_offer_id uuid, p_accept boolean, p_meetup_spot_id uuid default null, p_meetup_at timestamptz default null)
returns public.yard_offer_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.yard_offers;
  v_listing public.yard_listings;
  v_spot public.yard_meetup_spots;
  v_has_spots boolean;
begin
  select * into v_offer from public.yard_offers where id = p_offer_id for update;
  if not found then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  select * into v_listing from public.yard_listings where id = v_offer.listing_id for update;
  if v_listing.seller_id is distinct from auth.uid() then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  if v_offer.status <> 'pending' then
    raise exception 'This offer was already answered' using errcode = '23514';
  end if;

  if not coalesce(p_accept, false) then
    update public.yard_offers set status = 'declined', responded_at = now(), closed_at = now() where id = v_offer.id;
    if v_offer.kind = 'auction_win' then
      update public.yard_listings set status = 'ended', closed_at = now() where id = v_listing.id;
    end if;
    perform private.notify(v_offer.buyer_id, 'yard', format('Offer declined: %s', v_listing.title),
      'The seller passed on this one. Keep looking around The Yard.', jsonb_build_object('route', '/yard/offers/' || v_offer.id));
    perform private.write_audit(v_listing.university_id, 'yard.offer_declined', 'yard_offers', v_offer.id::text,
      jsonb_build_object('listing_id', v_listing.id));
    return 'declined';
  end if;

  if private.yard_is_restricted(auth.uid(), v_listing.university_id) then
    raise exception 'Your Yard access is paused' using errcode = '42501';
  end if;
  if not (v_listing.status = 'active' or (v_offer.kind = 'auction_win' and v_listing.status = 'reserved')) then
    raise exception 'This listing isn''t available any more' using errcode = '23514';
  end if;
  if v_listing.under_review_at is not null then
    raise exception 'This listing is under review' using errcode = '23514';
  end if;
  select exists (select 1 from public.yard_meetup_spots s where s.university_id = v_listing.university_id and s.is_active)
    into v_has_spots;
  if p_meetup_spot_id is not null then
    select * into v_spot from public.yard_meetup_spots s
    where s.id = p_meetup_spot_id and s.university_id = v_listing.university_id and s.is_active;
    if not found then
      raise exception 'Choose one of your campus''s safe meetup spots' using errcode = '23514';
    end if;
  elsif v_has_spots then
    raise exception 'Choose a safe meetup spot' using errcode = '22023';
  end if;
  if p_meetup_at is null or p_meetup_at < now() + interval '10 minutes' or p_meetup_at > now() + interval '14 days' then
    raise exception 'Pick a meetup time between 10 minutes and 14 days from now' using errcode = '22023';
  end if;

  update public.yard_offers
     set status = 'accepted', responded_at = now(), meetup_spot_id = p_meetup_spot_id, meetup_at = p_meetup_at
   where id = v_offer.id;
  update public.yard_listings set status = 'reserved' where id = v_listing.id;
  perform private.notify(v_offer.buyer_id, 'yard', format('Accepted: %s', v_listing.title),
    format('Meet at %s, %s. Pay or swap in person only.',
           coalesce(v_spot.name, 'a public place on campus'),
           to_char(p_meetup_at at time zone (select u.timezone from public.universities u where u.id = v_listing.university_id),
                   'Dy Mon FMDD, FMHH12:MI AM')),
    jsonb_build_object('route', '/yard/offers/' || v_offer.id));
  perform private.write_audit(v_listing.university_id, 'yard.offer_accepted', 'yard_offers', v_offer.id::text,
    jsonb_build_object('listing_id', v_listing.id, 'meetup_spot_id', p_meetup_spot_id));
  return 'accepted';
end;
$$;
revoke all on function public.yard_respond_offer(uuid, boolean, uuid, timestamptz) from public, anon;
grant execute on function public.yard_respond_offer(uuid, boolean, uuid, timestamptz) to authenticated;

-- Buyer withdraws / either side cancels an accepted meetup.
create or replace function public.yard_cancel_offer(p_offer_id uuid)
returns public.yard_offer_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.yard_offers;
  v_listing public.yard_listings;
  v_is_seller boolean;
  v_new public.yard_offer_status;
begin
  select * into v_offer from public.yard_offers where id = p_offer_id for update;
  if not found then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  select * into v_listing from public.yard_listings where id = v_offer.listing_id for update;
  v_is_seller := v_listing.seller_id = auth.uid();
  if not v_is_seller and v_offer.buyer_id is distinct from auth.uid() then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  if v_offer.status = 'pending' and not v_is_seller then
    v_new := 'withdrawn';
  elsif v_offer.status = 'accepted' then
    v_new := 'cancelled';
  else
    raise exception 'This offer can''t be cancelled' using errcode = '23514';
  end if;
  update public.yard_offers set status = v_new, closed_at = now() where id = v_offer.id;
  if v_new = 'cancelled' and v_listing.status = 'reserved' then
    update public.yard_listings
       set status = case when v_offer.kind = 'auction_win' then 'ended'::public.yard_listing_status else 'active' end,
           closed_at = case when v_offer.kind = 'auction_win' then now() else null end
     where id = v_listing.id;
  end if;
  perform private.notify(case when v_is_seller then v_offer.buyer_id else v_listing.seller_id end, 'yard',
    case when v_new = 'withdrawn' then format('Offer withdrawn: %s', v_listing.title)
         else format('Meetup cancelled: %s', v_listing.title) end,
    case when v_is_seller then 'The seller cancelled the meetup.' else 'The other member cancelled.' end,
    jsonb_build_object('route', case when v_is_seller then '/yard/offers/' || v_offer.id else '/yard/' || v_listing.id end));
  perform private.write_audit(v_listing.university_id, 'yard.offer_' || v_new::text, 'yard_offers', v_offer.id::text,
    jsonb_build_object('listing_id', v_listing.id, 'by_seller', v_is_seller));
  return v_new;
end;
$$;
revoke all on function public.yard_cancel_offer(uuid) from public, anon;
grant execute on function public.yard_cancel_offer(uuid) to authenticated;

-- Seller confirms the exchange happened. Other open offers are declined.
create or replace function public.yard_complete_offer(p_offer_id uuid)
returns public.yard_offer_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.yard_offers;
  v_listing public.yard_listings;
begin
  select * into v_offer from public.yard_offers where id = p_offer_id for update;
  if not found then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  select * into v_listing from public.yard_listings where id = v_offer.listing_id for update;
  if v_listing.seller_id is distinct from auth.uid() then
    raise exception 'Only the seller can mark the exchange done' using errcode = '42501';
  end if;
  if v_offer.status <> 'accepted' then
    raise exception 'Accept the offer first' using errcode = '23514';
  end if;
  update public.yard_offers set status = 'completed', closed_at = now() where id = v_offer.id;
  update public.yard_listings set status = 'completed', closed_at = now() where id = v_listing.id;
  perform private.yard_close_open_offers(v_listing, 'It went to someone else.');
  perform private.notify(v_offer.buyer_id, 'yard', format('Done: %s', v_listing.title),
    'The seller marked the exchange complete. Enjoy!', jsonb_build_object('route', '/yard/offers/' || v_offer.id));
  perform private.write_audit(v_listing.university_id, 'yard.offer_completed', 'yard_offers', v_offer.id::text,
    jsonb_build_object('listing_id', v_listing.id, 'kind', v_offer.kind));
  return 'completed';
end;
$$;
revoke all on function public.yard_complete_offer(uuid) from public, anon;
grant execute on function public.yard_complete_offer(uuid) to authenticated;

-- "I'm at the meetup spot" (§21 safety geofence). Same GPS rules as I'm Here:
-- accuracy ±30 m or better, no simulated location, inside the spot's radius.
-- Open from 30 minutes before to 2 hours after the meetup time. Only the time is kept.
-- Outcomes: arrived | already_arrived | outside | low_accuracy | mock_location | not_open |
--           ended | no_spot | not_found | not_accepted | rate_limited
create or replace function public.yard_arrive(
  p_offer_id uuid, p_latitude double precision, p_longitude double precision,
  p_accuracy_m double precision, p_mocked boolean default false)
returns table (outcome text, distance_m integer, radius_m integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_offer public.yard_offers;
  v_listing public.yard_listings;
  v_spot public.yard_meetup_spots;
  v_limits record;
  v_is_seller boolean;
  v_distance integer;
  v_outcome text;
  v_name text;
begin
  select * into v_limits from private.yard_limits();
  select * into v_offer from public.yard_offers o where o.id = p_offer_id for update;
  if not found then
    return query select 'not_found'::text, null::integer, null::integer; return;
  end if;
  select * into v_listing from public.yard_listings l where l.id = v_offer.listing_id;
  v_is_seller := v_listing.seller_id = auth.uid();
  if not v_is_seller and v_offer.buyer_id is distinct from auth.uid() then
    return query select 'not_found'::text, null::integer, null::integer; return;
  end if;
  if (select count(*) from private.yard_arrival_attempts a
      where a.user_id = auth.uid() and a.attempted_at > now() - interval '10 minutes') >= 10 then
    return query select 'rate_limited'::text, null::integer, null::integer; return;
  end if;

  select * into v_spot from public.yard_meetup_spots s where s.id = v_offer.meetup_spot_id;
  if v_offer.status <> 'accepted' then
    v_outcome := 'not_accepted';
  elsif v_spot.id is null then
    v_outcome := 'no_spot';
  elsif (v_is_seller and v_offer.seller_arrived_at is not null)
        or (not v_is_seller and v_offer.buyer_arrived_at is not null) then
    v_outcome := 'already_arrived';
  elsif now() < v_offer.meetup_at - interval '30 minutes' then
    v_outcome := 'not_open';
  elsif now() > v_offer.meetup_at + interval '2 hours' then
    v_outcome := 'ended';
  elsif coalesce(p_mocked, false) then
    v_outcome := 'mock_location';
  elsif p_latitude is null or p_longitude is null or p_accuracy_m is null or p_accuracy_m > v_limits.gps_accuracy_m then
    v_outcome := 'low_accuracy';
  else
    v_distance := round(private.distance_m(v_spot.latitude, v_spot.longitude, p_latitude, p_longitude));
    v_outcome := case when v_distance <= v_spot.radius_m then 'arrived' else 'outside' end;
  end if;

  insert into private.yard_arrival_attempts (user_id, offer_id, outcome) values (auth.uid(), v_offer.id, v_outcome);

  if v_outcome = 'arrived' then
    if v_is_seller then
      update public.yard_offers set seller_arrived_at = now() where id = v_offer.id;
    else
      update public.yard_offers set buyer_arrived_at = now() where id = v_offer.id;
    end if;
    select coalesce(nullif(p.display_name, ''), 'The other member') into v_name from public.profiles p where p.id = auth.uid();
    perform private.notify(case when v_is_seller then v_offer.buyer_id else v_listing.seller_id end, 'yard',
      format('%s is at %s', v_name, v_spot.name),
      format('For “%s”. Meet in the open and only hand over money or items in person.', v_listing.title),
      jsonb_build_object('route', '/yard/offers/' || v_offer.id));
  end if;
  return query select v_outcome, v_distance, v_spot.radius_m;
end;
$$;
revoke all on function public.yard_arrive(uuid, double precision, double precision, double precision, boolean) from public, anon;
grant execute on function public.yard_arrive(uuid, double precision, double precision, double precision, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- Auctions (§35 "Auctions with an opening bid"). Bids are validated here only.
-- -----------------------------------------------------------------------------
create or replace function public.yard_place_bid(p_listing_id uuid, p_amount_cents integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits record;
  v_listing public.yard_listings;
  v_min integer;
  v_prev_leader uuid;
  v_new_end timestamptz;
  v_extended boolean := false;
begin
  select * into v_limits from private.yard_limits();
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  perform private.assert_yard_participation(v_listing);
  if v_listing.exchange_type <> 'auction' then
    raise exception 'This listing isn''t an auction' using errcode = '22023';
  end if;
  if v_listing.auction_ends_at <= now() then
    raise exception 'This auction has ended' using errcode = '23514';
  end if;
  if (select count(*) from public.yard_bids b
      where b.bidder_id = auth.uid() and b.created_at > now() - interval '1 hour') >= v_limits.bids_per_hour then
    raise exception 'You can place up to % bids an hour', v_limits.bids_per_hour using errcode = '54000';
  end if;

  select b.bidder_id into v_prev_leader from public.yard_bids b
  where b.listing_id = v_listing.id order by b.amount_cents desc, b.created_at limit 1;
  if v_prev_leader = auth.uid() then
    raise exception 'You''re already the highest bidder' using errcode = '23514';
  end if;
  v_min := case when v_listing.bid_count = 0 then v_listing.opening_bid_cents
                else v_listing.current_bid_cents + v_listing.bid_increment_cents end;
  if p_amount_cents is null or p_amount_cents < v_min then
    raise exception 'Bid at least $%', to_char(v_min / 100.0, 'FM999999990.00') using errcode = '22023';
  end if;
  if p_amount_cents > v_limits.max_price_cents then
    raise exception 'Bids can be up to $%', v_limits.max_price_cents / 100 using errcode = '22023';
  end if;
  if p_amount_cents % 100 <> 0 then
    raise exception 'Bid in whole dollars' using errcode = '22023';
  end if;

  insert into public.yard_bids (listing_id, university_id, bidder_id, amount_cents)
  values (v_listing.id, v_listing.university_id, auth.uid(), p_amount_cents);

  -- Anti-sniping: a bid in the last N minutes pushes the end to N minutes from now,
  -- never more than the maximum extension past the original end.
  v_new_end := v_listing.auction_ends_at;
  if v_listing.auction_ends_at - now() < make_interval(mins => v_limits.snipe_window_minutes) then
    v_new_end := least(now() + make_interval(mins => v_limits.snipe_window_minutes),
                       coalesce(v_listing.original_ends_at, v_listing.auction_ends_at)
                         + make_interval(mins => v_limits.snipe_max_extension_minutes));
    v_extended := v_new_end > v_listing.auction_ends_at;
    v_new_end := greatest(v_new_end, v_listing.auction_ends_at);
  end if;
  update public.yard_listings
     set current_bid_cents = p_amount_cents, bid_count = bid_count + 1, auction_ends_at = v_new_end
   where id = v_listing.id;

  if v_prev_leader is not null then
    perform private.notify(v_prev_leader, 'yard', format('You''ve been outbid: %s', v_listing.title),
      format('The top bid is now $%s.', to_char(p_amount_cents / 100.0, 'FM999999990.00')),
      jsonb_build_object('route', '/yard/' || v_listing.id));
  end if;
  perform private.notify(v_listing.seller_id, 'yard', format('New bid: %s', v_listing.title),
    format('$%s', to_char(p_amount_cents / 100.0, 'FM999999990.00')), jsonb_build_object('route', '/yard/' || v_listing.id));
  return jsonb_build_object('amount_cents', p_amount_cents, 'auction_ends_at', v_new_end, 'extended', v_extended,
                            'bid_count', v_listing.bid_count + 1);
end;
$$;
revoke all on function public.yard_place_bid(uuid, integer) from public, anon;
grant execute on function public.yard_place_bid(uuid, integer) to authenticated;

-- Bid history for anyone who can see the listing. Bidders are anonymous to each
-- other ("Bidder 2"); the seller sees names so they know who won.
create or replace function public.yard_listing_bids(p_listing_id uuid)
returns table (amount_cents integer, created_at timestamptz, bidder_label text, is_mine boolean, is_leading boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_listing public.yard_listings;
  v_is_seller boolean;
begin
  select * into v_listing from public.yard_listings l where l.id = p_listing_id;
  if not found or not private.yard_listing_visible(v_listing.id, v_listing.university_id, v_listing.seller_id,
                                                   v_listing.seller_kind, v_listing.status, v_listing.under_review_at) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  v_is_seller := v_listing.seller_id = auth.uid() or private.yard_can_moderate(v_listing.university_id);
  return query
  with numbered as (
    select b.bidder_id, dense_rank() over (order by min(b.created_at)) as n
    from public.yard_bids b where b.listing_id = v_listing.id group by b.bidder_id
  ), ranked as (
    select b.*, row_number() over (order by b.amount_cents desc, b.created_at) as r
    from public.yard_bids b where b.listing_id = v_listing.id
  )
  select r.amount_cents, r.created_at,
         case when r.bidder_id = auth.uid() then 'You'
              when v_is_seller then coalesce(nullif(p.display_name, ''), 'Member')
              else 'Bidder ' || n.n end,
         r.bidder_id = auth.uid(), r.r = 1
  from ranked r
  join numbered n on n.bidder_id = r.bidder_id
  left join public.profiles p on p.id = r.bidder_id
  order by r.amount_cents desc, r.created_at
  limit 50;
end;
$$;
revoke all on function public.yard_listing_bids(uuid) from public, anon;
grant execute on function public.yard_listing_bids(uuid) to authenticated;

-- pg_cron (every minute): close ended auctions. The highest bid wins and becomes
-- an 'auction_win' offer that the seller schedules like any accepted offer.
create or replace function private.yard_close_auctions(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.yard_listings;
  v_win record;
  v_offer uuid;
  v_n integer := 0;
begin
  for v_listing in
    select * from public.yard_listings l
    where l.exchange_type = 'auction' and l.status = 'active' and l.auction_ends_at <= p_now
    order by l.auction_ends_at
    for update skip locked
  loop
    select b.bidder_id, b.amount_cents into v_win from public.yard_bids b
    where b.listing_id = v_listing.id order by b.amount_cents desc, b.created_at limit 1;
    if v_win.bidder_id is null then
      update public.yard_listings set status = 'ended', closed_at = p_now where id = v_listing.id;
      perform private.notify(v_listing.seller_id, 'yard', format('Auction ended: %s', v_listing.title),
        'No one bid this time. You can list it again.', jsonb_build_object('route', '/yard/' || v_listing.id));
    else
      update public.yard_listings set status = 'reserved' where id = v_listing.id;
      insert into public.yard_offers (listing_id, university_id, buyer_id, kind, amount_cents)
      values (v_listing.id, v_listing.university_id, v_win.bidder_id, 'auction_win', v_win.amount_cents)
      returning id into v_offer;
      perform private.notify(v_win.bidder_id, 'yard', format('You won: %s', v_listing.title),
        format('Your bid of $%s won. The seller will pick a safe meetup spot and time. Pay in person only.',
               to_char(v_win.amount_cents / 100.0, 'FM999999990.00')),
        jsonb_build_object('route', '/yard/offers/' || v_offer));
      perform private.notify(v_listing.seller_id, 'yard', format('Sold at auction: %s', v_listing.title),
        format('Top bid: $%s. Pick a safe meetup spot and time.', to_char(v_win.amount_cents / 100.0, 'FM999999990.00')),
        jsonb_build_object('route', '/yard/' || v_listing.id));
    end if;
    perform private.write_audit(v_listing.university_id, 'yard.auction_closed', 'yard_listings', v_listing.id::text,
      jsonb_build_object('bids', v_listing.bid_count, 'winning_cents', v_win.amount_cents));
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function private.yard_close_auctions(timestamptz) from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'get-active-yard-auctions';
    perform cron.schedule('get-active-yard-auctions', '* * * * *', 'select private.yard_close_auctions()');
  else
    raise notice 'pg_cron not available here; Yard auctions are not closed automatically';
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Reports (§40). 3 open reports from different members put a listing under
-- review (hidden from everyone except the seller and moderators), the same rule
-- as posts (3000).
-- -----------------------------------------------------------------------------
create table public.yard_reports (
  id              uuid primary key default gen_random_uuid(),
  university_id   uuid not null references public.universities (id) on delete cascade,
  reporter_id     uuid references public.profiles (id) on delete set null,
  listing_id      uuid references public.yard_listings (id) on delete set null,
  seller_id       uuid references public.profiles (id) on delete cascade,
  listing_excerpt text check (char_length(listing_excerpt) <= 300),
  reason          public.yard_report_reason not null,
  details         text not null default '' check (char_length(details) <= 500),
  status          public.report_status not null default 'open',
  resolution_note text check (char_length(resolution_note) <= 500),
  reviewed_by     uuid references public.profiles (id) on delete set null,
  reviewed_at     timestamptz,
  created_at      timestamptz not null default now(),
  constraint yard_reports_review check ((status = 'open') = (reviewed_at is null)),
  constraint yard_reports_target check (listing_id is not null or status <> 'open')
);
create unique index yard_reports_one_open on public.yard_reports (reporter_id, listing_id) where status = 'open';
create index yard_reports_queue_idx on public.yard_reports (university_id, status, created_at);
create index yard_reports_listing_idx on public.yard_reports (listing_id);
create index yard_reports_seller_idx on public.yard_reports (seller_id);
create index yard_reports_reporter_idx on public.yard_reports (reporter_id, created_at desc);
create index yard_reports_reviewer_idx on public.yard_reports (reviewed_by);

alter table public.yard_reports enable row level security;
revoke all on public.yard_reports from anon;
revoke insert, update, delete on public.yard_reports from authenticated;
create policy "Reporters see their Yard reports; moderators see their university's"
  on public.yard_reports for select to authenticated
  using (reporter_id = (select auth.uid()) or (select private.yard_can_moderate(university_id)));

create or replace function public.yard_report_listing(
  p_listing_id uuid, p_reason public.yard_report_reason, p_details text default '')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limits record;
  v_listing public.yard_listings;
  v_details text := btrim(coalesce(p_details, ''));
  v_id uuid;
begin
  select * into v_limits from private.yard_limits();
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found or not private.has_permission('reports.create', v_listing.university_id) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if not private.yard_listing_visible(v_listing.id, v_listing.university_id, v_listing.seller_id,
                                      v_listing.seller_kind, v_listing.status, v_listing.under_review_at) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  if v_listing.seller_id = auth.uid() then
    raise exception 'You can''t report your own listing' using errcode = '22023';
  end if;
  if char_length(v_details) > 500 then
    raise exception 'Keep details under 500 characters' using errcode = '22023';
  end if;
  if p_reason = 'other' and v_details = '' then
    raise exception 'Tell us what''s wrong' using errcode = '22023';
  end if;
  if (select count(*) from public.yard_reports r
      where r.reporter_id = auth.uid() and r.created_at > now() - interval '1 day') >= v_limits.reports_per_day then
    raise exception 'You can send up to % reports a day', v_limits.reports_per_day using errcode = '54000';
  end if;
  if exists (select 1 from public.yard_reports r
             where r.reporter_id = auth.uid() and r.listing_id = v_listing.id and r.status = 'open') then
    raise exception 'You already reported this listing' using errcode = '23505';
  end if;
  insert into public.yard_reports (university_id, reporter_id, listing_id, seller_id, listing_excerpt, reason, details)
  values (v_listing.university_id, auth.uid(), v_listing.id, v_listing.seller_id,
          left(v_listing.title || ' — ' || v_listing.description, 300), p_reason, v_details)
  returning id into v_id;
  if v_listing.under_review_at is null and (
       select count(distinct r.reporter_id) from public.yard_reports r
       where r.listing_id = v_listing.id and r.status = 'open') >= v_limits.report_hide_threshold then
    update public.yard_listings set under_review_at = now() where id = v_listing.id;
    perform private.write_audit(v_listing.university_id, 'yard.listing_under_review', 'yard_listings',
      v_listing.id::text, jsonb_build_object('seller_id', v_listing.seller_id));
  end if;
  return v_id;
end;
$$;
revoke all on function public.yard_report_listing(uuid, public.yard_report_reason, text) from public, anon;
grant execute on function public.yard_report_listing(uuid, public.yard_report_reason, text) to authenticated;

-- A seller deleting a reported listing closes its open reports (as with posts, 3100:
-- reports about a member who no longer exists are removed instead). Anyone with an
-- open offer is told it's gone.
create or replace function private.yard_listing_before_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buyer uuid;
begin
  delete from public.yard_reports r
   where r.listing_id = old.id and r.seller_id is not null
     and not exists (select 1 from public.profiles p where p.id = r.seller_id);
  update public.yard_reports
     set status = 'actioned', resolution_note = coalesce(resolution_note, 'The listing was deleted.'),
         reviewed_at = now()
   where listing_id = old.id and status = 'open';
  for v_buyer in
    select o.buyer_id from public.yard_offers o
    where o.listing_id = old.id and o.status in ('pending', 'accepted')
      and exists (select 1 from public.profiles p where p.id = o.buyer_id)
  loop
    perform private.notify(v_buyer, 'yard', format('“%s” is no longer available', old.title),
      'The listing was deleted.', '{}'::jsonb);
  end loop;
  return old;
end;
$$;
revoke all on function private.yard_listing_before_delete() from public;
create trigger yard_listings_before_delete
  before delete on public.yard_listings
  for each row execute function private.yard_listing_before_delete();

-- A buyer's account deletion removes their offers and bids; put the listing back.
create or replace function private.yard_offer_after_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'accepted' or (old.kind = 'auction_win' and old.status = 'pending') then
    update public.yard_listings
       set status = case when old.kind = 'auction_win' then 'ended'::public.yard_listing_status else 'active' end,
           closed_at = case when old.kind = 'auction_win' then now() else null end
     where id = old.listing_id and status = 'reserved';
    if found then
      perform private.notify(l.seller_id, 'yard', format('Meetup cancelled: %s', l.title),
        'The other member''s account was closed.', jsonb_build_object('route', '/yard/' || l.id))
      from public.yard_listings l where l.id = old.listing_id;
    end if;
  end if;
  return old;
end;
$$;
revoke all on function private.yard_offer_after_delete() from public;
create trigger yard_offers_after_delete
  after delete on public.yard_offers
  for each row execute function private.yard_offer_after_delete();

create or replace function private.yard_bid_after_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.yard_listings l
     set bid_count = (select count(*) from public.yard_bids b where b.listing_id = l.id),
         current_bid_cents = (select max(b.amount_cents) from public.yard_bids b where b.listing_id = l.id)
   where l.id = old.listing_id;
  return old;
end;
$$;
revoke all on function private.yard_bid_after_delete() from public;
create trigger yard_bids_after_delete
  after delete on public.yard_bids
  for each row execute function private.yard_bid_after_delete();

-- -----------------------------------------------------------------------------
-- Moderation queue (§39 human review, §40). Reporter identities aren't shown.
-- -----------------------------------------------------------------------------
create or replace function public.yard_review_queue()
returns table (
  listing_id        uuid,
  title             text,
  description       text,
  status            public.yard_listing_status,
  exchange_type     public.yard_exchange_type,
  kind              public.yard_listing_kind,
  category_name     text,
  photo_paths       text[],
  seller_id         uuid,
  seller_name       text,
  seller_strikes    integer,
  seller_restricted boolean,
  queue_reason      text,          -- 'reported' | 'held' | 'appeal'
  screening         jsonb,
  rejection_reason  text,
  appeal_note       text,
  under_review      boolean,
  report_count      integer,
  report_reasons    public.yard_report_reason[],
  report_details    text[],
  first_flagged_at  timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_university uuid := private.current_university_id();
begin
  if not private.yard_can_moderate(v_university) then
    raise exception 'Only Yard moderators can see the review queue' using errcode = '42501';
  end if;
  return query
  with reports as (
    select r.listing_id, count(*)::integer as n, array_agg(distinct r.reason) as reasons,
           array_remove(array_agg(nullif(r.details, '') order by r.created_at), null) as details,
           min(r.created_at) as first_at
    from public.yard_reports r
    where r.university_id = v_university and r.status = 'open' and r.listing_id is not null
    group by r.listing_id
  )
  select l.id, l.title, l.description, l.status, l.exchange_type, l.kind, c.name, l.photo_paths,
         l.seller_id, coalesce(nullif(p.display_name, ''), 'Member'),
         (select count(*)::integer from public.yard_strikes s
          where s.user_id = l.seller_id and s.created_at > now() - interval '30 days'),
         private.yard_is_restricted(l.seller_id, l.university_id),
         case when l.status = 'pending_review' and l.appealed_at is not null then 'appeal'
              when l.status = 'pending_review' then 'held'
              else 'reported' end,
         l.screening, l.rejection_reason, l.appeal_note, l.under_review_at is not null,
         coalesce(rp.n, 0), coalesce(rp.reasons, '{}'), coalesce(rp.details, '{}'),
         coalesce(least(rp.first_at, l.submitted_at), rp.first_at, l.submitted_at, l.created_at)
  from public.yard_listings l
  join public.yard_categories c on c.id = l.category_id
  left join public.profiles p on p.id = l.seller_id
  left join reports rp on rp.listing_id = l.id
  where l.university_id = v_university
    and (l.status = 'pending_review' or rp.listing_id is not null)
    and l.status not in ('removed')
  order by (l.under_review_at is not null) desc, coalesce(rp.n, 0) desc,
           coalesce(rp.first_at, l.submitted_at, l.created_at);
end;
$$;
revoke all on function public.yard_review_queue() from public, anon;
grant execute on function public.yard_review_queue() to authenticated;

-- approve: publish a held/appealed listing (and dismiss its reports)
-- dismiss: no violation; reports dismissed, a hidden listing comes back
-- remove:  take it down (note required), seller told, strike recorded, open offers closed.
-- Returns the listing's photo paths when they should now be deleted (remove): the app
-- deletes them through the Storage API.
create or replace function public.yard_moderate_listing(p_listing_id uuid, p_action text, p_note text default null)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.yard_listings;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_reporters uuid[];
  v_reporter uuid;
  v_photos text[] := '{}';
begin
  select * into v_listing from public.yard_listings where id = p_listing_id for update;
  if not found or not private.yard_can_moderate(v_listing.university_id) then
    raise exception 'Only Yard moderators can review listings' using errcode = '42501';
  end if;
  if p_action not in ('approve', 'dismiss', 'remove') then
    raise exception 'Unknown action' using errcode = '22023';
  end if;
  if p_action = 'remove' and v_note is null then
    raise exception 'Add a note explaining the decision' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Keep the note under 500 characters' using errcode = '22023';
  end if;
  if v_listing.status = 'removed' then
    raise exception 'This listing was already removed' using errcode = '23514';
  end if;
  if p_action = 'approve' and v_listing.status <> 'pending_review' then
    raise exception 'Only listings waiting for review can be approved' using errcode = '23514';
  end if;

  select array_agg(distinct r.reporter_id) filter (where r.reporter_id is not null) into v_reporters
  from public.yard_reports r where r.listing_id = v_listing.id and r.status = 'open';
  update public.yard_reports
     set status = case when p_action = 'remove' then 'actioned'::public.report_status else 'dismissed' end,
         resolution_note = v_note, reviewed_by = auth.uid(), reviewed_at = now()
   where listing_id = v_listing.id and status = 'open';

  if p_action = 'remove' then
    v_photos := v_listing.photo_paths;
    update public.yard_listings
       set status = 'removed', closed_at = now(), photo_paths = '{}', moderation_note = v_note,
           reviewed_by = auth.uid(), reviewed_at = now(), under_review_at = null
     where id = v_listing.id;
    perform private.yard_close_open_offers(v_listing, 'A moderator removed the listing.');
    perform private.yard_add_strike(v_listing.seller_id, v_listing.university_id, v_listing.id, 'removed');
    perform private.notify(v_listing.seller_id, 'yard', 'Your listing was removed',
      format('A moderator removed “%s”: %s', v_listing.title, v_note), jsonb_build_object('route', '/yard/mine'));
  elsif p_action = 'approve' then
    update public.yard_listings
       set status = 'active', published_at = now(), under_review_at = null, rejection_reason = null,
           original_ends_at = auction_ends_at, moderation_note = v_note,
           reviewed_by = auth.uid(), reviewed_at = now()
     where id = v_listing.id;
    perform private.notify(v_listing.seller_id, 'yard', 'Your listing is live',
      format('“%s” was approved and is now in The Yard.', v_listing.title),
      jsonb_build_object('route', '/yard/' || v_listing.id));
  else
    update public.yard_listings
       set under_review_at = null, reviewed_by = auth.uid(), reviewed_at = now()
     where id = v_listing.id;
  end if;

  perform private.write_audit(v_listing.university_id, 'yard.listing_' || case p_action
      when 'remove' then 'removed' when 'approve' then 'approved' else 'reports_dismissed' end,
    'yard_listings', v_listing.id::text,
    jsonb_build_object('seller_id', v_listing.seller_id, 'note', v_note, 'previous_status', v_listing.status));

  foreach v_reporter in array coalesce(v_reporters, '{}') loop
    perform private.notify(v_reporter, 'account', 'Thanks for your report',
      case when p_action = 'remove' then 'A moderator reviewed the listing and took action.'
           else 'A moderator reviewed it and didn’t find a rule violation.' end, '{}');
  end loop;
  return v_photos;
end;
$$;
revoke all on function public.yard_moderate_listing(uuid, text, text) from public, anon;
grant execute on function public.yard_moderate_listing(uuid, text, text) to authenticated;

-- Restrict a member from The Yard (§40). p_days null = permanent.
create or replace function public.yard_restrict_member(p_user_id uuid, p_days integer, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_id uuid;
begin
  if not private.yard_can_moderate(v_university) then
    raise exception 'Only Yard moderators can restrict members' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You can''t restrict yourself' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id and p.university_id = v_university) then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  if private.is_university_admin_user(p_user_id, v_university) then
    raise exception 'University Admins can''t be restricted here' using errcode = '42501';
  end if;
  if p_days is not null and p_days not between 1 and 365 then
    raise exception 'Choose 1–365 days, or permanent' using errcode = '22023';
  end if;
  if char_length(v_reason) not between 3 and 500 then
    raise exception 'Add a reason (3–500 characters)' using errcode = '22023';
  end if;
  -- One active restriction at a time: the new one replaces the old.
  update public.yard_restrictions
     set lifted_at = now(), lifted_by = auth.uid(), lift_note = 'Replaced by a new restriction.'
   where user_id = p_user_id and university_id = v_university and lifted_at is null
     and (ends_at is null or ends_at > now());
  insert into public.yard_restrictions (university_id, user_id, reason, ends_at, created_by)
  values (v_university, p_user_id, v_reason,
          case when p_days is null then null else now() + make_interval(days => p_days) end, auth.uid())
  returning id into v_id;
  perform private.write_audit(v_university, 'yard.member_restricted', 'yard_restrictions', v_id::text,
    jsonb_build_object('user_id', p_user_id, 'days', p_days, 'reason', v_reason));
  perform private.notify(p_user_id, 'account',
    case when p_days is null then 'You can no longer use The Yard' else 'Your Yard access is paused' end,
    case when p_days is null then format('A University Admin restricted your Yard access: %s', v_reason)
         else format('A University Admin paused your Yard access for %s days: %s', p_days, v_reason) end,
    jsonb_build_object('route', '/yard/mine'));
  return v_id;
end;
$$;
revoke all on function public.yard_restrict_member(uuid, integer, text) from public, anon;
grant execute on function public.yard_restrict_member(uuid, integer, text) to authenticated;

create or replace function public.yard_lift_restriction(p_restriction_id uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.yard_restrictions;
begin
  select * into v_r from public.yard_restrictions where id = p_restriction_id for update;
  if not found or not private.yard_can_moderate(v_r.university_id) then
    raise exception 'Only Yard moderators can lift restrictions' using errcode = '42501';
  end if;
  if v_r.lifted_at is not null then
    raise exception 'Already lifted' using errcode = '23514';
  end if;
  update public.yard_restrictions
     set lifted_at = now(), lifted_by = auth.uid(), lift_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = v_r.id;
  perform private.write_audit(v_r.university_id, 'yard.restriction_lifted', 'yard_restrictions', v_r.id::text,
    jsonb_build_object('user_id', v_r.user_id));
  perform private.notify(v_r.user_id, 'account', 'Your Yard access is back',
    'You can list, offer and bid in The Yard again.', jsonb_build_object('route', '/yard/mine'));
end;
$$;
revoke all on function public.yard_lift_restriction(uuid, text) from public, anon;
grant execute on function public.yard_lift_restriction(uuid, text) to authenticated;

create or replace function public.yard_active_restrictions()
returns table (id uuid, user_id uuid, member_name text, reason text, ends_at timestamptz,
               automatic boolean, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_university uuid := private.current_university_id();
begin
  if not private.yard_can_moderate(v_university) then
    raise exception 'Only Yard moderators can see restrictions' using errcode = '42501';
  end if;
  return query
  select r.id, r.user_id, coalesce(nullif(p.display_name, ''), 'Member'), r.reason, r.ends_at, r.automatic, r.created_at
  from public.yard_restrictions r
  left join public.profiles p on p.id = r.user_id
  where r.university_id = v_university and r.lifted_at is null and (r.ends_at is null or r.ends_at > now())
  order by r.created_at desc;
end;
$$;
revoke all on function public.yard_active_restrictions() from public, anon;
grant execute on function public.yard_active_restrictions() to authenticated;

-- -----------------------------------------------------------------------------
-- Reading (§33 search, filter, sort). Ranking is neutral: newest, ending soon or
-- price. There is no paid or promoted placement (§54 is future work).
-- -----------------------------------------------------------------------------
create or replace function public.yard_browse(
  p_query         text default null,
  p_exchange_type public.yard_exchange_type default null,
  p_kind          public.yard_listing_kind default null,
  p_category_id   uuid default null,
  p_sort          text default 'newest',
  p_limit         integer default 30,
  p_offset        integer default 0
)
returns table (
  id uuid, title text, kind public.yard_listing_kind, exchange_type public.yard_exchange_type,
  category_id uuid, category_name text, condition public.yard_item_condition,
  price_cents integer, trade_preference text, opening_bid_cents integer, current_bid_cents integer,
  bid_count integer, auction_ends_at timestamptz, photo_path text, meetup_spot_name text,
  seller_id uuid, seller_name text, seller_account_type public.account_type, published_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_university uuid := private.current_university_id();
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
begin
  if not private.has_permission('yard.view', v_university) then
    raise exception 'Your account can''t browse The Yard' using errcode = '42501';
  end if;
  if p_sort not in ('newest', 'ending_soon', 'price_low', 'price_high') then
    raise exception 'Unknown sort' using errcode = '22023';
  end if;
  return query
  select l.id, l.title, l.kind, l.exchange_type, l.category_id, c.name, l.condition,
         l.price_cents, l.trade_preference, l.opening_bid_cents, l.current_bid_cents, l.bid_count,
         l.auction_ends_at, l.photo_paths[1], s.name, l.seller_id,
         coalesce(nullif(p.display_name, ''), 'Member'), p.account_type, l.published_at
  from public.yard_listings l
  join public.yard_categories c on c.id = l.category_id
  left join public.yard_meetup_spots s on s.id = l.meetup_spot_id
  left join public.profiles p on p.id = l.seller_id
  where l.university_id = v_university
    and l.status = 'active'
    and (l.exchange_type <> 'auction' or l.auction_ends_at > now())
    and private.yard_listing_visible(l.id, l.university_id, l.seller_id, l.seller_kind, l.status, l.under_review_at)
    and (p_exchange_type is null or l.exchange_type = p_exchange_type)
    and (p_kind is null or l.kind = p_kind)
    and (p_category_id is null or l.category_id = p_category_id)
    and (v_q is null
         or l.title ilike private.like_pattern(v_q)
         or l.description ilike private.like_pattern(v_q)
         or c.name ilike private.like_pattern(v_q)
         or to_tsvector('english', l.title || ' ' || l.description) @@ websearch_to_tsquery('english', v_q))
  order by
    case when p_sort = 'ending_soon' then coalesce(l.auction_ends_at, 'infinity'::timestamptz) end asc,
    case when p_sort = 'price_low' then coalesce(l.price_cents, l.current_bid_cents, l.opening_bid_cents, 0) end asc,
    case when p_sort = 'price_high' then coalesce(l.price_cents, l.current_bid_cents, l.opening_bid_cents, 0) end desc,
    l.published_at desc
  limit least(greatest(coalesce(p_limit, 30), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.yard_browse(text, public.yard_exchange_type, public.yard_listing_kind, uuid, text, integer, integer) from public, anon;
grant execute on function public.yard_browse(text, public.yard_exchange_type, public.yard_listing_kind, uuid, text, integer, integer) to authenticated;

-- One listing with what the viewer needs to act on it.
create or replace function public.yard_listing(p_listing_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_l public.yard_listings;
  v_is_seller boolean;
  v_mod boolean;
  v_my_offer public.yard_offers;
  v_leader uuid;
begin
  select * into v_l from public.yard_listings where id = p_listing_id;
  if not found or not private.yard_listing_visible(v_l.id, v_l.university_id, v_l.seller_id, v_l.seller_kind,
                                                   v_l.status, v_l.under_review_at) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  v_is_seller := v_l.seller_id = auth.uid();
  v_mod := private.yard_can_moderate(v_l.university_id);
  select * into v_my_offer from public.yard_offers o
  where o.listing_id = v_l.id and o.buyer_id = auth.uid() order by o.created_at desc limit 1;
  select b.bidder_id into v_leader from public.yard_bids b
  where b.listing_id = v_l.id order by b.amount_cents desc, b.created_at limit 1;

  return (
    select jsonb_build_object(
      'id', v_l.id, 'university_id', v_l.university_id, 'kind', v_l.kind, 'exchange_type', v_l.exchange_type,
      'category_id', v_l.category_id, 'category_name', c.name, 'title', v_l.title, 'description', v_l.description,
      'condition', v_l.condition, 'price_cents', v_l.price_cents, 'trade_preference', v_l.trade_preference,
      'service_terms', v_l.service_terms, 'opening_bid_cents', v_l.opening_bid_cents,
      'bid_increment_cents', v_l.bid_increment_cents, 'auction_ends_at', v_l.auction_ends_at,
      'original_ends_at', v_l.original_ends_at, 'current_bid_cents', v_l.current_bid_cents,
      'bid_count', v_l.bid_count, 'photo_paths', to_jsonb(v_l.photo_paths), 'status', v_l.status,
      'published_at', v_l.published_at, 'created_at', v_l.created_at,
      'under_review', v_l.under_review_at is not null,
      'meetup_spot', case when s.id is null then null else jsonb_build_object(
          'id', s.id, 'name', s.name, 'details', s.details, 'latitude', s.latitude, 'longitude', s.longitude,
          'radius_m', s.radius_m) end,
      'seller', jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.display_name, ''), 'Member'),
          'account_type', p.account_type, 'verified', p.verification_status = 'verified',
          'graduation_year', p.graduation_year),
      'viewer', jsonb_build_object(
          'is_seller', v_is_seller, 'can_moderate', v_mod,
          'restricted', private.yard_is_restricted(auth.uid(), v_l.university_id),
          'can_take_part', private.has_permission('yard.list', v_l.university_id),
          'is_leading_bidder', v_leader is not null and v_leader = auth.uid(),
          'my_offer', case when v_my_offer.id is null then null else jsonb_build_object(
              'id', v_my_offer.id, 'kind', v_my_offer.kind, 'status', v_my_offer.status,
              'meetup_at', v_my_offer.meetup_at, 'offer_text', v_my_offer.offer_text) end),
      -- Seller and moderators only
      'screening', case when v_is_seller or v_mod then v_l.screening end,
      'rejection_reason', case when v_is_seller or v_mod then v_l.rejection_reason end,
      'appealed', v_l.appealed_at is not null,
      'moderation_note', case when v_is_seller or v_mod then v_l.moderation_note end,
      'pending_offers', case when v_is_seller then
          (select count(*) from public.yard_offers o where o.listing_id = v_l.id and o.status = 'pending') end)
    from public.yard_categories c
    left join public.yard_meetup_spots s on s.id = v_l.meetup_spot_id
    left join public.profiles p on p.id = v_l.seller_id
    where c.id = v_l.category_id);
end;
$$;
revoke all on function public.yard_listing(uuid) from public, anon;
grant execute on function public.yard_listing(uuid) to authenticated;

-- Offers on the seller's listing (with buyer names; no contact details).
create or replace function public.yard_listing_offers(p_listing_id uuid)
returns table (id uuid, kind public.yard_offer_kind, status public.yard_offer_status, offer_text text,
               amount_cents integer, buyer_id uuid, buyer_name text, buyer_account_type public.account_type,
               meetup_spot_id uuid, meetup_spot_name text, meetup_at timestamptz,
               seller_arrived_at timestamptz, buyer_arrived_at timestamptz, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not exists (select 1 from public.yard_listings l where l.id = p_listing_id
                 and (l.seller_id = auth.uid() or private.yard_can_moderate(l.university_id))) then
    raise exception 'Listing not found' using errcode = 'P0002';
  end if;
  return query
  select o.id, o.kind, o.status, o.offer_text, o.amount_cents, o.buyer_id,
         coalesce(nullif(p.display_name, ''), 'Member'), p.account_type, o.meetup_spot_id, s.name, o.meetup_at,
         o.seller_arrived_at, o.buyer_arrived_at, o.created_at
  from public.yard_offers o
  left join public.profiles p on p.id = o.buyer_id
  left join public.yard_meetup_spots s on s.id = o.meetup_spot_id
  where o.listing_id = p_listing_id
  order by (o.status = 'accepted') desc, (o.status = 'pending') desc, o.created_at;
end;
$$;
revoke all on function public.yard_listing_offers(uuid) from public, anon;
grant execute on function public.yard_listing_offers(uuid) to authenticated;

-- One offer / meetup for either side.
create or replace function public.yard_offer(p_offer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_o public.yard_offers;
  v_l public.yard_listings;
  v_is_seller boolean;
begin
  select * into v_o from public.yard_offers where id = p_offer_id;
  if not found then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  select * into v_l from public.yard_listings where id = v_o.listing_id;
  v_is_seller := v_l.seller_id = auth.uid();
  if not v_is_seller and v_o.buyer_id is distinct from auth.uid() then
    raise exception 'Offer not found' using errcode = 'P0002';
  end if;
  return (
    select jsonb_build_object(
      'id', v_o.id, 'kind', v_o.kind, 'status', v_o.status, 'offer_text', v_o.offer_text,
      'amount_cents', v_o.amount_cents, 'meetup_at', v_o.meetup_at, 'created_at', v_o.created_at,
      'seller_arrived_at', v_o.seller_arrived_at, 'buyer_arrived_at', v_o.buyer_arrived_at,
      'is_seller', v_is_seller,
      'listing', jsonb_build_object('id', v_l.id, 'title', v_l.title, 'status', v_l.status,
          'exchange_type', v_l.exchange_type, 'kind', v_l.kind, 'price_cents', v_l.price_cents,
          'photo_path', v_l.photo_paths[1],
          'removed', v_l.status = 'removed'),
      'other', jsonb_build_object('name', coalesce(nullif(op.display_name, ''), 'Member'),
          'account_type', op.account_type),
      'meetup_spot', case when s.id is null then null else jsonb_build_object(
          'id', s.id, 'name', s.name, 'details', s.details, 'latitude', s.latitude, 'longitude', s.longitude,
          'radius_m', s.radius_m) end)
    from (select 1) one
    left join public.profiles op on op.id = case when v_is_seller then v_o.buyer_id else v_l.seller_id end
    left join public.yard_meetup_spots s on s.id = v_o.meetup_spot_id);
end;
$$;
revoke all on function public.yard_offer(uuid) from public, anon;
grant execute on function public.yard_offer(uuid) to authenticated;

-- My offers, claims, wins and bids (My Yard → Offers & bids).
create or replace function public.yard_my_activity()
returns table (kind text, offer_id uuid, offer_kind public.yard_offer_kind, offer_status public.yard_offer_status,
               listing_id uuid, listing_title text, listing_status public.yard_listing_status,
               exchange_type public.yard_exchange_type, photo_path text, amount_cents integer,
               is_leading boolean, auction_ends_at timestamptz, meetup_at timestamptz, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  select 'offer'::text, o.id, o.kind, o.status, l.id, l.title, l.status, l.exchange_type,
         case when l.status = 'removed' then null else l.photo_paths[1] end,
         o.amount_cents, null::boolean, l.auction_ends_at, o.meetup_at, o.updated_at
  from public.yard_offers o join public.yard_listings l on l.id = o.listing_id
  where o.buyer_id = auth.uid()
  union all
  select 'bid'::text, null::uuid, null::public.yard_offer_kind, null::public.yard_offer_status, l.id, l.title, l.status,
         l.exchange_type, l.photo_paths[1], max(b.amount_cents),
         max(b.amount_cents) = l.current_bid_cents, l.auction_ends_at, null::timestamptz, max(b.created_at)
  from public.yard_bids b join public.yard_listings l on l.id = b.listing_id
  where b.bidder_id = auth.uid() and l.status = 'active'
  group by l.id
  order by 14 desc
  limit 100;
end;
$$;
revoke all on function public.yard_my_activity() from public, anon;
grant execute on function public.yard_my_activity() to authenticated;

-- -----------------------------------------------------------------------------
-- Campus search (§33 "The Yard listings"): same function as 3000 plus listings.
-- -----------------------------------------------------------------------------
create or replace function public.search_campus(
  p_query text,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  kind        text,
  id          uuid,
  title       text,
  subtitle    text,
  avatar_path text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query       text := btrim(coalesce(p_query, ''));
  v_pattern     text;
  v_university  uuid := private.current_university_id();
  v_member_evts boolean;
begin
  if auth.uid() is null or v_university is null
     or not private.has_permission('posts.view', v_university) then
    raise exception 'Search is available to verified members' using errcode = '42501';
  end if;
  if char_length(v_query) < 2 then
    return;
  end if;
  v_pattern := private.like_pattern(v_query);
  v_member_evts := private.viewer_sees_member_events();

  return query
  select r.kind, r.id, r.title, r.subtitle, r.avatar_path
  from (
    select 'event'::text as kind, e.id, e.title,
           private.format_event_time(e.starts_at, e.university_id) || ' · ' || e.location_name as subtitle,
           e.image_path as avatar_path, 0 as grp, e.starts_at as sort_time, e.title as sort_name
    from public.events e
    where e.university_id = v_university
      and e.status = 'published'
      and e.ends_at > now()
      and private.has_permission('events.view', v_university)
      and (e.host_kind = 'university' or v_member_evts or e.created_by = auth.uid())
      and (e.title ilike v_pattern or e.location_name ilike v_pattern or e.host_name ilike v_pattern)
    union all
    select 'organization'::text, o.id, o.name,
           case o.category
             when 'student_organization' then 'Student organization'
             when 'greek_life' then 'Greek life'
             when 'sports_recreation' then 'Sports & recreation'
             when 'arts_culture' then 'Arts & culture'
             when 'academic_professional' then 'Academic & professional'
             when 'service_community' then 'Service & community'
             when 'faith_spiritual' then 'Faith & spiritual'
             when 'entertainment_promoter' then 'Entertainment & promoters'
             when 'business_vendor' then 'Business & vendors'
             when 'campus_office' then 'Campus office'
             else 'Organization' end,
           o.logo_path, 1, null::timestamptz, o.name
    from public.organizations o
    where o.university_id = v_university
      and o.status = 'active'
      and private.has_permission('events.view', v_university)
      and (o.kind = 'university' or v_member_evts)
      and (o.name ilike v_pattern or o.description ilike v_pattern)
    union all
    select 'active_member'::text, p.id, p.display_name,
           coalesce(org.organization_name, 'Active Member'),
           p.avatar_path, 2, null::timestamptz, p.display_name
    from public.profiles p
    left join lateral (
      select a.organization_name
      from public.active_member_applications a
      where a.applicant_id = p.id and a.status = 'approved'
      order by a.reviewed_at desc nulls last
      limit 1
    ) org on true
    where p.account_type = 'active_member'
      and p.verification_status = 'verified'
      and p.university_id = v_university
      and not private.is_blocked_between(auth.uid(), p.id)
      and (p.display_name ilike v_pattern
           or p.username::text ilike v_pattern
           or org.organization_name ilike v_pattern)
    union all
    select 'post'::text, po.id,
           left(regexp_replace(po.body, '\s+', ' ', 'g'), 90),
           coalesce(o2.name, au.display_name, 'Post'),
           null::text, 3, null::timestamptz,
           lpad((9999999999 - extract(epoch from po.created_at)::bigint)::text, 12, '0')
    from public.posts po
    left join public.organizations o2 on o2.id = po.organization_id
    left join public.profiles au on au.id = po.author_id
    where po.university_id = v_university
      and po.body ilike v_pattern
      and private.can_view_post(po.id)
    union all
    select 'yard_listing'::text, yl.id, yl.title,
           'The Yard · ' || case yl.exchange_type
             when 'sell' then '$' || to_char(yl.price_cents / 100.0, 'FM999999990.00')
             when 'free' then 'Free'
             when 'auction' then 'Auction · $' || to_char(coalesce(yl.current_bid_cents, yl.opening_bid_cents) / 100.0, 'FM999999990.00')
             when 'service_exchange' then 'Service exchange'
             else 'Trade' end,
           null::text, 4, null::timestamptz,
           lpad((9999999999 - extract(epoch from yl.published_at)::bigint)::text, 12, '0')
    from public.yard_listings yl
    where yl.university_id = v_university
      and yl.status = 'active'
      and (yl.exchange_type <> 'auction' or yl.auction_ends_at > now())
      and (yl.title ilike v_pattern or yl.description ilike v_pattern)
      and private.yard_listing_visible(yl.id, yl.university_id, yl.seller_id, yl.seller_kind, yl.status,
                                       yl.under_review_at)
  ) r
  order by r.grp, r.sort_time nulls last, r.sort_name, r.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- -----------------------------------------------------------------------------
-- Housekeeping
-- -----------------------------------------------------------------------------
revoke all on function private.guard_yard_category() from public;
revoke all on function private.guard_yard_meetup_spot() from public;
revoke all on function private.yard_listing_before_delete() from public;
