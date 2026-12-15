-- 1800: featured events (admin-only, audited) and the search_events interest filter.
-- One transaction, rolled back. Any failed assertion aborts with an error.
begin;

create schema test_helpers;
create function test_helpers.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end $$;
create function test_helpers.act_as_anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create function test_helpers.reset_actor() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create function test_helpers.expect_error(p_sql text, p_label text, p_like text default null)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if p_like is not null and sqlerrm not like p_like then
      raise exception 'FAILED: % (wrong error: %)', p_label, sqlerrm;
    end if;
    raise notice 'ok (blocked): % [%]', p_label, sqlerrm;
    return;
  end;
  raise exception 'FAILED: expected error for: %', p_label;
end $$;
create function test_helpers.expect(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then
    raise exception 'FAILED: %', p_label;
  end if;
  raise notice 'ok: %', p_label;
end $$;
-- Simulates Supabase Auth sign-up (insert into auth.users with form metadata).
create function test_helpers.sign_up(p_id uuid, p_email text, p_meta jsonb, p_confirmed boolean default false)
returns void language plpgsql as $$
begin
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (p_id, p_email, case when p_confirmed then now() end,
          p_meta || jsonb_build_object('university_id',
            coalesce(p_meta ->> 'university_id',
                     (select id::text from public.universities where slug = 'central-state'))));
end $$;
create function test_helpers.status(p_id uuid) returns text language sql as $$
  select verification_status::text from public.profiles where id = p_id;
$$;
grant usage on schema test_helpers to anon, authenticated;
grant execute on all functions in schema test_helpers to anon, authenticated;

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);
insert into public.universities (slug, name, timezone) values ('other-u', 'Other University', 'America/Chicago');
select set_config('test.other', (select id::text from public.universities where slug = 'other-u'), false);

-- 1 Ana student, 2 Fay faculty, 3 Adam (University Admin), 4 Al alumni, 5 Mo Active Member,
-- 6 Olga (University Admin at another university)
select test_helpers.sign_up('60000000-0000-0000-0000-000000000001', 'ana6.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Ana Student"}', true);
select test_helpers.sign_up('60000000-0000-0000-0000-000000000002', 'fay6@centralstate.edu',
  '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('60000000-0000-0000-0000-000000000003', 'adam6.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Adam Admin"}', true);
select test_helpers.sign_up('60000000-0000-0000-0000-000000000004', 'al6@example.com',
  '{"account_type":"alumni","display_name":"Al Alumni","graduation_year":2015}', true);
select test_helpers.sign_up('60000000-0000-0000-0000-000000000005', 'mo6.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Mo Promoter"}', true);
select test_helpers.sign_up('60000000-0000-0000-0000-000000000006', 'olga6@example.com',
  jsonb_build_object('account_type','alumni','display_name','Olga Other','graduation_year',2010,'university_id', current_setting('test.other')), true);
update public.profiles set account_type = 'active_member' where id = '60000000-0000-0000-0000-000000000005';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_testpaid_' || replace(id::text, '-', '') from public.profiles where id = '60000000-0000-0000-0000-000000000005'; -- 5400: paid
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like '60000000-0000-0000-0000-00000000000%';
insert into public.university_admins (university_id, user_id) values
  (current_setting('test.csu')::uuid, '60000000-0000-0000-0000-000000000003'),
  (current_setting('test.other')::uuid, '60000000-0000-0000-0000-000000000006');

create function test_helpers.make_event(p_id uuid, p_actor uuid, p_title text, p_tags text[],
  p_status text default 'published')
returns void language plpgsql as $$
begin
  perform test_helpers.act_as(p_actor);
  insert into public.events (id, university_id, created_by, title, category, tags,
                             starts_at, ends_at, location_name, location_address, description, status)
  values (p_id, current_setting('test.csu')::uuid, auth.uid(), p_title, 'sports', p_tags,
          now() + interval '3 days', now() + interval '3 days 2 hours', 'Quad Lawn',
          '1 University Way, Wilberforce, OH', 'Featured-event test on the quad.', p_status::public.event_status);
  perform test_helpers.reset_actor();
end $$;

select test_helpers.make_event('f6000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000002', 'Faculty hoops', array['basketball']);
select test_helpers.make_event('f6000000-0000-0000-0000-000000000002', '60000000-0000-0000-0000-000000000005', 'Member concert', array['music']);
select test_helpers.make_event('f6000000-0000-0000-0000-000000000003', '60000000-0000-0000-0000-000000000002', 'Faculty draft', array['research'], 'draft');

-- ---------------------------------------------------------------------------
-- Only University Admins can feature or unfeature
-- ---------------------------------------------------------------------------
select test_helpers.act_as('60000000-0000-0000-0000-000000000001');
select test_helpers.expect_error($q$insert into public.event_features (event_id) values ('f6000000-0000-0000-0000-000000000001')$q$,
  'Students cannot feature events', '%row-level security%');
select test_helpers.act_as('60000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$insert into public.event_features (event_id) values ('f6000000-0000-0000-0000-000000000001')$q$,
  'Faculty (even the host) cannot feature events', '%row-level security%');
select test_helpers.act_as('60000000-0000-0000-0000-000000000006');
select test_helpers.expect_error($q$insert into public.event_features (event_id) values ('f6000000-0000-0000-0000-000000000001')$q$,
  'Admins of another university cannot feature this university''s events');
select test_helpers.act_as_anon();
select test_helpers.expect_error($q$insert into public.event_features (event_id) values ('f6000000-0000-0000-0000-000000000001')$q$,
  'Signed-out visitors cannot feature events');

select test_helpers.act_as('60000000-0000-0000-0000-000000000003');
insert into public.event_features (event_id, university_id, featured_by, featured_at)
values ('f6000000-0000-0000-0000-000000000001', current_setting('test.other')::uuid,
        '60000000-0000-0000-0000-000000000001', now() - interval '1 year');
insert into public.event_features (event_id) values ('f6000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$insert into public.event_features (event_id) values ('f6000000-0000-0000-0000-000000000003')$q$,
  'Drafts cannot be featured', '%published, upcoming%');
select test_helpers.expect_error($q$update public.event_features set featured_at = now() where event_id = 'f6000000-0000-0000-0000-000000000001'$q$,
  'Feature rows cannot be edited');
select test_helpers.reset_actor();

select test_helpers.expect(
  (select university_id = current_setting('test.csu')::uuid
          and featured_by = '60000000-0000-0000-0000-000000000003'
          and featured_at > now() - interval '1 minute'
   from public.event_features where event_id = 'f6000000-0000-0000-0000-000000000001'),
  'University, admin and time are set by the server, not the client');
select test_helpers.expect(
  (select count(*) from public.audit_log where action = 'event.featured'
     and actor_id = '60000000-0000-0000-0000-000000000003') = 2,
  'Featuring is audit logged');

-- ---------------------------------------------------------------------------
-- Visibility follows the event (alumni only see school events)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('60000000-0000-0000-0000-000000000001');
select test_helpers.expect((select count(*) from public.event_features) = 2, 'Students see both featured events');
select test_helpers.act_as('60000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  (select array_agg(event_id::text) from public.event_features) = array['f6000000-0000-0000-0000-000000000001'],
  'Alumni see only featured school events, not member events');
select test_helpers.act_as('60000000-0000-0000-0000-000000000006');
select test_helpers.expect((select count(*) from public.event_features) = 0, 'Other universities see none');
select test_helpers.act_as_anon();
select test_helpers.expect_error('select count(*) from public.event_features', 'Signed-out visitors cannot read features');

-- Non-admins cannot unfeature (delete silently matches nothing under RLS)
select test_helpers.act_as('60000000-0000-0000-0000-000000000002');
delete from public.event_features;
select test_helpers.reset_actor();
select test_helpers.expect((select count(*) from public.event_features) = 2, 'Faculty cannot unfeature');

select test_helpers.act_as('60000000-0000-0000-0000-000000000003');
delete from public.event_features where event_id = 'f6000000-0000-0000-0000-000000000002';
select test_helpers.reset_actor();
select test_helpers.expect(
  (select count(*) from public.event_features) = 1
  and (select count(*) from public.audit_log where action = 'event.unfeatured'
         and target_id = 'f6000000-0000-0000-0000-000000000002') = 1,
  'Admins can unfeature, and it is audit logged');

-- Deleting the event removes the feature
delete from public.events where id = 'f6000000-0000-0000-0000-000000000001';
select test_helpers.expect((select count(*) from public.event_features) = 0, 'Features cascade with the event');

-- ---------------------------------------------------------------------------
-- search_events p_tags
-- ---------------------------------------------------------------------------
select test_helpers.make_event('f6000000-0000-0000-0000-000000000004', '60000000-0000-0000-0000-000000000002', 'Faculty jazz', array['music', 'study_groups']);
select test_helpers.act_as('60000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  (select array_agg(title order by title) from public.search_events(p_tags => array['music'])) = array['Faculty jazz', 'Member concert'],
  'Interest filter returns events with any matching tag');
select test_helpers.expect(
  (select count(*) from public.search_events(p_tags => array['basketball'])) = 0,
  'Interest filter excludes events without the tag');
select test_helpers.expect(
  (select count(*) from public.search_events(p_tags => array[]::text[])) = 2,
  'Empty interest filter means no filter');
select test_helpers.act_as('60000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  (select array_agg(title) from public.search_events(p_tags => array['music'])) = array['Faculty jazz'],
  'Interest filter still respects alumni visibility');
select test_helpers.reset_actor();

rollback;
