
BEGIN;

-- Verify F-07: push_body redacts Yard meetup details
DO $$
DECLARE
  v_body text := private.push_body('yard'::public.notification_category, 'Meet at Library Steps, Tue 3:00 PM.');
BEGIN
  IF v_body <> 'Open Get Active for the details.' THEN
    RAISE EXCEPTION 'F-07 FAIL: push_body returned %', v_body;
  END IF;
END $$;

-- Verify F-01: email_sha256 is deterministic & lowercase-normalized
DO $$
BEGIN
  IF private.email_sha256('  Student@CSU.edu ') <> private.email_sha256('student@csu.edu') THEN
    RAISE EXCEPTION 'F-01 FAIL: email_sha256 not normalized';
  END IF;
END $$;

-- Verify F-05/F-06: service-only billing RPCs cannot be executed by authenticated or anon
DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public.billing_get_open_checkout(uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.billing_save_open_checkout(uuid, text, text, text, timestamptz)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.stripe_apply_dispute_or_refund(text, text, text, text, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.stripe_apply_dispute_or_refund(text, text, text, text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'F-05/F-06 FAIL: service-only billing RPC executable by non-service role!';
  END IF;
END $$;

-- Verify F-04: events_created_by_fkey is ON DELETE SET NULL
DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
  FROM pg_constraint WHERE conname = 'events_created_by_fkey';
  IF v_def NOT ILIKE '%ON DELETE SET NULL%' THEN
    RAISE EXCEPTION 'F-04 FAIL: events_created_by_fkey is %', v_def;
  END IF;
END $$;

-- Verify F-10: yard_listings view masks moderation_note, screening, rejection_reason, appeal_note, reviewed_by
DO $$
DECLARE
  v_def text := pg_get_viewdef('public.yard_listings'::regclass, true);
BEGIN
  IF v_def NOT ILIKE '%moderation_note%' OR v_def NOT ILIKE '%yard_can_moderate%' THEN
    RAISE EXCEPTION 'F-10 FAIL: yard_listings view missing moderation masking';
  END IF;
END $$;

-- Verify F-13 & F-17 & F-21 indexes exist
DO $$
BEGIN
  IF to_regclass('public.events_no_duplicate_active_idx') IS NULL THEN
    RAISE EXCEPTION 'F-13 FAIL: events_no_duplicate_active_idx missing';
  END IF;
  IF to_regclass('public.profiles_username_lower_key') IS NULL THEN
    RAISE EXCEPTION 'F-17 FAIL: profiles_username_lower_key missing';
  END IF;
  IF to_regclass('public.posts_moderation_reviewed_by_idx') IS NULL THEN
    RAISE EXCEPTION 'F-21 FAIL: posts_moderation_reviewed_by_idx missing';
  END IF;
END $$;

-- Verify F-14: hype_man_limits daily cap is 30
DO $$
DECLARE
  v_day integer;
BEGIN
  SELECT per_day INTO v_day FROM private.hype_man_limits();
  IF v_day <> 30 THEN
    RAISE EXCEPTION 'F-14 FAIL: expected per_day=30, got %', v_day;
  END IF;
END $$;

-- Verify anon role cannot read private/protected tables
SET LOCAL ROLE anon;
DO $$
DECLARE
  v_cnt integer;
BEGIN
  BEGIN
    SELECT count(*) INTO v_cnt FROM public.profiles;
    IF v_cnt > 0 THEN RAISE EXCEPTION 'ANON FAIL: read % profiles', v_cnt; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    SELECT count(*) INTO v_cnt FROM public.notifications;
    IF v_cnt > 0 THEN RAISE EXCEPTION 'ANON FAIL: read % notifications', v_cnt; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- Verify F-04: App Owner cannot call delete_my_account()
DO $$
DECLARE
  v_owner uuid;
BEGIN
  SELECT user_id INTO v_owner FROM public.app_owners WHERE revoked_at IS NULL LIMIT 1;
  IF v_owner IS NOT NULL THEN
    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.delete_my_account();
      RAISE EXCEPTION 'F-04 FAIL: App Owner was allowed to delete_my_account()!';
    EXCEPTION WHEN insufficient_privilege THEN
      NULL; -- Expected 42501
    END;
    RESET ROLE;
  END IF;
END $$;

ROLLBACK;
SELECT 'ALL_DEV_SECURITY_CHECKS_PASSED' AS status;
