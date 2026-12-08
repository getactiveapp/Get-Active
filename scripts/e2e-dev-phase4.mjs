// End-to-end check of Phase 4 (events) against the DEV Supabase project through
// the real Auth, PostgREST and Storage APIs (publishable key only), including the
// pg_cron reminder job. Test users are created and deleted by SQL around this
// script; see docs/EVENTS.md. Usage: node --env-file=.env scripts/e2e-dev-phase4.mjs
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) throw new Error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY');
if (!url.includes('vewkyqyamwawyxflxiln'))
  throw new Error('Refusing to run against anything but DEV');

const PASSWORD = 'E2eTestPass2026';
const results = [];
const check = (ok, label, detail = '') => {
  results.push({ ok, label });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function signIn(email) {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign-in ${email}: ${error.message}`);
  return { client, user: data.user };
}

// 1x1 JPEG
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
  'base64',
);

const ana = await signIn('e2e-ana.csu@centralstate.edu');
const ben = await signIn('e2e-ben.csu@centralstate.edu');
const fay = await signIn('e2e-fay@centralstate.edu');
const dean = await signIn('e2e-dean@centralstate.edu');
const mo = await signIn('e2e-mo.csu@centralstate.edu');
const al = await signIn('e2e-al@example.com');
const ari = await signIn('e2e-ari@example.com');
const { data: me } = await fay.client.from('profiles').select('*').eq('id', fay.user.id).single();
const uni = me.university_id;
const inHours = (h) => new Date(Date.now() + h * 3600000).toISOString();

await ana.client
  .from('profile_interests')
  .insert({ user_id: ana.user.id, interest_key: 'basketball' });

// Creating
const base = {
  university_id: uni,
  title: 'E2E Hoops Night',
  description: 'Pickup basketball.',
  category: 'sports',
  tags: ['basketball'],
  starts_at: inHours(48),
  ends_at: inHours(50),
  location_name: 'Beacom Gym',
  location_address: '1 Gym Road, Wilberforce, OH',
};
const { error: studentCreate } = await ana.client
  .from('events')
  .insert({ ...base, created_by: ana.user.id });
check(Boolean(studentCreate), 'students cannot create events', studentCreate?.message);

const { data: draft, error: draftErr } = await fay.client
  .from('events')
  .insert({ ...base, created_by: fay.user.id, capacity: 1, going_count: 99 })
  .select('*')
  .single();
check(
  !draftErr && draft.status === 'draft' && draft.going_count === 0 && draft.host_name === 'E2E Fay',
  'faculty creates a draft (organizer and count set by the database)',
  draftErr?.message,
);
const { data: hidden } = await ana.client.from('events').select('id').eq('id', draft.id);
check(hidden?.length === 0, 'drafts are hidden from students');
const { data: published, error: pubErr } = await fay.client
  .from('events')
  .update({ status: 'published' })
  .eq('id', draft.id)
  .select('*')
  .single();
check(!pubErr && published.published_at, 'creator publishes', pubErr?.message);
check(
  published?.host_kind === 'university',
  'faculty events are school events',
  published?.host_kind,
);

// Ticket links (no in-app payments)
const { error: httpErr } = await fay.client
  .from('events')
  .update({ ticket_url: 'http://www.eventbrite.com/e/e2e-hoops' })
  .eq('id', draft.id);
check(
  /https:\/\//.test(httpErr?.message ?? ''),
  'non-https ticket links are refused',
  httpErr?.message,
);
const { data: ticketed, error: ticketErr } = await fay.client
  .from('events')
  .update({ ticket_url: ' https://www.eventbrite.com/e/e2e-hoops ' })
  .eq('id', draft.id)
  .select('ticket_url')
  .single();
check(
  !ticketErr && ticketed.ticket_url === 'https://www.eventbrite.com/e/e2e-hoops',
  'hosts add an https ticket link',
  ticketErr?.message,
);

// Member event (Active Member) and the alumni rule
const { data: party, error: partyErr } = await mo.client
  .from('events')
  .insert({
    ...base,
    created_by: mo.user.id,
    title: 'E2E Promoter Party',
    category: 'lifestyle',
    tags: [],
    status: 'published',
    host_kind: 'university',
    ticket_url: 'https://posh.vip/e/e2e-party',
  })
  .select('*')
  .single();
check(
  !partyErr && party.host_kind === 'member',
  'Active Member events are member events (can’t claim school)',
  partyErr?.message ?? party?.host_kind,
);
const { data: alEvents } = await al.client.from('events').select('id');
check(
  alEvents?.some((e) => e.id === draft.id) && !alEvents.some((e) => e.id === party?.id),
  'alumni see the faculty event but not the Active Member event',
);
const { data: alSearch } = await al.client.rpc('search_events', { p_query: 'e2e' });
check(
  alSearch?.some((e) => e.id === draft.id) && !alSearch.some((e) => e.id === party?.id),
  'alumni search follows the rule',
);
const { data: alCampus } = await al.client.rpc('search_campus', { p_query: 'promoter party' });
check(!alCampus?.some((r) => r.kind === 'event'), 'alumni campus search skips member events');
const { error: alRsvp } = await al.client
  .from('event_registrations')
  .insert({ event_id: party?.id, user_id: al.user.id, university_id: uni });
check(
  /not found/i.test(alRsvp?.message ?? ''),
  'alumni can’t RSVP to member events',
  alRsvp?.message,
);
// Active Alum events are school events (1700): regular alumni see them.
const { data: reunion, error: reunionErr } = await ari.client
  .from('events')
  .insert({
    ...base,
    created_by: ari.user.id,
    title: 'E2E Alumni Reunion',
    category: 'community',
    tags: [],
    status: 'published',
  })
  .select('*')
  .single();
check(
  !reunionErr && reunion.host_kind === 'university',
  'Active Alum events are school events',
  reunionErr?.message ?? reunion?.host_kind,
);
const { data: alReunion } = await al.client.rpc('search_events', { p_query: 'reunion' });
check(
  alReunion?.some((e) => e.id === reunion?.id),
  'alumni find the Active Alum event',
);
const { data: alReunionCampus } = await al.client.rpc('search_campus', { p_query: 'reunion' });
check(
  alReunionCampus?.some((r) => r.kind === 'event' && r.id === reunion?.id),
  'alumni campus search lists the Active Alum event',
);
const { error: alReunionRsvp } = await al.client
  .from('event_registrations')
  .insert({ event_id: reunion?.id, user_id: al.user.id, university_id: uni });
check(!alReunionRsvp, 'alumni RSVP to the Active Alum event', alReunionRsvp?.message);
const { data: ariParty } = await ari.client.from('events').select('id').eq('id', party?.id);
check(ariParty?.length === 0, 'Active Alum still don’t see Active Member events');

const { data: anaParty } = await ana.client.from('events').select('ticket_url').eq('id', party?.id);
check(
  anaParty?.[0]?.ticket_url === 'https://posh.vip/e/e2e-party',
  'students see the member event and its ticket link',
);

// Reminder times
const { data: times, error: timesErr } = await ana.client
  .from('event_reminder_preferences')
  .upsert({ user_id: ana.user.id, minutes_before: [15, 60, 1440, 60] })
  .select('minutes_before')
  .single();
check(
  !timesErr && JSON.stringify(times.minutes_before) === '[1440,60,15]',
  'members choose several reminder times',
  timesErr?.message ?? JSON.stringify(times?.minutes_before),
);
const { error: badTimes } = await ana.client
  .from('event_reminder_preferences')
  .update({ minutes_before: [30] })
  .eq('user_id', ana.user.id);
check(Boolean(badTimes), 'only offered reminder times are accepted', badTimes?.message);
const { error: lockedPref } = await ana.client
  .from('notification_preferences')
  .upsert({ user_id: ana.user.id, category: 'event_reminders', in_app_enabled: false });
check(Boolean(lockedPref), 'event reminders can’t be switched off', lockedPref?.message);

// Cover image
const imagePath = `${uni}/${draft.id}/cover.jpg`;
const { error: upErr } = await fay.client.storage
  .from('event-images')
  .upload(imagePath, JPEG, { contentType: 'image/jpeg' });
check(!upErr, 'creator uploads a cover image', upErr?.message);
const { error: pathErr } = await fay.client
  .from('events')
  .update({ image_path: imagePath })
  .eq('id', draft.id);
check(!pathErr, 'image_path saved', pathErr?.message);
const { error: evilUp } = await ana.client.storage
  .from('event-images')
  .upload(`${uni}/${draft.id}/evil.jpg`, JPEG, { contentType: 'image/jpeg' });
check(Boolean(evilUp), 'students cannot upload to someone else’s event', evilUp?.message);
const { data: signed } = await ana.client.storage
  .from('event-images')
  .createSignedUrl(imagePath, 60);
const imageRes = signed ? await fetch(signed.signedUrl) : null;
check(imageRes?.status === 200, 'members view the cover via signed URL', String(imageRes?.status));

// Discovery
const { data: found } = await ana.client.rpc('search_events', { p_query: 'hoops' });
check(
  found?.some((e) => e.id === draft.id),
  'search finds the event',
);
const { data: filtered } = await ana.client.rpc('search_events', { p_category: 'arts' });
check(!filtered?.some((e) => e.id === draft.id), 'category filter excludes it');
const { data: recs } = await ana.client.rpc('recommended_events', { p_limit: 10 });
check(
  recs?.some((e) => e.id === draft.id),
  'recommended from interests',
);
const { data: campus } = await ana.client.rpc('search_campus', { p_query: 'hoops' });
check(
  campus?.some((r) => r.kind === 'event' && r.id === draft.id),
  'campus search lists the event',
);

// Registration
const { error: regErr } = await ana.client
  .from('event_registrations')
  .insert({ event_id: draft.id, user_id: ana.user.id, university_id: uni });
check(!regErr, 'student taps I’m Going', regErr?.message);
const { error: dupErr } = await ana.client
  .from('event_registrations')
  .insert({ event_id: draft.id, user_id: ana.user.id, university_id: uni });
check(dupErr?.code === '23505', 'double RSVP is a duplicate', dupErr?.code);
const { error: fullErr } = await ben.client
  .from('event_registrations')
  .insert({ event_id: draft.id, user_id: ben.user.id, university_id: uni });
check(/full/.test(fullErr?.message ?? ''), 'capacity enforced', fullErr?.message);
const { data: counted } = await ben.client
  .from('events')
  .select('going_count')
  .eq('id', draft.id)
  .single();
check(counted?.going_count === 1, 'going count visible to others', String(counted?.going_count));
const { data: benSees } = await ben.client.from('event_registrations').select('user_id');
check(benSees?.length === 0, 'members can’t see who else registered');
const { data: faySees } = await fay.client
  .from('event_registrations')
  .select('user_id')
  .eq('event_id', draft.id);
check(faySees?.length === 1, 'hosts see their registrations');

// Change notification
await fay.client
  .from('events')
  .update({ location_name: 'Student Center Ballroom' })
  .eq('id', draft.id);
const { data: changed } = await ana.client
  .from('notifications')
  .select('title, body, data')
  .eq('category', 'event_changes');
check(
  changed?.length === 1 &&
    changed[0].body.includes('Ballroom') &&
    changed[0].data.route === `/events/${draft.id}`,
  'registrants get an event-change notification',
);

// Reminder via the real pg_cron job (runs every minute).
const startsSoon = new Date(Date.now() + 30 * 60000).toISOString();
await fay.client
  .from('events')
  .update({ starts_at: startsSoon, ends_at: inHours(3) })
  .eq('id', draft.id);
let reminder = null;
for (let i = 0; i < 40 && !reminder; i += 1) {
  const { data } = await ana.client
    .from('notifications')
    .select('title')
    .eq('category', 'event_reminders')
    .maybeSingle();
  reminder = data;
  if (!reminder) await sleep(10000);
}
check(
  reminder?.title === 'Starting soon: E2E Hoops Night',
  'pg_cron sends one reminder after a reschedule (1 day and 1 hour were both due)',
  reminder?.title,
);
await sleep(75000); // at least one more cron run
const { data: reminderRows } = await ana.client
  .from('notifications')
  .select('title, created_at')
  .eq('category', 'event_reminders');
check(
  reminderRows?.length === 1,
  'the next cron runs send no duplicate',
  JSON.stringify(reminderRows),
);

// At-start notice fires even with no early reminders chosen.
await ana.client
  .from('event_reminder_preferences')
  .update({ minutes_before: [] })
  .eq('user_id', ana.user.id);
await fay.client
  .from('events')
  .update({ starts_at: new Date(Date.now() + 60000).toISOString(), ends_at: inHours(3) })
  .eq('id', draft.id);
let starting = null;
for (let i = 0; i < 24 && !starting; i += 1) {
  const { data } = await ana.client
    .from('notifications')
    .select('title')
    .eq('title', 'E2E Hoops Night is starting')
    .maybeSingle();
  starting = data;
  if (!starting) await sleep(10000);
}
check(Boolean(starting), 'pg_cron sends the at-start notice (always on)');
const { count: earlyCount } = await ana.client
  .from('notifications')
  .select('id', { count: 'exact', head: true })
  .like('title', 'Starting soon%');
check(earlyCount === 1, 'no early reminder once they chose none', String(earlyCount));

// Un-going, re-going, cancellation
const { error: unErr } = await ana.client
  .from('event_registrations')
  .delete()
  .eq('event_id', draft.id)
  .eq('user_id', ana.user.id);
const { data: after } = await ana.client
  .from('events')
  .select('going_count')
  .eq('id', draft.id)
  .single();
check(!unErr && after?.going_count === 0, 'cancelling an RSVP frees the spot');
await ana.client
  .from('event_registrations')
  .insert({ event_id: draft.id, user_id: ana.user.id, university_id: uni });
const { error: cancelErr } = await fay.client
  .from('events')
  .update({ status: 'cancelled', cancellation_reason: 'Gym flooded.' })
  .eq('id', draft.id);
check(!cancelErr, 'host cancels', cancelErr?.message);
const { data: cancelled } = await ana.client
  .from('notifications')
  .select('body')
  .eq('title', 'Event cancelled');
check(cancelled?.[0]?.body.includes('Gym flooded.'), 'registrants are told it was cancelled');
const { data: gone } = await ben.client.rpc('search_events', { p_query: 'hoops' });
check(!gone?.some((e) => e.id === draft.id), 'cancelled events leave discovery');

// Admin moderation
const { data: other } = await fay.client
  .from('events')
  .insert({ ...base, created_by: fay.user.id, title: 'E2E Other', status: 'published' })
  .select('id')
  .single();
const { error: alSchoolRsvp } = await al.client
  .from('event_registrations')
  .insert({ event_id: other.id, user_id: al.user.id, university_id: uni });
check(!alSchoolRsvp, 'alumni RSVP to school events', alSchoolRsvp?.message);
const { error: delErr } = await fay.client.from('events').delete().eq('id', other.id).select();
const { data: stillThere } = await fay.client.from('events').select('id').eq('id', other.id);
check(!delErr && stillThere?.length === 1, 'hosts can’t delete a published event');
const { data: removed, error: adminDelErr } = await dean.client
  .from('events')
  .delete()
  .eq('id', other.id)
  .select('id');
check(!adminDelErr && removed?.length === 1, 'University Admin removes it', adminDelErr?.message);

// Cleanup the uploaded image through the Storage API.
const { error: rmErr } = await fay.client.storage.from('event-images').remove([imagePath]);
check(!rmErr, 'host removes the cover image', rmErr?.message);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
