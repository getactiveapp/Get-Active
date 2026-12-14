// End-to-end check of Phase 12 (notifications & engagement) against the DEV Supabase project, with
// each member's own JWT so RLS and the RPCs' permission checks apply. The push check really goes
// through the Expo push service: the e2e "phone" token is well-formed but belongs to no device, so
// Expo must answer with an error that the dispatcher records (and the token gets turned off).
// Setup and teardown SQL: scripts/e2e-dev-phase12.sql.
//   node --env-file=.env scripts/e2e-dev-phase12.mjs
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) throw new Error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY');
if (!url.includes('vewkyqyamwawyxflxiln'))
  throw new Error('Refusing to run against anything but DEV');

const PASSWORD = 'E2eTestPass2026';
const results = [];
const check = (ok, label, detail = '') => {
  results.push({ ok: Boolean(ok), label });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
};
const denied = (r) => Boolean(r.error);
const inHours = (h) => new Date(Date.now() + h * 3600_000).toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function signIn(email) {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign-in ${email}: ${error.message}`);
  return { client, user: data.user };
}

const ana = await signIn('e2e-ana.csu@centralstate.edu'); // student
const ben = await signIn('e2e-ben.csu@centralstate.edu'); // student
const fay = await signIn('e2e-fay@centralstate.edu'); // faculty
const dean = await signIn('e2e-dean@centralstate.edu'); // staff + University Admin
const al = await signIn('e2e-al@example.com'); // alumni
const anon = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: me } = await ana.client
  .from('profiles')
  .select('university_id')
  .eq('id', ana.user.id)
  .single();
const uni = me.university_id;
const ANA_TOKEN = 'ExponentPushToken[e2eAnaNotARealDevice01]';
const BEN_TOKEN = 'ExponentPushToken[e2eBenNotARealDevice02]';

// --- Devices
check(
  denied(await anon.rpc('register_push_token', { p_token: ANA_TOKEN, p_platform: 'ios' })),
  'Signed-out visitors can’t register a phone',
);
const reg = await ana.client.rpc('register_push_token', {
  p_token: ANA_TOKEN,
  p_platform: 'android',
});
check(!reg.error, 'A member registers their phone for push', reg.error?.message);
check(
  denied(
    await ana.client.rpc('register_push_token', { p_token: 'not-a-token', p_platform: 'ios' }),
  ),
  'Malformed push tokens are rejected',
);
check(
  denied(
    await ana.client
      .from('push_tokens')
      .insert({
        user_id: ana.user.id,
        token: 'ExponentPushToken[sneakyInsert0001]',
        platform: 'ios',
      }),
  ),
  'Phones can’t be inserted directly',
);
const anaTokens = await ana.client.from('push_tokens').select('token, disabled_at');
check(anaTokens.data?.length === 1, 'Members see their own phone');
const benSees = await ben.client.from('push_tokens').select('id');
check(benSees.data?.length === 0, 'Members don’t see other people’s phones');

// --- Preferences and quiet hours
const s1 = await ana.client
  .from('notification_settings')
  .upsert({ user_id: ana.user.id, push_enabled: true, quiet_hours_enabled: false });
check(!s1.error, 'Members save their push settings', s1.error?.message);
check(
  denied(await ana.client.from('notification_settings').insert({ user_id: ben.user.id })),
  'Members can’t write someone else’s push settings',
);
const p1 = await ana.client
  .from('notification_preferences')
  .upsert({ user_id: ana.user.id, category: 'hype_man', push_enabled: false });
check(!p1.error, 'Members turn push off for one category', p1.error?.message);
const p1row = await ana.client
  .from('notification_preferences')
  .select('in_app_enabled, push_enabled')
  .eq('category', 'hype_man')
  .single();
check(
  p1row.data?.in_app_enabled === true && p1row.data?.push_enabled === false,
  '... in-app stays on',
);

// --- Announcements: who can send
const bad = { p_title: 'E2E hello', p_body: 'Hi', p_audience: [] };
check(
  denied(await ana.client.rpc('send_university_announcement', bad)),
  'Students can’t send announcements',
);
check(
  denied(await fay.client.rpc('send_university_announcement', bad)),
  'Faculty can’t without a grant',
);
check(
  denied(await al.client.rpc('send_university_announcement', bad)),
  'Alumni can’t send announcements',
);
check(denied(await anon.rpc('send_university_announcement', bad)), 'Signed-out visitors can’t');
check(
  denied(
    await dean.client
      .from('university_announcements')
      .insert({ university_id: uni, title: 'Sneaky', body: 'x' }),
  ),
  'Announcements can’t be inserted directly, even by admins',
);
const sent = await dean.client.rpc('send_university_announcement', {
  p_title: 'E2E snow day',
  p_body: 'All classes are cancelled Tuesday. Stay warm.',
  p_audience: ['student'],
});
check(
  !sent.error && sent.data?.recipients >= 2,
  'A University Admin sends an announcement to students',
  sent.error?.message ?? `${sent.data?.recipients} recipients`,
);
const annId = sent.data?.id;
const anaAnn = await ana.client
  .from('university_announcements')
  .select('id, title')
  .eq('id', annId);
check(anaAnn.data?.length === 1, 'Students see it');
const anaNote = await ana.client
  .from('notifications')
  .select('title, data, category')
  .eq('category', 'university_announcements');
check(
  anaNote.data?.some(
    (n) => n.title === 'E2E snow day' && n.data?.route === `/announcements/${annId}`,
  ),
  'Students get a notification that opens it',
);
const alAnn = await al.client.from('university_announcements').select('id').eq('id', annId);
check(alAnn.data?.length === 0, 'Alumni don’t see a students-only announcement');
check(
  denied(await fay.client.rpc('admin_announcements', { p_limit: 10 })),
  'Faculty can’t see the sender history',
);
const hist = await dean.client.rpc('admin_announcements', { p_limit: 10 });
check(
  !hist.error && hist.data.some((a) => a.id === annId),
  'Senders see the history',
  hist.error?.message,
);

// --- Push really goes through the Expo push service (dispatcher runs every minute)
let anaToken = null;
for (let i = 0; i < 24; i++) {
  await sleep(10_000);
  const { data } = await ana.client
    .from('push_tokens')
    .select('disabled_at, disabled_reason')
    .eq('token', ANA_TOKEN);
  anaToken = data?.[0] ?? null;
  const summary = await dean.client.rpc('admin_push_delivery_summary', { p_days: 1 });
  const st = summary.data?.statuses ?? {};
  if (!st.pending && !st.sending && (st.failed || st.sent || st.delivered)) {
    console.log(
      '  push statuses',
      JSON.stringify(st),
      'errors',
      JSON.stringify(summary.data?.errors),
    );
    break;
  }
}
const summary = await dean.client.rpc('admin_push_delivery_summary', { p_days: 1 });
check(
  !summary.error &&
    !summary.data.statuses.pending &&
    !summary.data.statuses.sending &&
    (summary.data.statuses.failed ?? 0) +
      (summary.data.statuses.sent ?? 0) +
      (summary.data.statuses.delivered ?? 0) >=
      1,
  'The dispatcher sent the push to Expo and recorded Expo’s answer',
  JSON.stringify(summary.data?.statuses),
);
check(
  summary.data?.errors?.some((e) => e.error === 'DeviceNotRegistered') &&
    anaToken?.disabled_reason === 'DeviceNotRegistered',
  'Expo reports the fake phone as not registered and the token is turned off',
  JSON.stringify({ errors: summary.data?.errors, token: anaToken }),
);
check(
  denied(await ana.client.rpc('admin_push_delivery_summary', { p_days: 7 })),
  'Students can’t see delivery totals',
);
check(
  !JSON.stringify(summary.data).includes('ExponentPushToken'),
  'Delivery totals never include tokens',
);

// --- Withdraw
check(
  denied(await dean.client.rpc('withdraw_university_announcement', { p_id: annId, p_reason: '' })),
  'Withdrawing needs a reason',
);
const wd = await dean.client.rpc('withdraw_university_announcement', {
  p_id: annId,
  p_reason: 'E2E wrong date',
});
check(!wd.error, 'Admins withdraw an announcement', wd.error?.message);
const gone = await ana.client.from('university_announcements').select('id').eq('id', annId);
const goneNote = await ana.client
  .from('notifications')
  .select('id')
  .eq('category', 'university_announcements');
check(
  gone.data?.length === 0 && goneNote.data?.length === 0,
  'Withdrawn: hidden and its notifications removed',
);

// --- Grant: a Faculty member authorized to announce
const grant = await dean.client.rpc('admin_grant_permission', {
  p_user_id: fay.user.id,
  p_permission: 'announcements.send',
  p_expires_at: inHours(24),
  p_reason: 'E2E communications lead',
});
check(
  !grant.error,
  'Admins grant announcements.send to Faculty (with a reason)',
  grant.error?.message,
);
const faySend = await fay.client.rpc('send_university_announcement', {
  p_title: 'E2E lab safety week',
  p_body: 'Safety talks all week.',
  p_audience: [],
});
check(
  !faySend.error && faySend.data?.recipients >= 4,
  'The granted Faculty member can announce to everyone',
  faySend.error?.message,
);
const alAll = await al.client
  .from('university_announcements')
  .select('id')
  .eq('id', faySend.data?.id);
check(alAll.data?.length === 1, 'Alumni see an announcement to everyone');

// --- New-post notifications (no following)
const ev = await fay.client
  .from('events')
  .insert({
    university_id: uni,
    created_by: fay.user.id,
    title: 'E2E chemistry demo night',
    category: 'academics',
    tags: ['football'],
    starts_at: inHours(48),
    ends_at: inHours(50),
    location_name: 'Science Hall',
    location_address: '1 University Way, Wilberforce, OH',
    description: 'Safe explosions.',
    status: 'published',
  })
  .select('id')
  .single();
check(!ev.error, 'Faculty publish an event', ev.error?.message);
const rsvp = await ana.client
  .from('event_registrations')
  .insert({ event_id: ev.data?.id, user_id: ana.user.id });
check(!rsvp.error, 'A student is going', rsvp.error?.message);
const post = await fay.client
  .from('posts')
  .insert({ university_id: uni, author_id: fay.user.id, body: 'E2E: bring safety goggles!' })
  .select('id')
  .single();
check(!post.error, 'Faculty post', post.error?.message);
const postNote = await ana.client
  .from('notifications')
  .select('title, data')
  .eq('category', 'posts');
check(
  postNote.data?.some(
    (n) => n.title === 'New post from E2E Fay' && n.data?.route === `/posts/${post.data?.id}`,
  ),
  'People going to the host’s event hear about the new post',
);
const benPost = await ben.client.from('notifications').select('id').eq('category', 'posts');
check(benPost.data?.length === 0, 'People with no link to the host don’t');

// --- Sign-out removes the phone
await ben.client.rpc('register_push_token', { p_token: BEN_TOKEN, p_platform: 'ios' });
const un = await ben.client.rpc('unregister_push_token', { p_token: BEN_TOKEN });
const benLeft = await ben.client.from('push_tokens').select('id');
check(!un.error && un.data === true && benLeft.data?.length === 0, 'Signing out removes the phone');
const anaUn = await ana.client.rpc('unregister_push_token', { p_token: BEN_TOKEN });
check(anaUn.data === false, 'Members can’t remove someone else’s phone');

const audit = await dean.client.rpc('admin_audit_log', { p_limit: 50 });
check(
  !audit.error &&
    audit.data.some((a) => a.action === 'announcement.sent') &&
    audit.data.some((a) => a.action === 'announcement.withdrawn'),
  'Announcements and withdrawals are in the audit log',
  audit.error?.message,
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
