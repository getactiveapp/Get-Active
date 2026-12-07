// End-to-end check of Phase 5 (attendance: check-in areas, I'm Here, visibility,
// voiding, attempt limits and the pg_cron "I'm Here is open" job) against the DEV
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
    category: 'sports',
    starts_at: new Date(Date.now() + 10 * 60000).toISOString(),
    ends_at: new Date(Date.now() + 2 * 3600000).toISOString(),
    location_name: 'Beacom Gym',
    status: 'published',
  })
  .select()
  .single();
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
  radius_m: 100,
  opens_minutes_before: 15,
});
check(!fenceErr, 'the host sets a 100 m check-in area', fenceErr?.message);
const { data: fenceSeen } = await ben.client
  .from('event_geofences')
  .select('radius_m')
  .eq('event_id', ev.id);
check(fenceSeen?.[0]?.radius_m === 100, 'members can read the area (venue, not a person)');

check(
  (await tryIn(mo, ev.id, CENTRE.lat, CENTRE.lon)) === 'not_registered',
  'I’m Going is required first',
);
check(
  (await tryIn(al, ev.id, CENTRE.lat, CENTRE.lon)) === 'not_allowed',
  'alumni can’t check in by default',
);
check(
  (await tryIn(ana, ev.id, 39.7115, CENTRE.lon)) === 'outside_area',
  'outside (~167 m) is rejected',
);
check(
  (await tryIn(ana, ev.id, 39.7109083, CENTRE.lon)) === 'outside_area',
  'just past the edge (~101 m) is rejected',
);
check(
  (await tryIn(ana, ev.id, CENTRE.lat, CENTRE.lon, 250)) === 'low_accuracy',
  'poor GPS (±250 m) is rejected',
);
check(
  (await tryIn(ana, ev.id, CENTRE.lat, CENTRE.lon, 5, true)) === 'mock_location',
  'mock locations are rejected',
);
check(
  (await tryIn(ana, ev.id, 39.7108903, CENTRE.lon, 20)) === 'verified',
  'inside the edge (~99 m) is verified',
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
  radius_m: 100,
});
check(!!directErr, 'members cannot write attendance directly', directErr?.message);

const { data: anaRows } = await ana.client.from('event_attendance').select('*');
check(
  anaRows?.length === 1 &&
    anaRows[0].distance_m === 99 &&
    anaRows[0].accuracy_m === 20 &&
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

check(
  (await tryIn(ben, ev.id, 39.71005, -83.88005, 6)) === 'verified',
  'a second member checks in',
);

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
  faySees?.length === 2 && faySees.every((r) => r.attendee?.display_name),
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

// Attempt limit: Mo registers, then 10 tries from far away pause I'm Here.
await mo.client
  .from('event_registrations')
  .insert({ event_id: ev.id, user_id: mo.user.id, university_id: me.university_id });
for (let i = 0; i < 10; i += 1) await tryIn(mo, ev.id, 39.72, CENTRE.lon);
check(
  (await tryIn(mo, ev.id, CENTRE.lat, CENTRE.lon)) === 'rate_limited',
  'after 10 tries in 10 minutes I’m Here pauses',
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
