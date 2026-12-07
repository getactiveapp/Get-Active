-- Phase 2 sign-up, email rule, verification, review and deletion tests.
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

-- ---------------------------------------------------------------------------
-- Launch university and rules
-- ---------------------------------------------------------------------------
select test_helpers.expect(
  exists (select 1 from public.universities
          where slug = 'central-state' and name = 'Central State University'
            and city = 'Wilberforce' and state = 'OH' and is_active),
  'Central State University exists as a real university row');
select test_helpers.expect(
  (select count(*) = 3 from public.university_email_rules
    where university_id = current_setting('test.csu')::uuid),
  'CSU has student, faculty and staff email rules');

select test_helpers.act_as_anon();
select test_helpers.expect(
  (select count(*) = 3 from public.university_email_rules), 'anon can read email rules for the sign-up screen');
select test_helpers.expect_error(
  $$insert into public.university_email_rules (university_id, account_type, domain, example)
    values (current_setting('test.csu')::uuid, 'student', 'gmail.com', 'x@gmail.com')$$,
  'anon cannot add an email rule');
select test_helpers.expect(
  public.check_signup_email(current_setting('test.csu')::uuid, 'student', 'jdoe.csu@centralstate.edu'),
  'pre-check: jdoe.csu@centralstate.edu is a student address');
select test_helpers.expect(
  public.check_signup_email(current_setting('test.csu')::uuid, 'student', '  JDoe.CSU@CentralState.EDU '),
  'pre-check: case and surrounding spaces are ignored');
select test_helpers.expect(
  not public.check_signup_email(current_setting('test.csu')::uuid, 'student', 'jdoe@centralstate.edu'),
  'pre-check: plain @centralstate.edu is not a student address');
select test_helpers.expect(
  not public.check_signup_email(current_setting('test.csu')::uuid, 'student', '.csu@centralstate.edu'),
  'pre-check: suffix alone is not a student address');
select test_helpers.expect(
  not public.check_signup_email(current_setting('test.csu')::uuid, 'student', 'jdoe.csu@centralstate.edu.evil.com'),
  'pre-check: look-alike domain rejected');
select test_helpers.expect(
  not public.check_signup_email(current_setting('test.csu')::uuid, 'student', 'jdoe.csu@mail.centralstate.edu'),
  'pre-check: subdomain is not the student domain');
select test_helpers.expect(
  public.check_signup_email(current_setting('test.csu')::uuid, 'faculty', 'jdoe@centralstate.edu'),
  'pre-check: plain @centralstate.edu is a faculty address');
select test_helpers.expect(
  not public.check_signup_email(current_setting('test.csu')::uuid, 'staff', 'jdoe.csu@centralstate.edu'),
  'pre-check: a .csu student address cannot be used for staff');
select test_helpers.expect(
  public.check_signup_email(current_setting('test.csu')::uuid, 'alumni', 'me@gmail.com'),
  'pre-check: alumni may use any email');
select test_helpers.expect(
  not public.check_signup_email(current_setting('test.csu')::uuid, 'active_member', 'jdoe.csu@centralstate.edu'),
  'pre-check: active_member cannot sign up directly');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Sign-up enforcement (the backend, not the client)
-- ---------------------------------------------------------------------------
select test_helpers.expect_error(
  $$select test_helpers.sign_up('10000000-0000-0000-0000-000000000001', 'jdoe@gmail.com',
      '{"account_type":"student","display_name":"Jo Doe"}')$$,
  'student sign-up with a non-campus email is refused', '%GA_SIGNUP%');
select test_helpers.expect_error(
  $$select test_helpers.sign_up('10000000-0000-0000-0000-000000000001', 'jdoe@centralstate.edu',
      '{"account_type":"student","display_name":"Jo Doe"}')$$,
  'student sign-up with a plain employee address is refused', '%GA_SIGNUP%');
select test_helpers.expect_error(
  $$select test_helpers.sign_up('10000000-0000-0000-0000-000000000001', 'jdoe.csu@centralstate.edu',
      '{"account_type":"faculty","display_name":"Jo Doe","job_title":"Professor"}')$$,
  'faculty sign-up with a student address is refused', '%GA_SIGNUP%');
select test_helpers.expect_error(
  $$select test_helpers.sign_up('10000000-0000-0000-0000-000000000001', 'jdoe@centralstate.edu',
      '{"account_type":"faculty","display_name":"Jo Doe"}')$$,
  'faculty sign-up without a job title is refused', '%job title%');
select test_helpers.expect_error(
  $$select test_helpers.sign_up('10000000-0000-0000-0000-000000000001', 'jdoe.csu@centralstate.edu',
      '{"account_type":"active_member","display_name":"Jo Doe"}')$$,
  'active_member cannot be self-selected', '%GA_SIGNUP%');
select test_helpers.expect_error(
  $$select test_helpers.sign_up('10000000-0000-0000-0000-000000000001', 'me@gmail.com',
      '{"account_type":"active_alum","display_name":"Jo Doe","graduation_year":"2010"}')$$,
  'active_alum cannot be self-selected', '%GA_SIGNUP%');
select test_helpers.expect_error(
  $$select test_helpers.sign_up('10000000-0000-0000-0000-000000000001', 'me@gmail.com',
      '{"account_type":"alumni","display_name":"Jo Doe"}')$$,
  'alumni sign-up without a graduation year is refused', '%graduation year%');
select test_helpers.expect_error(
  $$select test_helpers.sign_up('10000000-0000-0000-0000-000000000001', 'jdoe.csu@centralstate.edu',
      '{"account_type":"student","display_name":"J"}')$$,
  'a name is required', '%name%');
select test_helpers.expect_error(
  $$insert into auth.users (id, email, raw_user_meta_data) values
      ('10000000-0000-0000-0000-000000000001', 'jdoe.csu@centralstate.edu',
       '{"account_type":"student","display_name":"Jo Doe","university_id":"not-a-uuid"}')$$,
  'a valid university is required', '%university%');
select test_helpers.expect(
  not exists (select 1 from auth.users where id = '10000000-0000-0000-0000-000000000001'),
  'refused sign-ups leave no auth user behind');

-- ---------------------------------------------------------------------------
-- Student: verified only after Supabase Auth confirms the .csu address
-- ---------------------------------------------------------------------------
select test_helpers.sign_up('20000000-0000-0000-0000-000000000001', 'jdoe.csu@centralstate.edu',
  '{"account_type":"student","display_name":"Jo Doe","graduation_year":"2028"}');
select test_helpers.expect(
  (select university_id = current_setting('test.csu')::uuid and account_type = 'student'
          and verification_status = 'unverified' and graduation_year = 2028 and display_name = 'Jo Doe'
     from public.profiles where id = '20000000-0000-0000-0000-000000000001'),
  'student profile is created unverified with the university from sign-up');
update auth.users set email_confirmed_at = now() where id = '20000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  (select verification_status = 'verified' and verified_at is not null
     from public.profiles where id = '20000000-0000-0000-0000-000000000001'),
  'confirming the .csu email verifies the student');
select test_helpers.act_as('20000000-0000-0000-0000-000000000001');
select test_helpers.expect(
  'events.register' in (select permission from public.my_permissions()),
  'verified student gets student permissions');
select test_helpers.expect_error(
  $$update public.profiles set verification_status = 'unverified' where id = auth.uid()$$,
  'student cannot change their own verification');
select test_helpers.expect_error(
  $$update public.profiles set verification_note = 'x' where id = auth.uid()$$,
  'student cannot write the reviewer note');
select test_helpers.expect_error(
  $$update public.profiles set display_name = ' ' where id = auth.uid()$$,
  'display name cannot be blanked');
update public.profiles set display_name = 'Jo D.', username = 'jo_doe', bio = 'Marauder'
where id = auth.uid();
select test_helpers.reset_actor();
select test_helpers.expect(
  (select display_name = 'Jo D.' and username = 'jo_doe' from public.profiles
    where id = '20000000-0000-0000-0000-000000000001'),
  'student can edit their profile details');

-- Email changed to a non-campus address -> verification is withdrawn.
update auth.users set email = 'jo@gmail.com' where id = '20000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  test_helpers.status('20000000-0000-0000-0000-000000000001') = 'unverified',
  'changing to a non-campus email removes student verification');
update auth.users set email = 'jdoe.csu@centralstate.edu' where id = '20000000-0000-0000-0000-000000000001';
select test_helpers.expect(
  test_helpers.status('20000000-0000-0000-0000-000000000001') = 'verified',
  'returning to the confirmed .csu email restores verification');

-- ---------------------------------------------------------------------------
-- Faculty, Staff, Alumni: confirmed email -> pending -> admin review
-- ---------------------------------------------------------------------------
select test_helpers.sign_up('20000000-0000-0000-0000-000000000002', 'prof@centralstate.edu',
  '{"account_type":"faculty","display_name":"Pat Prof","job_title":"Professor of History"}');
select test_helpers.sign_up('20000000-0000-0000-0000-000000000003', 'coach@centralstate.edu',
  '{"account_type":"staff","display_name":"Casey Coach","job_title":"Head Coach"}');
select test_helpers.sign_up('20000000-0000-0000-0000-000000000004', 'grad@example.com',
  '{"account_type":"alumni","display_name":"Gale Grad","graduation_year":"2012"}');
select test_helpers.expect(
  test_helpers.status('20000000-0000-0000-0000-000000000002') = 'unverified',
  'faculty starts unverified until the email is confirmed');
update auth.users set email_confirmed_at = now()
where id in ('20000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003',
             '20000000-0000-0000-0000-000000000004');
select test_helpers.expect(
  (select count(*) = 3 from public.profiles
    where id in ('20000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003',
                 '20000000-0000-0000-0000-000000000004') and verification_status = 'pending'),
  'confirmed faculty, staff and alumni wait for review (no permissions yet)');
select test_helpers.act_as('20000000-0000-0000-0000-000000000002');
select test_helpers.expect((select count(*) = 0 from public.my_permissions()), 'pending faculty has no permissions');
select test_helpers.expect_error(
  $$update public.profiles set job_title = '' where id = auth.uid()$$,
  'faculty cannot clear their job title');
select test_helpers.expect_error(
  $$update public.profiles set university_id = null where id = auth.uid()$$,
  'pending user cannot switch university');
select test_helpers.expect_error($$select * from public.list_pending_affiliations()$$,
  'pending faculty cannot list the review queue');
select test_helpers.expect_error(
  $$select public.review_affiliation('20000000-0000-0000-0000-000000000003', true)$$,
  'non-admin cannot approve an affiliation');
select test_helpers.expect_error(
  $$select public.review_affiliation('20000000-0000-0000-0000-000000000002', true)$$,
  'nobody can approve themselves');
select test_helpers.reset_actor();

-- Bootstrap a University Admin (service role / SQL editor in production).
select test_helpers.sign_up('20000000-0000-0000-0000-0000000000ad', 'dean@centralstate.edu',
  '{"account_type":"staff","display_name":"Dana Dean","job_title":"Dean of Students"}', true);
update public.profiles set verification_status = 'verified', verified_at = now()
where id = '20000000-0000-0000-0000-0000000000ad';
insert into public.university_admins (university_id, user_id)
values (current_setting('test.csu')::uuid, '20000000-0000-0000-0000-0000000000ad');

select test_helpers.act_as('20000000-0000-0000-0000-0000000000ad');
select test_helpers.expect(
  (select count(*) = 3 from public.list_pending_affiliations()),
  'admin sees the three pending affiliations');
select test_helpers.expect(
  (select email = 'prof@centralstate.edu' and job_title = 'Professor of History'
     from public.list_pending_affiliations() where user_id = '20000000-0000-0000-0000-000000000002'),
  'review queue shows email and job title');
select public.review_affiliation('20000000-0000-0000-0000-000000000002', true, null);
select public.review_affiliation('20000000-0000-0000-0000-000000000004', false, 'We could not find a 2012 graduate by that name.');
select test_helpers.expect_error(
  $$select public.review_affiliation('20000000-0000-0000-0000-000000000002', false)$$,
  'an already reviewed account cannot be reviewed again');
select test_helpers.expect_error(
  $$select public.review_affiliation('20000000-0000-0000-0000-000000000001', true)$$,
  'students are verified by email, not by manual review');
select test_helpers.reset_actor();

select test_helpers.expect(
  test_helpers.status('20000000-0000-0000-0000-000000000002') = 'verified',
  'approved faculty is verified');
select test_helpers.expect(
  (select verification_status = 'rejected' and verification_note like 'We could not find%'
     from public.profiles where id = '20000000-0000-0000-0000-000000000004'),
  'rejected alumni sees the reviewer note');
select test_helpers.expect(
  exists (select 1 from public.audit_log where action = 'affiliation.approved'
            and actor_id = '20000000-0000-0000-0000-0000000000ad')
  and exists (select 1 from public.audit_log where action = 'affiliation.rejected'),
  'affiliation reviews are audited with the reviewer');
update auth.users set email = 'grad2@example.com' where id = '20000000-0000-0000-0000-000000000004';
select test_helpers.expect(
  test_helpers.status('20000000-0000-0000-0000-000000000004') = 'rejected',
  'an email change does not reset a rejection to pending');
select test_helpers.act_as('20000000-0000-0000-0000-000000000002');
select test_helpers.expect(
  'posts.create' in (select permission from public.my_permissions()),
  'approved faculty gets faculty permissions');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Active Member application -> reviewer queue -> approval
-- ---------------------------------------------------------------------------
select test_helpers.act_as('20000000-0000-0000-0000-000000000001');
insert into public.active_member_applications
  (applicant_id, university_id, organization_name, organization_category, applicant_role_title, description)
values (auth.uid(), current_setting('test.csu')::uuid, 'Marauder Gaming Club', 'Gaming', 'President',
        'Weekly tournaments and game nights open to every CSU student.');
select test_helpers.expect_error($$select * from public.list_pending_active_member_applications()$$,
  'students cannot list the application queue');
select test_helpers.reset_actor();
select test_helpers.act_as('20000000-0000-0000-0000-0000000000ad');
select test_helpers.expect(
  (select applicant_email = 'jdoe.csu@centralstate.edu' and organization_name = 'Marauder Gaming Club'
     from public.list_pending_active_member_applications()),
  'reviewer queue shows the applicant and organization');
select public.review_active_member_application(
  (select application_id from public.list_pending_active_member_applications()), true, 'Approved');
select test_helpers.reset_actor();
select test_helpers.expect(
  (select account_type = 'active_member' from public.profiles where id = '20000000-0000-0000-0000-000000000001'),
  'approved applicant becomes an Active Member');

select test_helpers.act_as('20000000-0000-0000-0000-000000000002');
select test_helpers.expect_error(
  $$insert into public.active_member_applications
      (applicant_id, university_id, organization_name, organization_category, applicant_role_title, description)
    values (auth.uid(), current_setting('test.csu')::uuid, 'Faculty Club', 'Club', 'Advisor',
            'Faculty should keep their own role instead of becoming Active Members.')$$,
  'verified faculty cannot apply for Active Member (would lose faculty role)');
select test_helpers.reset_actor();
select test_helpers.act_as('20000000-0000-0000-0000-000000000001');
select test_helpers.expect_error(
  $$insert into public.active_member_applications
      (applicant_id, university_id, organization_name, organization_category, applicant_role_title, description)
    values (auth.uid(), current_setting('test.csu')::uuid, 'Second Club', 'Club', 'Lead',
            'An existing Active Member cannot apply again for the same upgrade.')$$,
  'an Active Member cannot apply again');
select test_helpers.reset_actor();

-- ---------------------------------------------------------------------------
-- Account deletion
-- ---------------------------------------------------------------------------
select test_helpers.act_as_anon();
select test_helpers.expect_error($$select public.delete_my_account()$$, 'anon cannot delete accounts');
select test_helpers.reset_actor();
select test_helpers.act_as('20000000-0000-0000-0000-000000000003');
select public.delete_my_account();
select test_helpers.reset_actor();
select test_helpers.expect(
  not exists (select 1 from auth.users where id = '20000000-0000-0000-0000-000000000003')
  and not exists (select 1 from public.profiles where id = '20000000-0000-0000-0000-000000000003'),
  'delete_my_account removes the auth user and profile');
select test_helpers.expect(
  exists (select 1 from auth.users where id = '20000000-0000-0000-0000-000000000002'),
  'delete_my_account only deletes the caller');
select test_helpers.expect(
  exists (select 1 from public.audit_log where action = 'account.deleted'
            and target_id = '20000000-0000-0000-0000-000000000003' and actor_id is null),
  'deletion is audited and the audit row survives with the actor cleared');

-- Deleting an admin who reviewed others keeps the reviewed records.
select test_helpers.act_as('20000000-0000-0000-0000-0000000000ad');
select public.delete_my_account();
select test_helpers.reset_actor();
select test_helpers.expect(
  (select reviewer_id is null and status = 'approved' from public.active_member_applications
    where applicant_id = '20000000-0000-0000-0000-000000000001'),
  'deleting a reviewer keeps the reviewed application');

rollback;
