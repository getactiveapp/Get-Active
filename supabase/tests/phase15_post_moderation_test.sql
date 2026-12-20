-- Phase 15: pre-publish safety check for posts (migration 6300).
begin;
drop trigger if exists test_legacy_publish_posts on public.posts;

create schema test_helpers;
create function test_helpers.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
end $$;
create function test_helpers.act_as_service() returns void language plpgsql as $$
begin
  perform set_config('role', 'service_role', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create function test_helpers.reset_actor() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;
create function test_helpers.expect_error(p_sql text, p_label text, p_like text default null)
returns void language plpgsql as $$
declare v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if p_like is not null and v_msg not like p_like then
      raise exception 'FAILED: % (unexpected error: %)', p_label, v_msg;
    end if;
    raise notice 'ok (blocked): % [%]', p_label, v_msg;
    return;
  end;
  raise exception 'FAILED: % (no error)', p_label;
end $$;
create function test_helpers.expect(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FAILED: %', p_label; end if;
  raise notice 'ok: %', p_label;
end $$;
create function test_helpers.sign_up(p_id uuid, p_email text, p_meta jsonb, p_confirmed boolean default false)
returns void language plpgsql as $$
begin
  insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
  values (p_id, p_email, p_meta || jsonb_build_object('university_id', current_setting('test.csu')), case when p_confirmed then now() end);
end $$;
create function test_helpers.status(p_id uuid) returns text language sql as $$
  select moderation_status from public.posts where id = p_id
$$;
create function test_helpers.visible(p_id uuid) returns boolean language sql as $$
  select exists (select 1 from public.posts where id = p_id)
$$;
grant usage on schema test_helpers to anon, authenticated, service_role;
grant execute on all functions in schema test_helpers to anon, authenticated, service_role;

select set_config('test.csu', (select id::text from public.universities where slug = 'central-state'), false);

-- 2 Fay faculty, 3 Adam admin, 5 Mo Active Member, 7 Bea student
select test_helpers.sign_up('a5000000-0000-0000-0000-000000000002', 'fay15@centralstate.edu', '{"account_type":"faculty","display_name":"Fay Faculty","job_title":"Professor"}', true);
select test_helpers.sign_up('a5000000-0000-0000-0000-000000000003', 'adam15.csu@centralstate.edu', '{"account_type":"student","display_name":"Adam Admin"}', true);
select test_helpers.sign_up('a5000000-0000-0000-0000-000000000005', 'mo15.csu@centralstate.edu', '{"account_type":"student","display_name":"Mo Member"}', true);
select test_helpers.sign_up('a5000000-0000-0000-0000-000000000007', 'bea15.csu@centralstate.edu', '{"account_type":"student","display_name":"Bea Student","graduation_year":2028}', true);
update public.profiles set account_type = 'active_member' where id = 'a5000000-0000-0000-0000-000000000005';
insert into public.active_member_memberships (user_id, university_id, provider_ref)
select id, university_id, 'sub_testpaid_' || replace(id::text, '-', '') from public.profiles where id = 'a5000000-0000-0000-0000-000000000005';
update public.profiles set verification_status = 'verified', verified_at = now()
where id::text like 'a5000000-0000-0000-0000-0000000000%';
insert into public.university_admins (university_id, user_id)
select current_setting('test.csu')::uuid, 'a5000000-0000-0000-0000-000000000003'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- New posts start hidden while they are checked
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
insert into public.posts (id, university_id, author_id, body, moderation_status)
values ('a5a00000-0000-0000-0000-000000000001', current_setting('test.csu')::uuid, auth.uid(), 'Study group at the library tonight!', 'published');
select test_helpers.expect(test_helpers.status('a5a00000-0000-0000-0000-000000000001') = 'screening',
  'New posts start as screening even if the client asks for published');
select test_helpers.expect(test_helpers.visible('a5a00000-0000-0000-0000-000000000001'), 'Author sees their own post while it is checked');

select test_helpers.act_as('a5000000-0000-0000-0000-000000000007');
select test_helpers.expect(not test_helpers.visible('a5a00000-0000-0000-0000-000000000001'), 'Other members cannot see a post being checked');
select test_helpers.expect(not exists (select 1 from public.campus_feed('for_you', 50, 0) f where f.post_id = 'a5a00000-0000-0000-0000-000000000001'),
  'Posts being checked are not in the campus feed');

select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
select test_helpers.expect_error($q$update public.posts set moderation_status = 'published' where id = 'a5a00000-0000-0000-0000-000000000001'$q$,
  'Authors cannot publish their own post by editing the status', '%can''t be changed%');
select test_helpers.expect_error($q$select public.post_finish_screening('a5a00000-0000-0000-0000-000000000001', '{"available":true}')$q$,
  'Members cannot record a screening result', '%permission denied%');

-- Only the author can submit a post for screening
select test_helpers.act_as('a5000000-0000-0000-0000-000000000002');
select test_helpers.expect_error($q$select public.post_submit_screening('a5a00000-0000-0000-0000-000000000001')$q$,
  'Only the author can submit a post for the safety check', '%Post not found%');

-- ---------------------------------------------------------------------------
-- Allowed: checks ran and found nothing -> published
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
select test_helpers.expect(public.post_submit_screening('a5a00000-0000-0000-0000-000000000001') ->> 'status' = 'screening',
  'Clean text passes the database screen and waits for the automated checks');
select test_helpers.act_as_service();
select test_helpers.expect(public.post_finish_screening('a5a00000-0000-0000-0000-000000000001',
  '{"available":true,"flagged":false,"high":false,"categories":[]}') ->> 'status' = 'published', 'Allowed post is published');
select test_helpers.act_as('a5000000-0000-0000-0000-000000000007');
select test_helpers.expect(test_helpers.visible('a5a00000-0000-0000-0000-000000000001'), 'Published posts are visible to members');

-- ---------------------------------------------------------------------------
-- Blocked by the database text screen
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
insert into public.posts (id, university_id, author_id, body)
values ('a5a00000-0000-0000-0000-000000000002', current_setting('test.csu')::uuid, auth.uid(), 'Selling marijuana cheap');
select test_helpers.expect(public.post_submit_screening('a5a00000-0000-0000-0000-000000000002') ->> 'status' = 'rejected',
  'Clearly prohibited text is rejected by the database screen');
select test_helpers.expect((select rejection_reason like 'Your post wasn''t published%' from public.posts where id = 'a5a00000-0000-0000-0000-000000000002'),
  'Rejected posts carry a plain-language explanation for the author');
select test_helpers.act_as('a5000000-0000-0000-0000-000000000007');
select test_helpers.expect(not test_helpers.visible('a5a00000-0000-0000-0000-000000000002'), 'Other members cannot see rejected posts');

-- ---------------------------------------------------------------------------
-- Blocked by AI moderation (high)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
insert into public.posts (id, university_id, author_id, body)
values ('a5a00000-0000-0000-0000-000000000003', current_setting('test.csu')::uuid, auth.uid(), 'Coded post');
select public.post_submit_screening('a5a00000-0000-0000-0000-000000000003');
select test_helpers.act_as_service();
select test_helpers.expect(public.post_finish_screening('a5a00000-0000-0000-0000-000000000003',
  '{"available":true,"flagged":true,"high":true,"categories":["sexual"]}') ->> 'status' = 'rejected', 'Clearly disallowed AI result rejects the post');

-- ---------------------------------------------------------------------------
-- Held: flagged but not high; and moderation unavailable (fail closed)
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
insert into public.posts (id, university_id, author_id, body)
values ('a5a00000-0000-0000-0000-000000000004', current_setting('test.csu')::uuid, auth.uid(), 'Borderline post');
select public.post_submit_screening('a5a00000-0000-0000-0000-000000000004');
insert into public.posts (id, university_id, author_id, body)
values ('a5a00000-0000-0000-0000-000000000005', current_setting('test.csu')::uuid, auth.uid(), 'Post while the checker is down');
select public.post_submit_screening('a5a00000-0000-0000-0000-000000000005');
select test_helpers.act_as_service();
select test_helpers.expect(public.post_finish_screening('a5a00000-0000-0000-0000-000000000004',
  '{"available":true,"flagged":true,"high":false,"categories":["harassment"]}') ->> 'status' = 'pending_review', 'Flagged posts are held for review');
select test_helpers.expect(public.post_finish_screening('a5a00000-0000-0000-0000-000000000005',
  '{"available":false,"flagged":false,"high":false,"categories":[],"error":"not_configured"}') ->> 'status' = 'pending_review',
  'If the moderation service fails, the post is held, never published');
select test_helpers.reset_actor();
update public.posts set created_at = now() - interval '1 hour' where id = 'a5a00000-0000-0000-0000-000000000001';
-- a post whose check never finished
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
insert into public.posts (id, university_id, author_id, body)
values ('a5a00000-0000-0000-0000-000000000006', current_setting('test.csu')::uuid, auth.uid(), 'App closed before the check');
select test_helpers.reset_actor();
update public.posts set created_at = now() - interval '1 hour' where id = 'a5a00000-0000-0000-0000-000000000006';

select test_helpers.act_as('a5000000-0000-0000-0000-000000000007');
select test_helpers.expect(not test_helpers.visible('a5a00000-0000-0000-0000-000000000004')
  and not test_helpers.visible('a5a00000-0000-0000-0000-000000000005')
  and not test_helpers.visible('a5a00000-0000-0000-0000-000000000006'), 'Other members cannot see held or stuck posts');
select test_helpers.expect_error($q$select * from public.post_review_queue()$q$, 'Members cannot open the post review queue', '%Only moderators%');
select test_helpers.expect_error($q$select public.moderate_held_post('a5a00000-0000-0000-0000-000000000004', 'approve')$q$,
  'Members cannot approve held posts', '%Only moderators%');
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
select test_helpers.expect((select count(*) from public.posts where id in ('a5a00000-0000-0000-0000-000000000004','a5a00000-0000-0000-0000-000000000005')
  and moderation_status = 'pending_review') = 2, 'Author sees their held posts as pending review');

-- ---------------------------------------------------------------------------
-- Admin queue and decisions
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a5000000-0000-0000-0000-000000000003');
select test_helpers.expect((select count(*) from public.post_review_queue() q where q.post_id in
  ('a5a00000-0000-0000-0000-000000000004','a5a00000-0000-0000-0000-000000000005','a5a00000-0000-0000-0000-000000000006')) = 3,
  'Moderators see held posts and posts stuck in screening');
select test_helpers.expect((select queue_reason from public.post_review_queue() q where q.post_id = 'a5a00000-0000-0000-0000-000000000005') = 'check_unavailable',
  'Queue marks posts held because the check could not run');
select test_helpers.expect_error($q$select public.moderate_held_post('a5a00000-0000-0000-0000-000000000004', 'reject')$q$,
  'Rejecting a held post needs a reason', '%reason%');
select test_helpers.expect(public.moderate_held_post('a5a00000-0000-0000-0000-000000000004', 'approve', 'Fine') = 'published', 'Moderator approves a held post');
select test_helpers.expect(public.moderate_held_post('a5a00000-0000-0000-0000-000000000005', 'reject', 'Not appropriate for campus') = 'rejected', 'Moderator rejects a held post');
select test_helpers.expect_error($q$select public.moderate_held_post('a5a00000-0000-0000-0000-000000000001', 'reject', 'x')$q$,
  'Published posts cannot be decided in the held-post queue', '%waiting for review%');
select test_helpers.reset_actor();
select test_helpers.expect((select count(*) from public.audit_log where target_id = 'a5a00000-0000-0000-0000-000000000005'
  and action = 'post.review_rejected' and metadata ->> 'note' = 'Not appropriate for campus') = 1, 'Rejection with its reason is audited');
select test_helpers.expect((select count(*) from public.audit_log where target_id = 'a5a00000-0000-0000-0000-000000000004'
  and action = 'post.review_approved') = 1, 'Approval is audited');
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
select test_helpers.expect((select rejection_reason like '%Not appropriate for campus%' from public.posts where id = 'a5a00000-0000-0000-0000-000000000005'),
  'Author sees the rejection reason');
select test_helpers.act_as('a5000000-0000-0000-0000-000000000007');
select test_helpers.expect(test_helpers.visible('a5a00000-0000-0000-0000-000000000004'), 'Approved posts become visible');
select test_helpers.expect(not test_helpers.visible('a5a00000-0000-0000-0000-000000000005'), 'Rejected posts stay hidden');

-- ---------------------------------------------------------------------------
-- Editing a published post hides it until it is checked again
-- ---------------------------------------------------------------------------
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
update public.posts set body = 'Study group moved to the student center' where id = 'a5a00000-0000-0000-0000-000000000001';
select test_helpers.expect(test_helpers.status('a5a00000-0000-0000-0000-000000000001') = 'screening', 'Editing post text sends it back through the safety check');
select test_helpers.act_as('a5000000-0000-0000-0000-000000000007');
select test_helpers.expect(not test_helpers.visible('a5a00000-0000-0000-0000-000000000001'), 'Edited posts are hidden until re-checked');

-- Finishing twice is harmless
select test_helpers.act_as('a5000000-0000-0000-0000-000000000005');
select public.post_submit_screening('a5a00000-0000-0000-0000-000000000001');
select test_helpers.act_as_service();
select public.post_finish_screening('a5a00000-0000-0000-0000-000000000001', '{"available":true,"flagged":false,"high":false}');
select test_helpers.expect(public.post_finish_screening('a5a00000-0000-0000-0000-000000000001', '{"available":false}') ->> 'status' = 'published',
  'A repeated result does not change a decided post');

select 'phase 15 post moderation tests passed';
rollback;
