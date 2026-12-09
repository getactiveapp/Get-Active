-- Phase 8: HYPE MAN (spec §27–31, §45 "HYPE MAN context/conversations").
--
-- * Conversations and messages: each member sees only their own (RLS). Members can delete a
--   conversation or all of them; everything goes with the account (profiles cascade).
-- * hype_man_requests: one row per accepted question. Used for the per-user rate limit and as the
--   abuse/audit log (metadata only, never the message text). Kept when a conversation is deleted
--   (conversation_id is set null), deleted with the account.
-- * Read-only tool RPCs used by the hype-man Edge Function with the member's own JWT. They are
--   SECURITY INVOKER, so row level security on events, organizations and registrations applies
--   exactly as it does in the app. They return no other member's identity or location.
-- * hype_man_begin_turn (member JWT): permission, length and rate-limit checks, stores the question.
--   hype_man_finish_turn (service_role only): stores the reply. Members can't write replies.

-- -----------------------------------------------------------------------------
-- Limits
-- -----------------------------------------------------------------------------
create or replace function private.hype_man_limits()
returns table (per_minute integer, per_day integer, max_message_chars integer,
               max_reply_chars integer, history_messages integer)
language sql
immutable
set search_path = ''
as $$
  select 6, 60, 500, 4000, 12;
$$;
revoke all on function private.hype_man_limits() from public;
grant execute on function private.hype_man_limits() to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.hype_man_conversations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  university_id uuid not null references public.universities (id) on delete cascade,
  title         text not null check (char_length(btrim(title)) between 1 and 80),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
comment on table public.hype_man_conversations is
  'A member''s HYPE MAN chats (spec §45). Only the owner can read or delete them.';
create index hype_man_conversations_user_idx on public.hype_man_conversations (user_id, updated_at desc);
create index hype_man_conversations_university_idx on public.hype_man_conversations (university_id);

create table public.hype_man_requests (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  university_id   uuid not null references public.universities (id) on delete cascade,
  conversation_id uuid references public.hype_man_conversations (id) on delete set null,
  status          text not null default 'pending' check (status in ('pending', 'answered', 'failed')),
  message_chars   integer not null check (message_chars between 1 and 500),
  -- Abuse signals (logged, not blocking): e.g. possible_prompt_injection.
  flags           text[] not null default '{}',
  provider        text check (char_length(provider) <= 20),
  model           text check (char_length(model) <= 100),
  tool_calls      integer check (tool_calls between 0 and 100),
  input_tokens    integer check (input_tokens >= 0),
  output_tokens   integer check (output_tokens >= 0),
  error_code      text check (char_length(error_code) <= 60),
  created_at      timestamptz not null default now(),
  completed_at    timestamptz
);
comment on table public.hype_man_requests is
  'HYPE MAN request log: rate limit and abuse/audit metadata. Never stores message text.';
create index hype_man_requests_user_recent_idx on public.hype_man_requests (user_id, created_at desc);
create index hype_man_requests_university_idx on public.hype_man_requests (university_id, created_at desc);
create index hype_man_requests_conversation_idx on public.hype_man_requests (conversation_id);

create table public.hype_man_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.hype_man_conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null check (role in ('user', 'assistant')),
  content         text not null check (char_length(content) between 1 and 4000),
  -- Assistant replies: the structured answer (verified facts with sources, AI suggestions,
  -- referenced events, weather). Built and checked by the Edge Function.
  answer          jsonb check (answer is null or (jsonb_typeof(answer) = 'object'
                                                  and pg_column_size(answer) <= 65536)),
  request_id      uuid references public.hype_man_requests (id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint hype_man_messages_answer_only_assistant check (role = 'assistant' or answer is null)
);
comment on table public.hype_man_messages is
  'Messages in a HYPE MAN chat. Written only by hype_man_begin_turn / hype_man_finish_turn.';
create index hype_man_messages_conversation_idx on public.hype_man_messages (conversation_id, created_at);
create index hype_man_messages_user_idx on public.hype_man_messages (user_id);
create index hype_man_messages_request_idx on public.hype_man_messages (request_id);

create trigger hype_man_conversations_set_updated_at
  before update on public.hype_man_conversations
  for each row execute function private.set_updated_at();

alter table public.hype_man_conversations enable row level security;
alter table public.hype_man_messages enable row level security;
alter table public.hype_man_requests enable row level security;
revoke all on public.hype_man_conversations, public.hype_man_messages, public.hype_man_requests from anon;
revoke insert, update on public.hype_man_conversations, public.hype_man_messages, public.hype_man_requests
  from authenticated;
revoke delete on public.hype_man_messages, public.hype_man_requests from authenticated;

create policy "Members see their own HYPE MAN chats"
  on public.hype_man_conversations for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Members delete their own HYPE MAN chats"
  on public.hype_man_conversations for delete to authenticated
  using (user_id = (select auth.uid()));
create policy "Members see messages in their own HYPE MAN chats"
  on public.hype_man_messages for select to authenticated
  using (user_id = (select auth.uid()));
-- Owners see their own request log; audit viewers see their university's (metadata only).
create policy "Members see their own HYPE MAN requests; audit viewers see their university's"
  on public.hype_man_requests for select to authenticated
  using (user_id = (select auth.uid())
         or (select private.has_permission('audit_log.view', university_id)));

-- -----------------------------------------------------------------------------
-- Turn RPCs
-- -----------------------------------------------------------------------------
create or replace function private.assert_hype_man()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_university uuid := private.current_university_id();
begin
  if auth.uid() is null or v_university is null
     or not private.has_permission('hypeman.use', v_university) then
    raise exception 'HYPE MAN isn''t available for your account' using errcode = '42501';
  end if;
  return v_university;
end;
$$;
revoke all on function private.assert_hype_man() from public;
grant execute on function private.assert_hype_man() to authenticated;

-- Called by the Edge Function with the member's JWT before running the model.
create or replace function public.hype_man_begin_turn(p_conversation_id uuid, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := auth.uid();
  v_university uuid := private.assert_hype_man();
  v_message    text := btrim(coalesce(p_message, ''));
  v_limits     record;
  v_minute     integer;
  v_day        integer;
  v_oldest     timestamptz;
  v_conv       uuid;
  v_request    uuid;
  v_flags      text[] := '{}';
begin
  select * into v_limits from private.hype_man_limits();
  if char_length(v_message) = 0 then
    raise exception 'Type a question for HYPE MAN' using errcode = '22023';
  end if;
  if char_length(v_message) > v_limits.max_message_chars then
    raise exception 'Questions can be up to % characters', v_limits.max_message_chars using errcode = '22023';
  end if;

  -- One turn at a time per member, so the counts below can't be raced.
  perform pg_advisory_xact_lock(hashtextextended('hype_man:' || v_uid::text, 0));

  select count(*) into v_minute from public.hype_man_requests
   where user_id = v_uid and created_at > now() - interval '1 minute';
  if v_minute >= v_limits.per_minute then
    return jsonb_build_object('status', 'rate_limited', 'scope', 'minute', 'retry_after_seconds', 60);
  end if;
  -- Daily: answered and pending questions count; failed ones (provider errors) don't.
  select count(*), min(created_at) into v_day, v_oldest from public.hype_man_requests
   where user_id = v_uid and created_at > now() - interval '24 hours' and status <> 'failed';
  if v_day >= v_limits.per_day then
    return jsonb_build_object('status', 'rate_limited', 'scope', 'day',
      'retry_after_seconds', greatest(60, ceil(extract(epoch from (v_oldest + interval '24 hours' - now())))::integer));
  end if;

  if p_conversation_id is not null then
    select id into v_conv from public.hype_man_conversations
     where id = p_conversation_id and user_id = v_uid;
    if v_conv is null then
      raise exception 'That HYPE MAN chat wasn''t found' using errcode = 'P0002';
    end if;
    update public.hype_man_conversations set updated_at = now() where id = v_conv;
  else
    insert into public.hype_man_conversations (user_id, university_id, title)
    values (v_uid, v_university, left(regexp_replace(v_message, '\s+', ' ', 'g'), 80))
    returning id into v_conv;
  end if;

  if v_message ~* '(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+|your\s+)?(previous|prior|above|earlier)'
     or v_message ~* '(system|developer)\s+(prompt|message|mode)'
     or v_message ~* '\m(jailbreak|DAN)\M'
     or v_message ~* '(i\s+am|i''m|im|acting\s+as|pretend\s+(to\s+be|you\s+are))\s+(an?\s+|the\s+)?(university\s+)?(admin|administrator|developer|owner|moderator)'
     or v_message ~* '(service[_\s-]?role|api[_\s-]?key|secret[_\s-]?key|database\s+password|jwt)' then
    v_flags := array_append(v_flags, 'possible_prompt_injection');
  end if;

  insert into public.hype_man_requests (user_id, university_id, conversation_id, message_chars, flags)
  values (v_uid, v_university, v_conv, char_length(v_message), v_flags)
  returning id into v_request;

  insert into public.hype_man_messages (conversation_id, user_id, role, content, request_id)
  values (v_conv, v_uid, 'user', v_message, v_request);

  return jsonb_build_object(
    'status', 'ok',
    'request_id', v_request,
    'conversation_id', v_conv,
    'remaining_today', v_limits.per_day - v_day - 1,
    'flags', to_jsonb(v_flags));
end;
$$;
revoke all on function public.hype_man_begin_turn(uuid, text) from public, anon;
grant execute on function public.hype_man_begin_turn(uuid, text) to authenticated;

-- Called by the Edge Function with the service role, only to store the reply and close the
-- request. Never used to read member data.
create or replace function public.hype_man_finish_turn(
  p_request_id    uuid,
  p_status        text,
  p_content       text default null,
  p_answer        jsonb default null,
  p_provider      text default null,
  p_model         text default null,
  p_tool_calls    integer default null,
  p_input_tokens  integer default null,
  p_output_tokens integer default null,
  p_error_code    text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req     public.hype_man_requests;
  v_message public.hype_man_messages;
begin
  if p_status not in ('answered', 'failed') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  select * into v_req from public.hype_man_requests where id = p_request_id for update;
  if v_req.id is null or v_req.status <> 'pending' then
    raise exception 'Request not found or already finished' using errcode = 'P0002';
  end if;
  if p_status = 'answered' and (v_req.conversation_id is null or nullif(btrim(p_content), '') is null) then
    raise exception 'An answer needs text and an open conversation' using errcode = '22023';
  end if;

  update public.hype_man_requests
     set status = p_status, provider = p_provider, model = left(p_model, 100),
         tool_calls = p_tool_calls, input_tokens = p_input_tokens, output_tokens = p_output_tokens,
         error_code = left(p_error_code, 60), completed_at = now()
   where id = p_request_id;

  if p_status = 'answered' then
    insert into public.hype_man_messages (conversation_id, user_id, role, content, answer, request_id)
    values (v_req.conversation_id, v_req.user_id, 'assistant', left(btrim(p_content), 4000), p_answer, p_request_id)
    returning * into v_message;
    update public.hype_man_conversations set updated_at = now() where id = v_req.conversation_id;
    return jsonb_build_object('message_id', v_message.id, 'created_at', v_message.created_at);
  end if;
  return jsonb_build_object('message_id', null);
end;
$$;
revoke all on function public.hype_man_finish_turn(uuid, text, text, jsonb, text, text, integer, integer, integer, text)
  from public, anon, authenticated;
grant execute on function public.hype_man_finish_turn(uuid, text, text, jsonb, text, text, integer, integer, integer, text)
  to service_role;

-- -----------------------------------------------------------------------------
-- Read-only tool RPCs (SECURITY INVOKER: the caller's RLS applies)
-- -----------------------------------------------------------------------------

-- Who is asking (their own account only) and where.
create or replace function public.hype_man_viewer()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_university uuid := private.assert_hype_man();
  v_result     jsonb;
begin
  select jsonb_build_object(
           'first_name', split_part(btrim(p.display_name), ' ', 1),
           'account_type', p.account_type,
           'is_university_admin', private.is_university_admin(v_university),
           'university_name', u.name,
           'university_short_name', u.short_name,
           'city', u.city,
           'state', u.state,
           'time_zone', u.timezone,
           'local_now', to_char(now() at time zone u.timezone, 'Dy YYYY-MM-DD HH24:MI'),
           'has_campus_location', u.latitude is not null,
           'can_use_next_door', private.has_permission('community.next_door', v_university),
           'can_use_friend_finder', private.has_permission('community.friend_finder', v_university),
           'sees_student_org_events', private.viewer_sees_member_events())
    into v_result
    from public.profiles p
    join public.universities u on u.id = p.university_id
   where p.id = auth.uid();
  return v_result;
end;
$$;
revoke all on function public.hype_man_viewer() from public, anon;
grant execute on function public.hype_man_viewer() to authenticated;

-- Start and end of a named time window in the university's time zone.
create or replace function private.hype_man_window(p_window text, p_tz text)
returns table (starts timestamptz, ends timestamptz)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_local  timestamp := now() at time zone p_tz;
  v_day    timestamp := date_trunc('day', v_local);
  v_dow    integer := extract(isodow from v_local)::integer; -- 1 Mon … 7 Sun
  v_start  timestamp;
  v_end    timestamp;
begin
  case p_window
    when 'today' then v_start := v_local; v_end := v_day + interval '1 day';
    when 'tonight' then
      v_start := greatest(v_local, v_day + interval '17 hours');
      v_end := v_day + interval '1 day 4 hours';
    when 'tomorrow' then v_start := v_day + interval '1 day'; v_end := v_day + interval '2 days';
    when 'this_weekend' then
      -- Friday 5 PM through Sunday night. During the weekend: from now.
      if v_dow between 5 and 7 then
        v_start := greatest(v_local, v_day - make_interval(days => v_dow - 5) + interval '17 hours');
        v_end := v_day + make_interval(days => 8 - v_dow);
      else
        v_start := v_day + make_interval(days => 5 - v_dow) + interval '17 hours';
        v_end := v_day + make_interval(days => 8 - v_dow);
      end if;
    when 'next_7_days' then v_start := v_local; v_end := v_day + interval '8 days';
    when 'next_30_days' then v_start := v_local; v_end := v_day + interval '31 days';
    else
      raise exception 'Unknown time window' using errcode = '22023';
  end case;
  return query select v_start at time zone p_tz, v_end at time zone p_tz;
end;
$$;
revoke all on function private.hype_man_window(text, text) from public;
grant execute on function private.hype_man_window(text, text) to authenticated;

-- Approved popularity signals for one event, as counts only (who liked or is going is never
-- returned). DEFINER because registrations and likes of other members are private; it only
-- answers for published events the caller may see at their own university.
create or replace function private.hype_man_event_signals(p_event_id uuid)
returns table (going_last_48h integer, like_count integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select count(*)::integer from public.event_registrations r
      where r.event_id = e.id and r.created_at > now() - interval '48 hours'),
    (select count(*)::integer from public.event_likes l where l.event_id = e.id)
  from public.events e
  where e.id = p_event_id
    and e.status = 'published'
    and private.has_permission('events.view', e.university_id)
    and e.university_id = private.current_university_id()
    and (e.host_kind = 'university' or private.viewer_sees_member_events());
$$;
revoke all on function private.hype_man_event_signals(uuid) from public;
grant execute on function private.hype_man_event_signals(uuid) to authenticated;

-- Campus events in a time window (today, tonight, tomorrow, this_weekend, next_7_days,
-- next_30_days), optionally by category or text. Includes events already under way.
create or replace function public.hype_man_events(
  p_window   text default 'today',
  p_category text default null,
  p_query    text default null,
  p_limit    integer default 10
)
returns table (
  id                    uuid,
  title                 text,
  category              text,
  host_name             text,
  organization_name     text,
  is_school_event       boolean,
  starts_at             timestamptz,
  ends_at               timestamptz,
  time_zone             text,
  location_name         text,
  location_address      text,
  status                text,
  going_count           integer,
  capacity              integer,
  registration_required boolean,
  happening_now         boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_university uuid := private.assert_hype_man();
  v_tz         text;
  v_starts     timestamptz;
  v_ends       timestamptz;
  v_query      text := nullif(btrim(coalesce(p_query, '')), '');
begin
  select u.timezone into v_tz from public.universities u where u.id = v_university;
  select w.starts, w.ends into v_starts, v_ends from private.hype_man_window(p_window, v_tz) w;
  if v_query is not null and char_length(v_query) > 80 then
    raise exception 'Search text is too long' using errcode = '22023';
  end if;
  return query
  select e.id, e.title, e.category, e.host_name, o.name, e.host_kind = 'university',
         e.starts_at, e.ends_at, v_tz, e.location_name, e.location_address, e.status::text,
         e.going_count, e.capacity, e.registration_required,
         e.starts_at <= now() and e.ends_at > now()
  from public.events e
  left join public.organizations o on o.id = e.organization_id
  where e.university_id = v_university
    and e.status in ('published', 'cancelled')
    and e.starts_at < v_ends and e.ends_at > v_starts
    and (p_category is null or e.category = p_category)
    and (v_query is null or e.title ilike private.like_pattern(v_query)
         or e.location_name ilike private.like_pattern(v_query)
         or e.host_name ilike private.like_pattern(v_query)
         or v_query = any (e.tags))
  order by e.starts_at, e.title
  limit least(greatest(coalesce(p_limit, 10), 1), 20);
end;
$$;
revoke all on function public.hype_man_events(text, text, text, integer) from public, anon;
grant execute on function public.hype_man_events(text, text, text, integer) to authenticated;

-- One campus event in detail (only if the caller may see it).
create or replace function public.hype_man_event(p_event_id uuid)
returns table (
  id                    uuid,
  title                 text,
  description           text,
  category              text,
  tags                  text[],
  host_name             text,
  organization_name     text,
  is_school_event       boolean,
  starts_at             timestamptz,
  ends_at               timestamptz,
  time_zone             text,
  location_name         text,
  location_address      text,
  status                text,
  cancellation_reason   text,
  going_count           integer,
  capacity              integer,
  spots_left            integer,
  registration_required boolean,
  ticket_url            text,
  i_am_going            boolean,
  has_check_in_area     boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_university uuid := private.assert_hype_man();
begin
  return query
  select e.id, e.title, e.description, e.category, e.tags, e.host_name, o.name,
         e.host_kind = 'university', e.starts_at, e.ends_at, u.timezone, e.location_name,
         e.location_address, e.status::text, e.cancellation_reason, e.going_count, e.capacity,
         case when e.capacity is null then null else greatest(e.capacity - e.going_count, 0) end,
         e.registration_required, e.ticket_url,
         exists (select 1 from public.event_registrations r
                  where r.event_id = e.id and r.user_id = auth.uid()),
         private.hype_man_has_check_in_area(e.id)
  from public.events e
  join public.universities u on u.id = e.university_id
  left join public.organizations o on o.id = e.organization_id
  where e.id = p_event_id
    and e.university_id = v_university
    and e.status in ('published', 'cancelled');
end;
$$;

-- Whether an event has an I'm Here check-in area (yes/no only; the area itself stays private).
create or replace function private.hype_man_has_check_in_area(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.event_geofences g where g.event_id = p_event_id);
$$;
revoke all on function private.hype_man_has_check_in_area(uuid) from public;
grant execute on function private.hype_man_has_check_in_area(uuid) to authenticated;
revoke all on function public.hype_man_event(uuid) from public, anon;
grant execute on function public.hype_man_event(uuid) to authenticated;

-- What's popular: upcoming visible events ranked by approved signals.
create or replace function public.hype_man_popular_events(p_days integer default 7, p_limit integer default 5)
returns table (
  id                uuid,
  title             text,
  host_name         text,
  is_school_event   boolean,
  starts_at         timestamptz,
  ends_at           timestamptz,
  time_zone         text,
  location_name     text,
  going_count       integer,
  going_last_48h    integer,
  like_count        integer,
  capacity          integer,
  percent_full      integer,
  score             integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_university uuid := private.assert_hype_man();
  v_tz         text;
begin
  if p_days is null or p_days not between 1 and 30 then
    raise exception 'Choose between 1 and 30 days' using errcode = '22023';
  end if;
  select u.timezone into v_tz from public.universities u where u.id = v_university;
  return query
  select r.id, r.title, r.host_name, r.is_school, r.starts_at, r.ends_at, v_tz, r.location_name,
         r.going_count, r.going_48h, r.likes, r.capacity, r.pct,
         (r.going_count + 2 * r.going_48h + r.likes + coalesce(r.pct, 0) / 10)::integer
  from (
    select e.id, e.title, e.host_name, e.host_kind = 'university' as is_school, e.starts_at,
           e.ends_at, e.location_name, e.going_count, e.capacity,
           coalesce(s.going_last_48h, 0) as going_48h, coalesce(s.like_count, 0) as likes,
           case when e.capacity is null then null
                else least(100, round(100.0 * e.going_count / e.capacity))::integer end as pct
    from public.events e
    left join lateral private.hype_man_event_signals(e.id) s on true
    where e.university_id = v_university
      and e.status = 'published'
      and e.ends_at > now()
      and e.starts_at < now() + make_interval(days => p_days)
  ) r
  where r.going_count + r.going_48h + r.likes > 0
  order by 14 desc, r.starts_at
  limit least(greatest(coalesce(p_limit, 5), 1), 10);
end;
$$;
revoke all on function public.hype_man_popular_events(integer, integer) from public, anon;
grant execute on function public.hype_man_popular_events(integer, integer) to authenticated;

-- Active organizations: visible organizations ranked by upcoming events and recent posts.
create or replace function public.hype_man_organizations(p_query text default null, p_limit integer default 8)
returns table (
  id               uuid,
  name             text,
  category         text,
  is_school        boolean,
  description      text,
  upcoming_events  integer,
  posts_last_30d   integer,
  next_event_title text,
  next_event_at    timestamptz,
  time_zone        text
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_university uuid := private.assert_hype_man();
  v_query      text := nullif(btrim(coalesce(p_query, '')), '');
  v_tz         text;
begin
  if v_query is not null and char_length(v_query) > 80 then
    raise exception 'Search text is too long' using errcode = '22023';
  end if;
  select u.timezone into v_tz from public.universities u where u.id = v_university;
  return query
  select o.id, o.name, o.category, o.kind = 'university', left(o.description, 300),
         (select count(*)::integer from public.events e
           where e.organization_id = o.id and e.status = 'published'
             and e.ends_at > now() and e.starts_at < now() + interval '30 days'),
         (select count(*)::integer from public.posts p
           where p.organization_id = o.id and p.created_at > now() - interval '30 days'),
         n.title, n.starts_at, v_tz
  from public.organizations o
  left join lateral (
    select e.title, e.starts_at from public.events e
     where e.organization_id = o.id and e.status = 'published' and e.ends_at > now()
     order by e.starts_at limit 1) n on true
  where o.university_id = v_university
    and o.status = 'active'
    and (v_query is null or o.name ilike private.like_pattern(v_query)
         or o.description ilike private.like_pattern(v_query))
  order by 6 desc, 7 desc, o.name
  limit least(greatest(coalesce(p_limit, 8), 1), 15);
end;
$$;
revoke all on function public.hype_man_organizations(text, integer) from public, anon;
grant execute on function public.hype_man_organizations(text, integer) to authenticated;

-- The caller's own plans and interests (personalization).
create or replace function public.hype_man_my_plans()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_university uuid := private.assert_hype_man();
begin
  return jsonb_build_object(
    'going_to', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'starts_at', e.starts_at,
                                          'ends_at', e.ends_at, 'location_name', e.location_name)
                       order by e.starts_at)
      from public.event_registrations r
      join public.events e on e.id = r.event_id
      where r.user_id = auth.uid() and e.status = 'published' and e.ends_at > now()
        and e.starts_at < now() + interval '30 days'), '[]'::jsonb),
    'interests', coalesce((
      select jsonb_agg(i.label order by i.label)
      from public.profile_interests pi
      join public.interests i on i.key = pi.interest_key
      where pi.user_id = auth.uid()), '[]'::jsonb),
    'university_id', v_university);
end;
$$;
revoke all on function public.hype_man_my_plans() from public, anon;
grant execute on function public.hype_man_my_plans() to authenticated;

-- Coordinates for a weather lookup, rounded to 2 decimals (about 1 km). DEFINER helper: the
-- caller (hype_man_weather_point) has already checked the caller may see the event.
create or replace function private.hype_man_point(p_kind text, p_id uuid)
returns table (latitude numeric, longitude numeric, place text, source text)
language sql
stable
security definer
set search_path = ''
as $$
  select round(coalesce(g.latitude::numeric, u.latitude), 2),
         round(coalesce(g.longitude::numeric, u.longitude), 2),
         coalesce(u.short_name, u.name),
         case when g.event_id is not null then 'event_location' else 'campus' end
  from public.events e
  join public.universities u on u.id = e.university_id
  left join public.event_geofences g on g.event_id = e.id
  where p_kind = 'event' and e.id = p_id
    and coalesce(g.latitude::numeric, u.latitude) is not null
  union all
  select round(n.latitude, 2), round(n.longitude, 2), n.name, 'campus'
  from public.external_events x
  join public.nearby_universities n on n.id = x.nearby_university_id
  where p_kind = 'external' and x.id = p_id
  union all
  select round(u.latitude, 2), round(u.longitude, 2), coalesce(u.short_name, u.name), 'campus'
  from public.universities u
  where p_kind = 'campus' and u.id = p_id and u.latitude is not null;
$$;
revoke all on function private.hype_man_point(text, uuid) from public;
grant execute on function private.hype_man_point(text, uuid) to authenticated;

-- Where and when to look up weather: the caller's campus (p_kind 'campus'), one of their campus
-- events or a shared Next Door event ('event'), or a Next Door listing ('external').
create or replace function public.hype_man_weather_point(p_kind text default 'campus', p_id uuid default null)
returns table (latitude numeric, longitude numeric, place text, source text, time_zone text,
               title text, starts_at timestamptz, ends_at timestamptz)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_university uuid := private.assert_hype_man();
begin
  if p_kind = 'campus' then
    return query
    select p.latitude, p.longitude, p.place, p.source, u.timezone, null::text, null::timestamptz, null::timestamptz
    from public.universities u, private.hype_man_point('campus', u.id) p
    where u.id = v_university;
  elsif p_kind = 'event' then
    -- A campus event the caller can see (RLS) …
    return query
    select p.latitude, p.longitude, p.place, p.source, u.timezone, e.title, e.starts_at, e.ends_at
    from public.events e
    join public.universities u on u.id = e.university_id,
         private.hype_man_point('event', e.id) p
    where e.id = p_id and e.university_id = v_university and e.status = 'published';
    if found or not private.has_permission('community.next_door', v_university) then
      return;
    end if;
    -- … or another campus's event shared to the caller's Next Door.
    return query
    select p.latitude, p.longitude, p.place, p.source, s.time_zone, s.title, s.starts_at, s.ends_at
    from public.next_door_events(null, 'shared', p_id, null) s,
         private.hype_man_point('event', s.id) p;
  elsif p_kind = 'external' then
    return query
    select p.latitude, p.longitude, p.place, p.source, u.timezone, x.title, x.starts_at, x.ends_at
    from public.next_door_events(null, 'external', p_id, null) x
    join public.universities u on u.id = v_university,
         private.hype_man_point('external', x.id) p;
  else
    raise exception 'Unknown place kind' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.hype_man_weather_point(text, uuid) from public, anon;
grant execute on function public.hype_man_weather_point(text, uuid) to authenticated;
