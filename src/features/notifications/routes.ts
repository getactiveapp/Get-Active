import type { Href } from 'expo-router';

import type { Json } from '@/types/database';

/** In-app destinations a notification may open. Anything else is ignored. */
const ALLOWED_ROUTES = [
  '/',
  '/dashboard',
  '/profile',
  '/active-member',
  '/alumni/active-alum',
  '/review-accounts',
  '/review-applications',
  '/review-manual-check-ins',
  '/review-organization-contacts',
  '/review-reports',
  '/admin/post-review',
  '/notification-settings',
  '/notifications',
  '/attendance',
  '/friend-finder',
  '/yard/mine',
  '/yard/review',
  '/events',
  '/announcements',
] as const;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const EVENT_ROUTE = new RegExp(`^/events/${UUID}$`);
const ORGANIZATION_ROUTE = new RegExp(`^/organizations/${UUID}$`);
const POST_ROUTE = new RegExp(`^/posts/${UUID}$`);
const YARD_LISTING_ROUTE = new RegExp(`^/yard/${UUID}$`);
const YARD_OFFER_ROUTE = new RegExp(`^/yard/offers/${UUID}$`);
const ANNOUNCEMENT_ROUTE = new RegExp(`^/announcements/${UUID}$`);

export function notificationHref(data: Json): Href | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const route = data.route;
  if (typeof route !== 'string') return null;
  if ((ALLOWED_ROUTES as readonly string[]).includes(route)) return route as Href;
  // Event notifications (reminders, changes) open that event.
  if (EVENT_ROUTE.test(route)) return route as Href;
  // Organization notices (new posts, officer added, suspension) open the organization.
  if (ORGANIZATION_ROUTE.test(route)) return route as Href;
  // Shared posts open the post.
  if (POST_ROUTE.test(route)) return route as Href;
  // The Yard: a listing, or an offer / meetup.
  if (YARD_LISTING_ROUTE.test(route) || YARD_OFFER_ROUTE.test(route)) return route as Href;
  // University announcements open the announcement.
  if (ANNOUNCEMENT_ROUTE.test(route)) return route as Href;
  return null;
}
