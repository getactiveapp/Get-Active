-- =============================================================================
-- 4700: Phase 11 — Active Alum membership state (spec §14 "Active Alum is an
-- enhanced paid alumni account", §45 "Subscription/billing information", §52
-- "Premium access must be determined by verified backend subscription state").
--
--   * public.alumni_memberships records every Active Alum membership period and
--     where it came from: 'complimentary' (granted by a University Admin) or a
--     payment provider ('stripe', 'app_store', 'google_play'). Payments are not
--     built yet (no Stripe / store accounts), so today only the complimentary
--     path can create rows. Provider rows will be written by a signed webhook
--     with the service role later; signed-in clients can never write this table.
--   * The account type follows the membership: a verified Alumni account with a
--     current membership becomes Active Alum, and an Active Alum account without
--     one goes back to Alumni. This runs on every membership change and every
--     hour (pg_cron) for memberships that reach their end date.
--   * public.admin_set_active_alum: University Admins (users.manage) start or end
--     a complimentary membership, never for themselves, always with a reason.
--     Paid memberships can't be ended by an admin here (they end with billing).
--   * Every start / end is audited and the member gets an Account notice.
--   * Events and posts an Active Alum already made stay; going back to Alumni
--     only removes the creator tools for new ones.
-- =============================================================================

create table public.alumni_memberships (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  source        text not null check (source in ('complimentary', 'stripe', 'app_store', 'google_play')),
  status        text not null default 'active' check (status in ('active', 'past_due', 'canceled', 'expired')),
  starts_at     timestamptz not null default now(),
  ends_at       timestamptz,
  provider_ref  text check (char_length(provider_ref) <= 200),
  granted_by    uuid references public.profiles (id) on delete set null,
  reason        text check (char_length(reason) <= 300),
  ended_at      timestamptz,
  ended_by      uuid references public.profiles (id) on delete set null,
  end_reason    text check (char_length(end_reason) <= 300),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint alumni_memberships_period check (ends_at is null or ends_at > starts_at),
  constraint alumni_memberships_provider_ref check (
    (source = 'complimentary' and provider_ref is null)
    or (source <> 'complimentary' and provider_ref is not null))
);

comment on table public.alumni_memberships is
  'Active Alum membership periods. complimentary = granted by a University Admin; stripe / app_store '
  '/ google_play = written by a verified payment webhook (service role). Clients never write here.';

create unique index alumni_memberships_provider_ref_key
  on public.alumni_memberships (source, provider_ref) where provider_ref is not null;
create index alumni_memberships_user_idx on public.alumni_memberships (user_id, created_at desc);
create index alumni_memberships_university_idx on public.alumni_memberships (university_id)
  where status = 'active';

create trigger alumni_memberships_set_updated_at
  before update on public.alumni_memberships
  for each row execute function private.set_updated_at();

alter table public.alumni_memberships enable row level security;
revoke all on public.alumni_memberships from anon, authenticated;
grant select on public.alumni_memberships to authenticated;

create policy alumni_memberships_select_own on public.alumni_memberships
  for select to authenticated using (user_id = (select auth.uid()));
create policy alumni_memberships_select_admin on public.alumni_memberships
  for select to authenticated using (private.has_permission('users.manage', university_id));

-- Is a membership current right now? 'past_due' is not current: Active Alum is
-- only on while the membership is paid / granted (safest default).
create or replace function private.has_current_alumni_membership(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.alumni_memberships m
    join public.profiles p on p.id = m.user_id and p.university_id = m.university_id
    where m.user_id = p_user_id
      and m.status = 'active'
      and m.starts_at <= now()
      and (m.ends_at is null or m.ends_at > now())
  );
$$;
revoke all on function private.has_current_alumni_membership(uuid) from public;

-- Move one member between Alumni and Active Alum to match their membership.
create or replace function private.sync_active_alum(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p       public.profiles;
  v_current boolean;
begin
  select * into v_p from public.profiles p where p.id = p_user_id for update;
  if not found then
    return;
  end if;
  v_current := private.has_current_alumni_membership(p_user_id);

  if v_current and v_p.account_type = 'alumni' and v_p.verification_status = 'verified' then
    update public.profiles set account_type = 'active_alum' where id = p_user_id;
    perform private.write_audit(v_p.university_id, 'account.active_alum_started', 'profiles',
      p_user_id::text, jsonb_build_object('user_id', p_user_id));
    perform private.notify(p_user_id, 'account', 'You''re now an Active Alum',
      'You can post, host events, see attendance and analytics for your events, and get event tips.',
      jsonb_build_object('route', '/alumni/active-alum'));
  elsif not v_current and v_p.account_type = 'active_alum' then
    update public.profiles set account_type = 'alumni' where id = p_user_id;
    perform private.write_audit(v_p.university_id, 'account.active_alum_ended', 'profiles',
      p_user_id::text, jsonb_build_object('user_id', p_user_id));
    perform private.notify(p_user_id, 'account', 'Your Active Alum membership ended',
      'Your account is a regular Alumni account again. Your events and posts stay up.',
      jsonb_build_object('route', '/alumni/active-alum'));
  end if;
end;
$$;
revoke all on function private.sync_active_alum(uuid) from public;

create or replace function private.alumni_membership_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    -- Memberships stay at the member's own school.
    if not exists (select 1 from public.profiles p
                   where p.id = new.user_id and p.university_id = new.university_id) then
      raise exception 'The membership must be at the member''s university' using errcode = '23514';
    end if;
    perform private.sync_active_alum(new.user_id);
    return new;
  end if;
  perform private.sync_active_alum(old.user_id);
  return old;
end;
$$;
revoke all on function private.alumni_membership_changed() from public;

create trigger alumni_memberships_sync
  after insert or update or delete on public.alumni_memberships
  for each row execute function private.alumni_membership_changed();

-- Hourly: mark memberships past their end date as expired and move members back
-- to Alumni when nothing current is left. Also catches any Active Alum account
-- with no current membership (premium access follows backend state only).
create or replace function private.expire_alumni_memberships()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid;
  v_count integer := 0;
begin
  update public.alumni_memberships
     set status = 'expired', ended_at = coalesce(ended_at, ends_at)
   where status in ('active', 'past_due') and ends_at is not null and ends_at <= now();
  for v_user in
    select p.id from public.profiles p
    where p.account_type = 'active_alum' and not private.has_current_alumni_membership(p.id)
  loop
    perform private.sync_active_alum(v_user);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function private.expire_alumni_memberships() from public;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('get-active-alumni-memberships', '7 * * * *',
      'select private.expire_alumni_memberships()');
  else
    raise notice 'pg_cron not available here; Active Alum expiry is not scheduled';
  end if;
end;
$$;

-- University Admins start or end a complimentary Active Alum membership.
create or replace function public.admin_set_active_alum(
  p_user_id uuid,
  p_active  boolean,
  p_ends_at timestamptz,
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
begin
  if v_uni is null or not private.has_permission('users.manage', v_uni) then
    raise exception 'Only University Admins can change Active Alum memberships' using errcode = '42501';
  end if;
  v_reason := private.require_reason(p_reason);
  if p_user_id = auth.uid() then
    raise exception 'You can''t change your own Active Alum membership' using errcode = '42501';
  end if;
  select * into v_p from public.profiles p where p.id = p_user_id and p.university_id = v_uni for update;
  if not found then
    raise exception 'Member not found' using errcode = 'P0002';
  end if;
  if v_p.account_type not in ('alumni', 'active_alum') or v_p.verification_status <> 'verified' then
    raise exception 'Only verified Alumni can be Active Alum' using errcode = '23514';
  end if;

  if coalesce(p_active, false) then
    if p_ends_at is not null and (p_ends_at <= now() + interval '1 hour' or p_ends_at > now() + interval '3 years') then
      raise exception 'Choose an end date between tomorrow and 3 years from now' using errcode = '22023';
    end if;
    if private.has_current_alumni_membership(p_user_id) then
      raise exception 'They already have an Active Alum membership' using errcode = '23505';
    end if;
    insert into public.alumni_memberships (user_id, university_id, source, status, ends_at, granted_by, reason)
    values (p_user_id, v_uni, 'complimentary', 'active', p_ends_at, auth.uid(), v_reason);
    perform private.write_audit(v_uni, 'alumni.membership_granted', 'alumni_memberships',
      p_user_id::text, jsonb_build_object('user_id', p_user_id, 'ends_at', p_ends_at, 'reason', v_reason));
  else
    if exists (select 1 from public.alumni_memberships m
               where m.user_id = p_user_id and m.status = 'active' and m.source <> 'complimentary'
                 and (m.ends_at is null or m.ends_at > now())) then
      raise exception 'This is a paid membership. It ends when their subscription ends.' using errcode = '23514';
    end if;
    if not exists (select 1 from public.alumni_memberships m
                   where m.user_id = p_user_id and m.status = 'active' and m.source = 'complimentary') then
      raise exception 'They don''t have a complimentary Active Alum membership' using errcode = 'P0002';
    end if;
    update public.alumni_memberships
       set status = 'canceled', ended_at = now(), ended_by = auth.uid(), end_reason = v_reason
     where user_id = p_user_id and status = 'active' and source = 'complimentary';
    perform private.write_audit(v_uni, 'alumni.membership_ended', 'alumni_memberships',
      p_user_id::text, jsonb_build_object('user_id', p_user_id, 'reason', v_reason));
  end if;
end;
$$;
revoke all on function public.admin_set_active_alum(uuid, boolean, timestamptz, text) from public, anon;
grant execute on function public.admin_set_active_alum(uuid, boolean, timestamptz, text) to authenticated;
