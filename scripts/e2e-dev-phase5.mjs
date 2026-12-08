// End-to-end check of Phase 5 (attendance: check-in areas, 50 m default and 30 m GPS
// rule, I'm Here for members and alumni, manual check-in with University Admin review,
// admin-only removal, visibility, attempt limits, required event location, and the
// pg_cron "I'm Here is open" job) against the DEV
// Supabase project through the real Auth and PostgREST APIs (publishable key only).
// Test users come from scripts/e2e-dev-phase4.sql (setup) and are deleted with its
// teardown. Usage: node --env-file=.env scripts/e2e-dev-phase5.mjs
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

const ana = await signIn('e2e-ana.csu@centralstate.edu');
const ben = await signIn('e2e-ben.csu@centralstate.edu');
const fay = await signIn('e2e-fay@centralstate.edu');
const dean = await signIn('e2e-dean@centralstate.edu'); // University Admin
const mo = await signIn('e2e-mo.csu@centralstate.edu');
const al = await signIn('e2e-al@example.com');

const CENTRE = { lat: 39.71, lon: -83.88 };
// 1 degree of latitude is about 111,195 m, so these land a known distance from CENTRE.
const north = (metres) => CENTRE.lat + metres / 111195;
const tryIn = async (who, eventId, lat, lon, acc = 10, mocked = false) => {
  const { data, error } = await who.client.rpc('check_in', {
    p_event_id: eventId,
    p_latitude: lat,
    p_longitude: lon,
    p_accuracy_m: acc,
    p_mocked: mocked,
  });
  if (error) return `error: ${error.message}`;
  return data[0]?.outcome;
};

const { data: me } = await fay.client.from('profiles').select('*').eq('id', fay.user.id).single();
const { data: ev, error: evErr } = await fay.client
  .from('events')
  .insert({
    university_id: me.university_id,
    created_by: fay.user.id,
    host_name: 'E2E Fay',
    title: 'E2E Check-in Night',
    description: 'Open gym night at Beacom Gym.',
    location_address: '1 Gym Road, Wilberforce, OH',
    category: 'sports',
    starts_at: new Date(Date.now() + 10 * 60000).toISOString(),
    ends_at: new Date(Date.now() + 2 * 3600000).toISOString(),
    location_name: 'Beacom Gym',
    status: 'published',
  })
  .select()
  .single();
const { error: noAddressErr } = await fay.client.from('events').insert({
  university_id: me.university_id,
  created_by: fay.user.id,
  host_name: 'E2E Fay',
  title: 'E2E No Address',
  description: 'Open gym night at Beacom Gym.',
  category: 'sports',
  starts_at: new Date(Date.now() + 3 * 86400000).toISOString(),
  ends_at: new Date(Date.now() + 3 * 86400000 + 3600000).toISOString(),
  location_name: 'Beacom Gym',
  status: 'published',
});
check(!!noAddressErr, 'an event can’t be published without an address', noAddressErr?.message);
const { error: noDescErr } = await fay.client.from('events').insert({
  university_id: me.university_id,
  created_by: fay.user.id,
  host_name: 'E2E Fay',
  title: 'E2E No Description',
  location_address: '1 Gym Road, Wilberforce, OH',
  category: 'sports',
  starts_at: new Date(Date.now() + 3 * 86400000).toISOString(),
  ends_at: new Date(Date.now() + 3 * 86400000 + 3600000).toISOString(),
  location_name: 'Beacom Gym',
  status: 'published',
});
check(!!noDescErr, 'an event can’t be published without a description', noDescErr?.message);
check(
  !evErr && ev?.status === 'published',
  'faculty publishes an event starting in 10 minutes',
  evErr?.message,
);

for (const who of [ana, ben, al]) {
  const { error } = await who.client
    .from('event_registrations')
    .insert({ event_id: ev.id, user_id: who.user.id, university_id: me.university_id });
  if (error) throw new Error(`register: ${error.message}`);
}

check(
  (await tryIn(ana, ev.id, CENTRE.lat, CENTRE.lon)) === 'no_check_in_area',
  'no I’m Here before the host sets an area',
);

const { error: studentFence } = await ana.client
  .from('event_geofences')
  .insert({ event_id: ev.id, latitude: CENTRE.lat, longitude: CENTRE.lon });
check(!!studentFence, 'students cannot set a check-in area', studentFence?.message);

const { error: fenceErr } = await fay.client.from('event_geofences').insert({
  event_id: ev.id,
  latitude: CENTRE.lat,
  longitude: CENTRE.lon,
  opens_minutes_before: 15,
});
check(!fenceErr, 'the host sets a check-in area without choosing a radius', fenceErr?.message);
const { data: fenceSeen } = await ben.client
  .from('event_geofences')
  .select('radius_m')
  .eq('event_id', ev.id);
check(fenceSeen?.[0]?.radius_m === 50, 'the default radius is 50 m (members can read the area)');

check(
  (await tryIn(mo, ev.id, CENTRE.lat, CENTRE.lon)) === 'not_registered',
  'I’m Going is required first',
);
check(
  (await tryIn(ana, ev.id, north(167), CENTRE.lon)) === 'outside_area',
  'outside (~167 m) is rejected',
);
check(
  (await tryIn(ana, ev.id, north(75), CENTRE.lon)) === 'outside_area',
  'between 50 m and the old 100 m is now rejected (~75 m)',
);
check(
  (await tryIn(ana, ev.id, north(51), CENTRE.lon)) === 'outside_area',
  'just past the edge (~51 m) is rejected',
);
check(
  (await tryIn(ana, ev.id, CENTRE.lat, CENTRE.lon, 250)) === 'low_accuracy',
  'poor GPS (±250 m) is rejected',
);
check(
  (await tryIn(ana, ev.id, CENTRE.lat, CENTRE.lon, 31)) === 'low_accuracy',
  'GPS worse than ±30 m is rejected (±31 m)',
);
check(
  (await tryIn(ana, ev.id, CENTRE.lat, CENTRE.lon, 5, true)) === 'mock_location',
  'mock locations are rejected',
);
check(
  (await tryIn(ana, ev.id, north(49), CENTRE.lon, 30)) === 'verified',
  'inside the edge (~49 m) with ±30 m GPS is verified',
);
check(
  (await tryIn(al, ev.id, north(20), CENTRE.lon, 10)) === 'verified',
  'alumni can check in at an event they can see',
);
check(
  (await tryIn(ana, ev.id, CENTRE.lat, CENTRE.lon)) === 'already_checked_in',
  'a second tap is not a second record',
);

const { error: directErr } = await ben.client.from('event_attendance').insert({
  event_id: ev.id,
  user_id: ben.user.id,
  university_id: me.university_id,
  distance_m: 0,
  accuracy_m: 1,
  radius_m: 50,
});
check(!!directErr, 'members cannot write attendance directly', directErr?.message);

const { data: anaRows } = await ana.client.from('event_attendance').select('*');
check(
  anaRows?.length === 1 &&
    anaRows[0].distance_m >= 48 &&
    anaRows[0].distance_m <= 50 &&
    anaRows[0].accuracy_m === 30 &&
    anaRows[0].method === 'geofence' &&
    !('latitude' in anaRows[0]),
  'the record keeps distance and accuracy, not coordinates',
);
const { data: anaNote } = await ana.client
  .from('notifications')
  .select('title')
  .eq('category', 'attendance');
check(
  anaNote?.some((n) => n.title.startsWith('You’re checked in')),
  'the member gets a confirmation',
);

// pg_cron: Ben (going, not checked in) is told I'm Here is open; Ana isn't.
let open = null;
for (let i = 0; i < 12 && !open; i += 1) {
  const { data } = await ben.client
    .from('notifications')
    .select('title')
    .eq('category', 'attendance')
    .maybeSingle();
  open = data;
  if (!open) await sleep(10000);
}
check(
  open?.title === 'I’m Here is open: E2E Check-in Night',
  'pg_cron tells going members I’m Here is open',
  open?.title,
);
const { data: anaOpen } = await ana.client
  .from('notifications')
  .select('title')
  .like('title', 'I’m Here is open%');
check(anaOpen?.length === 0, 'already checked-in members aren’t told');
const { data: alOpen } = await al.client
  .from('notifications')
  .select('title')
  .like('title', 'I’m Here is open%');
check(alOpen?.length === 0, 'alumni without check-in aren’t told');

const { data: backgroundTry } = await ben.client.rpc('check_in', {
  p_event_id: ev.id,
  p_latitude: 39.71005,
  p_longitude: -83.88005,
  p_accuracy_m: 6,
  p_mocked: false,
  p_source: 'background',
});
check(
  backgroundTry?.[0]?.outcome === 'verified',
  'a background (automatic) check-in goes through the same check',
);
const { data: benRow } = await ben.client.from('event_attendance').select('method');
check(benRow?.[0]?.method === 'background', 'the record says it was automatic');

const { data: benSees } = await ben.client.from('event_attendance').select('user_id');
check(
  benSees?.length === 1 && benSees[0].user_id === ben.user.id,
  'members see only their own attendance',
);
const { data: faySees } = await fay.client
  .from('event_attendance')
  .select('user_id, attendee:profiles!event_attendance_user_id_fkey(display_name)')
  .eq('event_id', ev.id);
check(
  faySees?.length === 3 && faySees.every((r) => r.attendee?.display_name),
  'the host sees both check-ins with names',
);
const { data: moSees } = await mo.client.from('event_attendance').select('id');
check(moSees?.length === 0, 'other members see none');

const anaAtt = anaRows[0].id;
const { error: fayRevoke } = await fay.client.rpc('revoke_attendance', {
  p_attendance_id: anaAtt,
  p_reason: 'Test',
});
check(!!fayRevoke, 'hosts cannot void a check-in', fayRevoke?.message);
const { error: deanRevoke } = await dean.client.rpc('revoke_attendance', {
  p_attendance_id: anaAtt,
  p_reason: 'E2E: checked in for a friend',
});
check(!deanRevoke, 'a University Admin voids a check-in', deanRevoke?.message);
const { data: anaAfter } = await ana.client
  .from('event_attendance')
  .select('status, revoke_reason');
check(
  anaAfter?.[0]?.status === 'revoked',
  'the member sees it was removed',
  anaAfter?.[0]?.revoke_reason,
);
check(
  (await tryIn(ana, ev.id, CENTRE.lat, CENTRE.lon)) === 'revoked',
  'a voided check-in can’t be redone',
);
const { error: aliBefore } = await al.client.rpc('revoke_attendance', {
  p_attendance_id: anaAtt,
  p_reason: 'Test',
});
check(!!aliBefore, 'members and alumni can’t void a check-in', aliBefore?.message);

// Attempt limit: Mo registers, then 10 tries from far away pause I'm Here.
await mo.client
  .from('event_registrations')
  .insert({ event_id: ev.id, user_id: mo.user.id, university_id: me.university_id });
for (let i = 0; i < 10; i += 1) await tryIn(mo, ev.id, 39.72, CENTRE.lon);
check(
  (await tryIn(mo, ev.id, CENTRE.lat, CENTRE.lon)) === 'rate_limited',
  'after 10 tries in 10 minutes I’m Here pauses',
);

// Manual check-in (no GPS): hosts can't do it for anyone; the member sends a request
// and a University Admin decides. Mo's check-in tries are paused above, which must not
// block this route.
const manual = (who, extra = {}) =>
  who.client.rpc('manual_check_in', {
    p_event_id: ev.id,
    p_full_name: 'Mo Promoter',
    p_class_year: 2028,
    p_student_email: 'e2e-mo.csu@centralstate.edu',
    p_reason: 'no_gps_signal',
    ...extra,
  });
const manualOutcome = async (who, extra) => {
  const { data, error } = await manual(who, extra);
  return error ? `error: ${error.message}` : data[0]?.outcome;
};
check(
  (await manualOutcome(mo, { p_student_email: 'someone.else@gmail.com' })) === 'invalid_email',
  'manual form: an email that breaks the school rule is refused',
);
check(
  (await manualOutcome(mo, { p_student_email: 'e2e-ben.csu@centralstate.edu' })) ===
    'email_mismatch',
  'manual form: the email must be the member’s own account email',
);
check(
  (await manualOutcome(mo, { p_full_name: 'Mo' })) === 'invalid_name',
  'manual form: a first and last name are required',
);
check(
  (await manualOutcome(mo, { p_class_year: 1800 })) === 'invalid_year',
  'manual form: the class year must be sensible',
);
const hostManual = await manualOutcome(fay);
check(
  hostManual !== 'requested' && hostManual !== 'verified',
  'a host can’t make a check-in for themselves or anyone else here',
  hostManual,
);
check((await manualOutcome(mo)) === 'requested', 'manual check-in is sent for review');
check((await manualOutcome(mo)) === 'already_requested', 'a second request isn’t a second record');
const { data: moPending } = await mo.client
  .from('event_attendance')
  .select('id, status, method, distance_m, accuracy_m')
  .eq('event_id', ev.id);
check(
  moPending?.length === 1 &&
    moPending[0].status === 'pending' &&
    moPending[0].method === 'manual' &&
    moPending[0].distance_m === null,
  'it is stored as pending and unverified, with no location',
);
const { data: fayFlag } = await fay.client
  .from('event_attendance')
  .select('status, method')
  .eq('event_id', ev.id)
  .eq('user_id', mo.user.id);
check(
  fayFlag?.[0]?.status === 'pending' && fayFlag[0].method === 'manual',
  'the host sees it flagged as pending manual',
);
const pendingId = moPending[0].id;
const { error: hostReview } = await fay.client.rpc('review_manual_attendance', {
  p_attendance_id: pendingId,
  p_approve: true,
});
check(!!hostReview, 'a host can’t approve a manual check-in', hostReview?.message);
const { error: selfReview } = await mo.client.rpc('review_manual_attendance', {
  p_attendance_id: pendingId,
  p_approve: true,
});
check(!!selfReview, 'a member can’t approve their own request', selfReview?.message);
const { data: hostPendingList, error: hostListErr } = await fay.client.rpc(
  'list_pending_manual_attendance',
);
check(
  !!hostListErr || (hostPendingList ?? []).length === 0,
  'hosts can’t list the review queue',
  hostListErr?.message,
);
const { data: deanList } = await dean.client.rpc('list_pending_manual_attendance');
check(
  deanList?.some((r) => r.attendance_id === pendingId && r.student_email) === true,
  'the University Admin sees the request with the typed details',
);
const { error: approveErr } = await dean.client.rpc('review_manual_attendance', {
  p_attendance_id: pendingId,
  p_approve: true,
});
check(!approveErr, 'a University Admin approves it', approveErr?.message);
const { data: moApproved } = await mo.client.from('event_attendance').select('status, method');
check(
  moApproved?.[0]?.status === 'verified' && moApproved[0].method === 'manual',
  'approved: it counts, and still says it was manual',
);

// An Active Alum sends a request, the admin rejects it with a reason, and it can't be redone.
const ari = await signIn('e2e-ari@example.com');
await ari.client
  .from('event_registrations')
  .insert({ event_id: ev.id, user_id: ari.user.id, university_id: me.university_id });
const ariManual = (extra = {}) =>
  manualOutcome(ari, {
    p_full_name: 'Ari Alumni',
    p_class_year: 2012,
    p_student_email: 'e2e-ari.csu@centralstate.edu',
    ...extra,
  });
check((await ariManual()) === 'requested', 'an Active Alum can also send a manual check-in');
const { data: ariRow } = await ari.client.from('event_attendance').select('id');
const { error: noReason } = await dean.client.rpc('review_manual_attendance', {
  p_attendance_id: ariRow[0].id,
  p_approve: false,
});
check(!!noReason, 'rejecting needs a reason', noReason?.message);
const { error: rejectErr } = await dean.client.rpc('review_manual_attendance', {
  p_attendance_id: ariRow[0].id,
  p_approve: false,
  p_note: 'E2E: not at the event',
});
check(!rejectErr, 'a University Admin rejects it with a reason', rejectErr?.message);
const { data: ariAfter } = await ari.client
  .from('event_attendance')
  .select('status, revoke_reason');
check(
  ariAfter?.[0]?.status === 'revoked' && ariAfter[0].revoke_reason === 'E2E: not at the event',
  'the member sees it was rejected and why',
);
check((await ariManual()) === 'revoked', 'a rejected request can’t be sent again');

const { data: auditRows } = await dean.client
  .from('audit_log')
  .select('action')
  .like('action', 'attendance.%');
check(
  (auditRows ?? []).some((r) => r.action === 'attendance.manual_approved') &&
    (auditRows ?? []).some((r) => r.action === 'attendance.revoked'),
  'approvals and removals are in the audit log',
  JSON.stringify([...new Set((auditRows ?? []).map((r) => r.action))]),
);

const anon = createClient(url, key, { auth: { persistSession: false } });
const { error: anonErr } = await anon.rpc('check_in', {
  p_event_id: ev.id,
  p_latitude: CENTRE.lat,
  p_longitude: CENTRE.lon,
  p_accuracy_m: 5,
  p_mocked: false,
});
check(!!anonErr, 'signed-out callers cannot use check_in', anonErr?.message);

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
