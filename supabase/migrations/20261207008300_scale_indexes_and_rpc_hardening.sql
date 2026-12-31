-- Scale for 20k+ users (F-22 RPC hardening + busiest-screen, push, and HYPE MAN indexes):
-- 1) Convert 15 RLS-covered RPCs from SECURITY DEFINER to SECURITY INVOKER.
--    All 15 already have SET search_path = '', REVOKE ALL FROM PUBLIC/anon, and GRANT EXECUTE TO authenticated.
-- 2) Add targeted partial/composite indexes for push_outbox, hype_man_requests, events, posts,
--    notifications, event_registrations, profiles, and hype_man_picks_sent.

ALTER FUNCTION public.alumni_hub() SECURITY INVOKER;
ALTER FUNCTION public.my_account_standing() SECURITY INVOKER;
ALTER FUNCTION public.my_organization_limits() SECURITY INVOKER;
ALTER FUNCTION public.my_organizations() SECURITY INVOKER;
ALTER FUNCTION public.my_permissions() SECURITY INVOKER;
ALTER FUNCTION public.my_roles() SECURITY INVOKER;
ALTER FUNCTION public.organization_officer_limit(uuid) SECURITY INVOKER;
ALTER FUNCTION public.organization_officers(uuid) SECURITY INVOKER;
ALTER FUNCTION public.resolve_report(uuid, text, text) SECURITY INVOKER;
ALTER FUNCTION public.unregister_push_token(text) SECURITY INVOKER;
ALTER FUNCTION public.yard_browse(text, public.yard_exchange_type, public.yard_listing_kind, uuid, text, integer, integer) SECURITY INVOKER;
ALTER FUNCTION public.yard_listing_bids(uuid) SECURITY INVOKER;
ALTER FUNCTION public.yard_listing_offers(uuid) SECURITY INVOKER;
ALTER FUNCTION public.yard_my_activity() SECURITY INVOKER;
ALTER FUNCTION public.yard_offer(uuid) SECURITY INVOKER;

-- Push outbox priority dequeue (eliminates sorting all pending rows 50x/min)
CREATE INDEX IF NOT EXISTS push_outbox_due_priority_idx
  ON private.push_outbox (
    (CASE WHEN category IN ('event_reminders', 'attendance') THEN 0 ELSE 1 END),
    not_before,
    id
  )
  WHERE status = 'pending';

-- Push outbox 30-day retention cleanup
CREATE INDEX IF NOT EXISTS push_outbox_created_at_idx
  ON private.push_outbox (created_at);

-- Push outbox receipt lookup by ticket_id
CREATE INDEX IF NOT EXISTS push_outbox_sent_ticket_idx
  ON private.push_outbox (ticket_id)
  WHERE status = 'sent' AND ticket_id IS NOT NULL;

-- HYPE MAN picks 60-day retention cleanup
CREATE INDEX IF NOT EXISTS hype_man_picks_sent_week_idx
  ON private.hype_man_picks_sent (week_start);

-- HYPE MAN rate-limit & circuit-breaker counts (eliminates full seq scan on global 24h count)
CREATE INDEX IF NOT EXISTS hype_man_requests_global_active_idx
  ON public.hype_man_requests (created_at DESC)
  WHERE status <> 'failed';

CREATE INDEX IF NOT EXISTS hype_man_requests_uni_active_idx
  ON public.hype_man_requests (university_id, created_at DESC)
  WHERE status <> 'failed';

CREATE INDEX IF NOT EXISTS hype_man_requests_user_active_idx
  ON public.hype_man_requests (user_id, created_at DESC)
  WHERE status <> 'failed';

-- Busiest screens: events discovery, search, recommendations, and HYPE MAN event context
CREATE INDEX IF NOT EXISTS events_published_uni_ends_idx
  ON public.events (university_id, ends_at, starts_at)
  WHERE status = 'published';

CREATE INDEX IF NOT EXISTS events_published_uni_cat_idx
  ON public.events (university_id, category, starts_at)
  WHERE status = 'published';

-- HYPE MAN popular events 48h registration signal
CREATE INDEX IF NOT EXISTS event_registrations_event_created_idx
  ON public.event_registrations (event_id, created_at DESC);

-- Busiest screens: campus feed (published, non-under-review posts)
CREATE INDEX IF NOT EXISTS posts_feed_active_idx
  ON public.posts (university_id, created_at DESC)
  WHERE moderation_status = 'published' AND under_review_at IS NULL;

-- Busiest screens: notifications unread count & latest unread banner check
CREATE INDEX IF NOT EXISTS notifications_user_unread_created_idx
  ON public.notifications (user_id, created_at DESC)
  WHERE read_at IS NULL;

-- Batching: verified members per university for send_hype_man_picks
CREATE INDEX IF NOT EXISTS profiles_uni_verified_idx
  ON public.profiles (university_id, id)
  WHERE verification_status = 'verified';
