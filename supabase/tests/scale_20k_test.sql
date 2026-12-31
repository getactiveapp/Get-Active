-- SQL verification tests for 20k scale changes (F-16 batching, push pipeline, F-22 RPC hardening & indexes).
-- Runs inside a transaction and rolls back so zero synthetic data is left behind.

BEGIN;

-- 1) Verify all 15 converted RPCs are SECURITY INVOKER, have search_path='', and deny anon/public
DO $$
DECLARE
  v_sig text;
  v_oid oid;
  v_secdef boolean;
  v_cfg text[];
  v_sigs text[] := ARRAY[
    'public.alumni_hub()',
    'public.my_account_standing()',
    'public.my_organization_limits()',
    'public.my_organizations()',
    'public.my_permissions()',
    'public.my_roles()',
    'public.organization_officer_limit(uuid)',
    'public.organization_officers(uuid)',
    'public.resolve_report(uuid, text, text)',
    'public.unregister_push_token(text)',
    'public.yard_browse(text, public.yard_exchange_type, public.yard_listing_kind, uuid, text, integer, integer)',
    'public.yard_listing_bids(uuid)',
    'public.yard_listing_offers(uuid)',
    'public.yard_my_activity()',
    'public.yard_offer(uuid)'
  ];
BEGIN
  FOREACH v_sig IN ARRAY v_sigs LOOP
    v_oid := to_regprocedure(v_sig);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'F-22 FAIL: missing function %', v_sig;
    END IF;
    SELECT p.prosecdef, p.proconfig INTO v_secdef, v_cfg FROM pg_proc p WHERE p.oid = v_oid;
    IF v_sig = ANY (ARRAY['public.alumni_hub()', 'public.yard_listing_bids(uuid)', 'public.yard_listing_offers(uuid)', 'public.yard_offer(uuid)']) THEN
      IF NOT v_secdef THEN
        RAISE EXCEPTION 'F-22 FAIL: % must retain its original SECURITY DEFINER behavior', v_sig;
      END IF;
    ELSIF v_secdef THEN
      RAISE EXCEPTION 'F-22 FAIL: % is still SECURITY DEFINER', v_sig;
    END IF;
    IF v_cfg IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(v_cfg) c WHERE c LIKE 'search_path=%') THEN
      RAISE EXCEPTION 'F-22 FAIL: % missing search_path', v_sig;
    END IF;
    IF has_function_privilege('anon', v_oid, 'EXECUTE') OR has_function_privilege('public', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'F-22 FAIL: % executable by anon or public', v_sig;
    END IF;
    IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'F-22 FAIL: % not executable by authenticated', v_sig;
    END IF;
  END LOOP;
END $$;

-- 2) Verify NO public SECURITY DEFINER function lacks search_path or is callable by anon/public
DO $$
DECLARE
  v_bad integer;
BEGIN
  SELECT count(*) INTO v_bad
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prosecdef = true
    AND (
      p.proconfig IS NULL
      OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%')
      OR has_function_privilege('anon', p.oid, 'EXECUTE')
      OR has_function_privilege('public', p.oid, 'EXECUTE')
    );
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'F-22 FAIL: % public SECURITY DEFINER functions lack search_path or allow anon/public', v_bad;
  END IF;
END $$;

-- 3) Verify all 13 new scale indexes exist
DO $$
DECLARE
  v_idx text;
  v_indexes text[] := ARRAY[
    'private.push_outbox_due_priority_idx',
    'private.push_outbox_created_at_idx',
    'private.push_outbox_sent_ticket_idx',
    'private.hype_man_picks_sent_week_idx',
    'public.hype_man_requests_global_active_idx',
    'public.hype_man_requests_uni_active_idx',
    'public.hype_man_requests_user_active_idx',
    'public.events_published_uni_ends_idx',
    'public.events_published_uni_cat_idx',
    'public.event_registrations_event_created_idx',
    'public.posts_feed_active_idx',
    'public.notifications_user_unread_created_idx',
    'public.profiles_uni_verified_idx'
  ];
BEGIN
  FOREACH v_idx IN ARRAY v_indexes LOOP
    IF to_regclass(v_idx) IS NULL THEN
      RAISE EXCEPTION 'INDEX FAIL: missing %', v_idx;
    END IF;
  END LOOP;
END $$;

-- 4) Verify set-based send_event_reminders (both starting-now and upcoming + idempotency + skipped windows)
--    and set-based batched send_hype_man_picks (respects in_app_enabled=false + idempotency)
DO $$
DECLARE
  v_uni uuid;
  v_interest text;
  v_u1 uuid := gen_random_uuid();
  v_u2 uuid := gen_random_uuid();
  v_ev_now uuid;
  v_ev_soon uuid;
  v_ev_pick uuid;
  v_cnt integer;
  v_skipped integer;
  v_notif_u2 integer;
BEGIN
  SELECT id INTO v_uni FROM public.universities LIMIT 1;
  SELECT key INTO v_interest FROM public.interests LIMIT 1;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  VALUES
    (v_u1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'scale-t1-' || substr(v_u1::text, 1, 8) || '@example.com', '', now(),
     jsonb_build_object('account_type', 'alumni', 'display_name', 'Scale T1', 'university_id', v_uni, 'graduation_year', 2024), now(), now()),
    (v_u2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'scale-t2-' || substr(v_u2::text, 1, 8) || '@example.com', '', now(),
     jsonb_build_object('account_type', 'alumni', 'display_name', 'Scale T2', 'university_id', v_uni, 'graduation_year', 2024), now(), now());

  UPDATE public.profiles SET verification_status = 'verified', account_type = 'student' WHERE id IN (v_u1, v_u2);

  -- Multi-window reminder preference for u1: 15 and 60 mins both due at 10 mins before start
  INSERT INTO public.event_reminder_preferences (user_id, minutes_before)
  VALUES (v_u1, ARRAY[15, 60])
  ON CONFLICT (user_id) DO UPDATE SET minutes_before = ARRAY[15, 60];

  INSERT INTO public.events (university_id, created_by, host_kind, host_name, title, description, category, tags, location_name, location_address, starts_at, ends_at, status)
  VALUES
    (v_uni, NULL, 'university', 'Campus', 'Starting Now Test', 'Test event starting right now on campus', 'sports', ARRAY[v_interest], 'Gym', '1400 Brush Row Rd', now() - interval '2 minutes', now() + interval '1 hour', 'published')
  RETURNING id INTO v_ev_now;

  INSERT INTO public.events (university_id, created_by, host_kind, host_name, title, description, category, tags, location_name, location_address, starts_at, ends_at, status)
  VALUES
    (v_uni, NULL, 'university', 'Campus', 'Starting Soon Test', 'Test event starting in 10 minutes on campus', 'sports', ARRAY[v_interest], 'Union', '1400 Brush Row Rd', now() + interval '10 minutes', now() + interval '2 hours', 'published')
  RETURNING id INTO v_ev_soon;

  INSERT INTO public.event_registrations (event_id, user_id, university_id, created_at)
  VALUES
    (v_ev_now, v_u1, v_uni, now() - interval '3 hours'),
    (v_ev_soon, v_u1, v_uni, now() - interval '3 hours');

  v_cnt := private.send_event_reminders(now());
  IF v_cnt < 2 THEN
    RAISE EXCEPTION 'F-16 FAIL: send_event_reminders expected >= 2, got %', v_cnt;
  END IF;

  -- Verify second window (60 min) was marked sent=false
  SELECT count(*) INTO v_skipped
  FROM private.event_reminder_deliveries
  WHERE event_id = v_ev_soon AND user_id = v_u1 AND minutes_before = 60 AND sent = false;
  IF v_skipped <> 1 THEN
    RAISE EXCEPTION 'F-16 FAIL: expected skipped 60-min window with sent=false, got %', v_skipped;
  END IF;

  -- Idempotency: second call sends 0 for these events
  v_cnt := private.send_event_reminders(now());
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'F-16 FAIL: send_event_reminders not idempotent, second run sent %', v_cnt;
  END IF;

  -- HYPE MAN picks test: u1 enabled, u2 disabled in_app_enabled
  INSERT INTO public.profile_interests (user_id, interest_key)
  VALUES (v_u1, v_interest), (v_u2, v_interest)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.notification_preferences (user_id, category, in_app_enabled, push_enabled)
  VALUES (v_u2, 'hype_man', false, false)
  ON CONFLICT (user_id, category) DO UPDATE SET in_app_enabled = false, push_enabled = false;

  INSERT INTO public.events (university_id, created_by, host_kind, host_name, title, description, category, tags, location_name, location_address, starts_at, ends_at, status)
  VALUES (v_uni, NULL, 'university', 'Campus', 'Weekly Pick Test', 'Weekly interest pick event on campus', 'sports', ARRAY[v_interest], 'Quad', '1400 Brush Row Rd', now() + interval '2 days', now() + interval '2 days 2 hours', 'published')
  RETURNING id INTO v_ev_pick;

  v_cnt := private.send_hype_man_picks(true);
  IF v_cnt < 2 THEN
    RAISE EXCEPTION 'F-16 FAIL: send_hype_man_picks expected >= 2 recorded, got %', v_cnt;
  END IF;

  -- u2 must have NO hype_man notification (in_app_enabled=false)
  SELECT count(*) INTO v_notif_u2
  FROM public.notifications WHERE user_id = v_u2 AND category = 'hype_man';
  IF v_notif_u2 <> 0 THEN
    RAISE EXCEPTION 'F-16 FAIL: u2 received hype_man notification despite in_app_enabled=false';
  END IF;

  -- Idempotency: second call sends 0
  v_cnt := private.send_hype_man_picks(true);
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'F-16 FAIL: send_hype_man_picks not idempotent, second run sent %', v_cnt;
  END IF;

  -- Verify push ticket & receipt processors run cleanly with no errors
  PERFORM private.push_process_tickets();
  PERFORM private.push_process_receipts();
END $$;

ROLLBACK;
