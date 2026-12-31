-- Scale for 20k+ users (F-16 + push pipeline):
-- 1) Set-based private.send_event_reminders()
-- 2) Set-based batched private.send_hype_man_picks()
-- 3) Set-based private.push_process_tickets() and private.push_process_receipts()
-- 4) Faster private.enqueue_push() and bounded retention cleanup in private.dispatch_push()

CREATE OR REPLACE FUNCTION private.enqueue_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_quiet_end timestamptz;
  v_has_quiet boolean;
BEGIN
  IF NOT private.push_wanted(new.user_id, new.category) THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.push_tokens t
    WHERE t.user_id = new.user_id AND t.disabled_at IS NULL
  ) THEN
    RETURN NULL;
  END IF;

  SELECT s.quiet_hours_enabled INTO v_has_quiet
  FROM public.notification_settings s
  WHERE s.user_id = new.user_id;

  IF coalesce(v_has_quiet, false) THEN
    v_quiet_end := private.quiet_hours_end(new.user_id, now());
  ELSE
    v_quiet_end := NULL;
  END IF;

  INSERT INTO private.push_outbox (
    notification_id, user_id, university_id, token_id, category,
    status, not_before, error, finished_at
  )
  SELECT
    new.id, new.user_id, new.university_id, t.id, new.category,
    CASE WHEN v_quiet_end IS NOT NULL AND new.category IN ('event_reminders', 'attendance')
         THEN 'skipped' ELSE 'pending' END,
    coalesce(v_quiet_end, now()),
    CASE WHEN v_quiet_end IS NOT NULL AND new.category IN ('event_reminders', 'attendance')
         THEN 'quiet_hours' END,
    CASE WHEN v_quiet_end IS NOT NULL AND new.category IN ('event_reminders', 'attendance')
         THEN now() END
  FROM public.push_tokens t
  WHERE t.user_id = new.user_id AND t.disabled_at IS NULL
  ON CONFLICT (notification_id, token_id) DO NOTHING;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.send_event_reminders(p_now timestamp with time zone DEFAULT now())
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_sent_now integer := 0;
  v_sent_upcoming integer := 0;
BEGIN
  -- Pass 1: Events starting now (minutes_before = 0), set-based.
  WITH candidates AS (
    SELECT er.event_id, er.user_id, e.title, e.location_name, e.starts_at
    FROM public.events e
    JOIN public.event_registrations er ON er.event_id = e.id
    WHERE e.status = 'published'
      AND e.starts_at <= p_now
      AND e.starts_at > p_now - interval '15 minutes'
      AND e.ends_at > p_now
      AND private.event_audience_allows(er.user_id, e.university_id, e.host_kind, e.created_by)
      AND NOT EXISTS (
        SELECT 1 FROM private.event_reminder_deliveries d
        WHERE d.event_id = er.event_id AND d.user_id = er.user_id
          AND d.minutes_before = 0 AND d.starts_at = e.starts_at
      )
  ),
  claimed AS (
    INSERT INTO private.event_reminder_deliveries (event_id, user_id, minutes_before, starts_at)
    SELECT c.event_id, c.user_id, 0, c.starts_at
    FROM candidates c
    ON CONFLICT DO NOTHING
    RETURNING event_id, user_id, starts_at
  ),
  notified AS (
    INSERT INTO public.notifications (user_id, university_id, category, title, body, data)
    SELECT
      p.id,
      p.university_id,
      'event_reminders'::public.notification_category,
      left(c.title || ' is starting', 120),
      left('Happening now at ' || c.location_name || '.', 500),
      jsonb_build_object('route', '/events/' || c.event_id::text, 'event_id', c.event_id)
    FROM claimed cl
    JOIN candidates c
      ON c.event_id = cl.event_id AND c.user_id = cl.user_id AND c.starts_at = cl.starts_at
    JOIN public.profiles p ON p.id = cl.user_id
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_sent_now FROM claimed;

  -- Pass 2: Upcoming reminders within 24 hours, set-based.
  WITH due_rows AS (
    SELECT
      er.event_id,
      er.user_id,
      e.title,
      e.location_name,
      e.starts_at,
      e.university_id,
      to_char(e.starts_at AT TIME ZONE coalesce(u.timezone, 'UTC'), 'FMDy, FMMon FMDD "at" FMHH12:MI AM') AS starts_label,
      array_agg(m ORDER BY m) AS due
    FROM public.events e
    JOIN public.universities u ON u.id = e.university_id
    JOIN public.event_registrations er ON er.event_id = e.id
    LEFT JOIN public.event_reminder_preferences rp ON rp.user_id = er.user_id
    CROSS JOIN LATERAL unnest(coalesce(rp.minutes_before, '{60}'::integer[])) AS m
    WHERE e.status = 'published'
      AND e.starts_at > p_now
      AND e.starts_at <= p_now + interval '1440 minutes'
      AND e.starts_at - make_interval(mins => m) <= p_now
      AND (er.created_at < e.starts_at - make_interval(mins => m)
           OR e.rescheduled_at > er.created_at)
      AND private.event_audience_allows(er.user_id, e.university_id, e.host_kind, e.created_by)
      AND NOT EXISTS (
        SELECT 1 FROM private.event_reminder_deliveries d
        WHERE d.event_id = er.event_id AND d.user_id = er.user_id
          AND d.minutes_before = m AND d.starts_at = e.starts_at
      )
    GROUP BY er.event_id, er.user_id, e.title, e.location_name, e.starts_at, e.university_id, u.timezone
  ),
  claimed_primary AS (
    INSERT INTO private.event_reminder_deliveries (event_id, user_id, minutes_before, starts_at)
    SELECT d.event_id, d.user_id, d.due[1], d.starts_at
    FROM due_rows d
    ON CONFLICT DO NOTHING
    RETURNING event_id, user_id, starts_at
  ),
  mark_skipped AS (
    INSERT INTO private.event_reminder_deliveries (event_id, user_id, minutes_before, starts_at, sent)
    SELECT d.event_id, d.user_id, m, d.starts_at, false
    FROM claimed_primary cp
    JOIN due_rows d
      ON d.event_id = cp.event_id AND d.user_id = cp.user_id AND d.starts_at = cp.starts_at
    CROSS JOIN LATERAL unnest(d.due[2:]) AS m
    ON CONFLICT DO NOTHING
  ),
  notified AS (
    INSERT INTO public.notifications (user_id, university_id, category, title, body, data)
    SELECT
      p.id,
      p.university_id,
      'event_reminders'::public.notification_category,
      left(CASE WHEN d.due[1] <= 60 THEN 'Starting soon: ' ELSE 'Coming up: ' END || d.title, 120),
      left('Starts ' || d.starts_label || ' at ' || d.location_name || '.', 500),
      jsonb_build_object('route', '/events/' || d.event_id::text, 'event_id', d.event_id)
    FROM claimed_primary cp
    JOIN due_rows d
      ON d.event_id = cp.event_id AND d.user_id = cp.user_id AND d.starts_at = cp.starts_at
    JOIN public.profiles p ON p.id = cp.user_id
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_sent_upcoming FROM claimed_primary;

  RETURN v_sent_now + v_sent_upcoming;
END;
$function$;

CREATE OR REPLACE FUNCTION private.send_hype_man_picks(p_force boolean DEFAULT false)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  u record;
  v_local timestamp;
  v_week date;
  v_sent integer := 0;
  v_batch_sent integer;
BEGIN
  FOR u IN SELECT un.id, coalesce(un.timezone, 'UTC') AS timezone FROM public.universities un LOOP
    v_local := now() AT TIME ZONE u.timezone;
    CONTINUE WHEN NOT p_force AND NOT (extract(isodow FROM v_local) = 1 AND extract(hour FROM v_local) = 9);
    v_week := date_trunc('week', v_local)::date;

    -- Process verified members in set-based batches of 2,000 so locks and memory stay bounded at 20k+ scale.
    LOOP
      WITH week_events AS (
        SELECT
          e.id,
          e.title,
          e.starts_at,
          e.tags,
          e.host_kind,
          e.created_by,
          to_char(e.starts_at AT TIME ZONE u.timezone, 'FMDy, FMMon FMDD "at" FMHH12:MI AM') AS starts_label
        FROM public.events e
        WHERE e.university_id = u.id
          AND e.status = 'published'
          AND e.starts_at > now()
          AND e.starts_at < now() + interval '7 days'
          AND e.under_review_at IS NULL
      ),
      week_tags AS (
        SELECT coalesce(array_agg(DISTINCT t), '{}'::text[]) AS all_tags
        FROM week_events we
        CROSS JOIN LATERAL unnest(we.tags) AS t
      ),
      batch_members AS (
        SELECT p.id AS user_id, p.university_id, array_agg(pi.interest_key) AS interests
        FROM public.profiles p
        JOIN public.profile_interests pi ON pi.user_id = p.id
        CROSS JOIN week_tags wt
        WHERE p.university_id = u.id
          AND p.verification_status = 'verified'
          AND pi.interest_key = ANY (wt.all_tags)
          AND NOT EXISTS (
            SELECT 1 FROM private.hype_man_picks_sent s
            WHERE s.user_id = p.id AND s.week_start = v_week
          )
        GROUP BY p.id, p.university_id
        ORDER BY p.id
        LIMIT 2000
      ),
      member_picks AS (
        SELECT bm.user_id, bm.university_id, picks.events
        FROM batch_members bm
        CROSS JOIN LATERAL (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', x.id,
              'title', x.title,
              'starts_at', x.starts_at,
              'starts_label', x.starts_label
            ) ORDER BY x.starts_at
          ) AS events
          FROM (
            SELECT we.id, we.title, we.starts_at, we.starts_label
            FROM week_events we
            WHERE we.tags && bm.interests
              AND we.created_by IS DISTINCT FROM bm.user_id
              AND private.event_audience_allows(bm.user_id, u.id, we.host_kind, we.created_by)
              AND NOT EXISTS (
                SELECT 1 FROM public.event_registrations er
                WHERE er.event_id = we.id AND er.user_id = bm.user_id
              )
              AND NOT private.is_blocked_between(bm.user_id, we.created_by)
            ORDER BY we.starts_at
            LIMIT 3
          ) x
        ) picks
        WHERE picks.events IS NOT NULL
      ),
      recorded AS (
        INSERT INTO private.hype_man_picks_sent (user_id, week_start, event_count)
        SELECT mp.user_id, v_week, jsonb_array_length(mp.events)
        FROM member_picks mp
        ON CONFLICT (user_id, week_start) DO NOTHING
        RETURNING user_id
      ),
      notified AS (
        INSERT INTO public.notifications (user_id, university_id, category, title, body, data)
        SELECT
          mp.user_id,
          mp.university_id,
          'hype_man'::public.notification_category,
          'HYPE MAN picks for your week',
          left(
            (mp.events -> 0 ->> 'title') || ' (' || (mp.events -> 0 ->> 'starts_label') || ')'
            || CASE jsonb_array_length(mp.events)
                 WHEN 1 THEN ' matches your interests.'
                 ELSE ' and ' || (jsonb_array_length(mp.events) - 1)::text || ' more '
                      || CASE WHEN jsonb_array_length(mp.events) = 2 THEN 'event' ELSE 'events' END
                      || ' match your interests this week.'
               END,
            500
          ),
          jsonb_build_object(
            'route', CASE WHEN jsonb_array_length(mp.events) = 1
                          THEN '/events/' || (mp.events -> 0 ->> 'id') ELSE '/events' END,
            'event_ids', (SELECT jsonb_agg(ev -> 'id') FROM jsonb_array_elements(mp.events) ev)
          )
        FROM recorded r
        JOIN member_picks mp ON mp.user_id = r.user_id
        WHERE NOT EXISTS (
          SELECT 1 FROM public.notification_preferences np
          WHERE np.user_id = mp.user_id
            AND np.category = 'hype_man'::public.notification_category
            AND NOT np.in_app_enabled
        )
        RETURNING 1
      )
      SELECT count(*)::integer INTO v_batch_sent FROM recorded;

      v_sent := v_sent + v_batch_sent;
      EXIT WHEN v_batch_sent = 0;
    END LOOP;

    DELETE FROM private.hype_man_picks_sent s WHERE s.week_start < v_week - 60;
  END LOOP;
  RETURN v_sent;
END;
$function$;

CREATE OR REPLACE FUNCTION private.push_process_tickets()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_req record;
  v_resp record;
  v_json jsonb;
  v_err text;
  v_n integer := 0;
  v_batch_n integer;
BEGIN
  FOR v_req IN
    SELECT o.request_id, min(o.sent_at) AS sent_at, array_agg(o.id) AS ids
    FROM private.push_outbox o
    WHERE o.status = 'sending' AND o.request_id IS NOT NULL
    GROUP BY o.request_id
  LOOP
    EXECUTE 'select status_code, content, timed_out, error_msg from net._http_response where id = $1'
      INTO v_resp USING v_req.request_id;
    IF v_resp IS NULL THEN
      IF v_req.sent_at < now() - interval '10 minutes' THEN
        PERFORM private.push_retry_or_fail(v_req.ids, 'no_response');
      END IF;
      CONTINUE;
    END IF;
    IF coalesce(v_resp.timed_out, false) OR v_resp.error_msg IS NOT NULL
       OR v_resp.status_code IS NULL OR v_resp.status_code = 429 OR v_resp.status_code >= 500 THEN
      PERFORM private.push_retry_or_fail(v_req.ids,
        coalesce('http_' || v_resp.status_code::text, left(v_resp.error_msg, 150), 'timeout'));
      CONTINUE;
    END IF;
    BEGIN
      v_json := v_resp.content::jsonb;
    EXCEPTION WHEN OTHERS THEN
      v_json := NULL;
    END;
    IF v_resp.status_code <> 200 OR v_json IS NULL OR jsonb_typeof(v_json -> 'data') <> 'array' THEN
      v_err := coalesce(v_json #>> '{errors,0,code}', 'http_' || v_resp.status_code::text);
      UPDATE private.push_outbox o
         SET status = 'failed', error = left(v_err, 200), finished_at = now()
       WHERE o.id = ANY (v_req.ids);
      v_n := v_n + coalesce(array_length(v_req.ids, 1), 0);
      CONTINUE;
    END IF;

    -- Set-based ticket processing (1 UPDATE per 100-message Expo batch instead of 100 UPDATEs).
    WITH tickets AS (
      SELECT (t.ord - 1)::integer AS pos, t.ticket
      FROM jsonb_array_elements(v_json -> 'data') WITH ORDINALITY AS t(ticket, ord)
    ),
    updated AS (
      UPDATE private.push_outbox o
         SET status = CASE
               WHEN tk.ticket IS NULL THEN 'failed'
               WHEN tk.ticket ->> 'status' = 'ok' THEN 'sent'
               ELSE 'failed'
             END,
             ticket_id = CASE
               WHEN tk.ticket ->> 'status' = 'ok' THEN left(tk.ticket ->> 'id', 100)
               ELSE o.ticket_id
             END,
             error = CASE
               WHEN tk.ticket IS NULL THEN 'missing_ticket'
               WHEN tk.ticket ->> 'status' = 'ok' THEN NULL
               ELSE left(coalesce(tk.ticket #>> '{details,error}', left(tk.ticket ->> 'message', 150), 'unknown_error'), 200)
             END,
             finished_at = CASE
               WHEN tk.ticket ->> 'status' = 'ok' THEN o.finished_at
               ELSE now()
             END
        FROM (SELECT unnest(v_req.ids) AS id) req_ids
        LEFT JOIN tickets tk ON tk.pos = (SELECT o2.batch_position FROM private.push_outbox o2 WHERE o2.id = req_ids.id)
       WHERE o.id = req_ids.id
      RETURNING o.id, o.token_id, o.error
    ),
    bad_tokens AS (
      SELECT DISTINCT u.token_id
      FROM updated u
      WHERE u.error = 'DeviceNotRegistered' AND u.token_id IS NOT NULL
    ),
    disabled_tokens AS (
      UPDATE public.push_tokens pt
         SET disabled_at = coalesce(pt.disabled_at, now()),
             disabled_reason = 'DeviceNotRegistered'
        FROM bad_tokens bt
       WHERE pt.id = bt.token_id
      RETURNING pt.id
    ),
    skipped_pending AS (
      UPDATE private.push_outbox po
         SET status = 'skipped', error = 'token_disabled', finished_at = now()
        FROM bad_tokens bt
       WHERE po.token_id = bt.token_id AND po.status = 'pending'
    )
    SELECT count(*)::integer INTO v_batch_n FROM updated;

    v_n := v_n + v_batch_n;
  END LOOP;
  RETURN v_n;
END;
$function$;

CREATE OR REPLACE FUNCTION private.push_process_receipts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_req record;
  v_resp record;
  v_json jsonb;
  v_n integer := 0;
  v_batch_n integer;
  v_row_ids bigint[];
  v_ids text[];
  v_request bigint;
BEGIN
  -- Answers to earlier receipt requests (set-based per 1,000-id Expo batch).
  FOR v_req IN
    SELECT o.receipt_request_id AS request_id, min(o.sent_at) AS sent_at
    FROM private.push_outbox o
    WHERE o.status = 'sent' AND o.receipt_request_id IS NOT NULL
    GROUP BY o.receipt_request_id
  LOOP
    EXECUTE 'select status_code, content from net._http_response where id = $1'
      INTO v_resp USING v_req.request_id;
    IF v_resp IS NULL OR v_resp.status_code IS DISTINCT FROM 200 THEN
      IF v_resp IS NOT NULL OR v_req.sent_at < now() - interval '1 hour' THEN
        UPDATE private.push_outbox o SET receipt_request_id = NULL
         WHERE o.receipt_request_id = v_req.request_id AND o.status = 'sent';
      END IF;
      CONTINUE;
    END IF;
    BEGIN
      v_json := v_resp.content::jsonb -> 'data';
    EXCEPTION WHEN OTHERS THEN
      v_json := NULL;
    END;

    WITH resolved AS (
      SELECT
        o.id,
        o.token_id,
        o.sent_at,
        CASE WHEN v_json IS NOT NULL THEN v_json -> o.ticket_id ELSE NULL END AS receipt
      FROM private.push_outbox o
      WHERE o.receipt_request_id = v_req.request_id AND o.status = 'sent'
    ),
    updated AS (
      UPDATE private.push_outbox o
         SET status = CASE
               WHEN r.receipt IS NULL THEN o.status
               WHEN r.receipt ->> 'status' = 'ok' THEN 'delivered'
               ELSE 'failed'
             END,
             receipt_request_id = CASE
               WHEN r.receipt IS NULL THEN NULL
               ELSE o.receipt_request_id
             END,
             finished_at = CASE
               WHEN r.receipt IS NULL THEN
                 CASE WHEN r.sent_at < now() - interval '24 hours' THEN now() ELSE o.finished_at END
               ELSE now()
             END,
             error = CASE
               WHEN r.receipt IS NULL THEN o.error
               WHEN r.receipt ->> 'status' = 'ok' THEN NULL
               ELSE left(coalesce(r.receipt #>> '{details,error}', left(r.receipt ->> 'message', 150), 'unknown_error'), 200)
             END
        FROM resolved r
       WHERE o.id = r.id
      RETURNING o.id, o.token_id, o.error, (r.receipt IS NOT NULL) AS had_receipt
    ),
    bad_tokens AS (
      SELECT DISTINCT u.token_id
      FROM updated u
      WHERE u.had_receipt AND u.error = 'DeviceNotRegistered' AND u.token_id IS NOT NULL
    ),
    disabled_tokens AS (
      UPDATE public.push_tokens pt
         SET disabled_at = coalesce(pt.disabled_at, now()),
             disabled_reason = 'DeviceNotRegistered'
        FROM bad_tokens bt
       WHERE pt.id = bt.token_id
      RETURNING pt.id
    ),
    skipped_pending AS (
      UPDATE private.push_outbox po
         SET status = 'skipped', error = 'token_disabled', finished_at = now()
        FROM bad_tokens bt
       WHERE po.token_id = bt.token_id AND po.status = 'pending'
    )
    SELECT count(*) FILTER (WHERE had_receipt)::integer INTO v_batch_n FROM updated;

    v_n := v_n + coalesce(v_batch_n, 0);
  END LOOP;

  -- New receipt requests: up to 25 batches x 1,000 IDs = 25,000 receipts/min (Expo's max is 1,000/req).
  FOR i IN 1..25 LOOP
    SELECT array_agg(x.id), array_agg(x.ticket_id)
      INTO v_row_ids, v_ids
    FROM (
      SELECT o.id, o.ticket_id
      FROM private.push_outbox o
      WHERE o.status = 'sent'
        AND o.receipt_request_id IS NULL
        AND o.finished_at IS NULL
        AND o.ticket_id IS NOT NULL
        AND o.sent_at < now() - interval '15 minutes'
      ORDER BY o.sent_at
      LIMIT 1000
    ) x;
    EXIT WHEN v_row_ids IS NULL;
    EXECUTE 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      INTO v_request
      USING 'https://exp.host/--/api/v2/push/getReceipts',
            jsonb_build_object('ids', to_jsonb(v_ids)),
            private.expo_push_headers();
    UPDATE private.push_outbox o
       SET receipt_request_id = v_request
     WHERE o.id = ANY (v_row_ids);
  END LOOP;
  RETURN v_n;
END;
$function$;

CREATE OR REPLACE FUNCTION private.dispatch_push()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_tickets integer;
  v_receipts integer;
  v_sent integer;
BEGIN
  IF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
    RETURN jsonb_build_object('skipped', 'pg_net is not installed');
  END IF;
  -- One dispatcher at a time.
  IF NOT pg_try_advisory_xact_lock(hashtext('get-active-push-dispatch')) THEN
    RETURN jsonb_build_object('skipped', 'another dispatch is running');
  END IF;
  v_tickets := private.push_process_tickets();
  v_receipts := private.push_process_receipts();
  v_sent := private.push_send_due();

  -- Bounded retention cleanup (5,000 rows/min) so large 30-day expiries never stall dispatch.
  DELETE FROM private.push_outbox o
   WHERE o.id IN (
     SELECT x.id FROM private.push_outbox x
     WHERE x.created_at < now() - interval '30 days'
     LIMIT 5000
   );
  DELETE FROM public.push_tokens t
   WHERE (t.disabled_at IS NOT NULL AND t.disabled_at < now() - interval '30 days')
      OR t.last_registered_at < now() - interval '270 days';
  RETURN jsonb_build_object('tickets', v_tickets, 'receipts', v_receipts, 'sent', v_sent);
END;
$function$;
