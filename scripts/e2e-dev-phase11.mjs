// End-to-end check of Phase 11 (Alumni / Active Alum) against the DEV Supabase project, with each
// member's own JWT so RLS and the RPCs' permission checks apply.
// Setup and teardown SQL: scripts/e2e-dev-phase11.sql.
//   node --env-file=.env scripts/e2e-dev-phase11.mjs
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

async function signIn(email) {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign-in ${email}: ${error.message}`);
  return { client, user: data.user };
}

const ana = await signIn('e2e-ana.csu@centralstate.edu'); // student
const fay = await signIn('e2e-fay@centralstate.edu'); // faculty
const dean = await signIn('e2e-dean@centralstate.edu'); // staff + University Admin
const mo = await signIn('e2e-mo.csu@centralstate.edu'); // Active Member
const al = await signIn('e2e-al@example.com'); // alumni, class of 2015
const ari = await signIn('e2e-ari@example.com'); // alumni, class of 2012 (becomes Active Alum)
const anon = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: me } = await al.client
  .from('profiles')
  .select('university_id, account_type')
  .eq('id', al.user.id)
  .single();
const uni = me.university_id;
const accountType = async (who) =>
  (await dean.client.rpc('admin_member', { p_user_id: who.user.id })).data?.account_type;

// --- Alumni profiles (owner-written, RLS)
const alSave = await al.client
  .from('alumni_profiles')
  .upsert(
    {
      user_id: al.user.id,
      university_id: uni,
      degree: ' B.S. ',
      major: 'Computer Science',
      current_city: 'Columbus, OH',
      industry: 'technology',
      employer: 'E2E Labs',
      position: 'Engineer',
      show_in_network: true,
    },
    { onConflict: 'user_id' },
  )
  .select('*')
  .single();
check(
  !alSave.error && alSave.data.degree === 'B.S.' && alSave.data.university_id === uni,
  'Alumni save their alumni profile (trimmed, school set by the database)',
  alSave.error?.message,
);
const ariSave = await ari.client.from('alumni_profiles').insert({
  user_id: al.user.id,
  university_id: uni,
  major: 'Biology',
  industry: 'healthcare',
  show_in_network: false,
});
check(!ariSave.error, 'A second alumnus saves a hidden profile', ariSave.error?.message);
const { data: ariRow } = await ari.client.from('alumni_profiles').select('user_id');
check(
  ariRow?.length === 1 && ariRow[0].user_id === ari.user.id,
  'The database writes the row for the signed-in member, whatever user_id is sent',
);
check(
  denied(
    await ana.client
      .from('alumni_profiles')
      .insert({ user_id: ana.user.id, university_id: uni, major: 'x' }),
  ),
  'Students can’t create an alumni profile',
);
check(
  denied(
    await al.client
      .from('alumni_profiles')
      .update({ industry: 'astrology' })
      .eq('user_id', al.user.id),
  ),
  'Industry must be from the list',
);
const { data: peek } = await al.client.from('alumni_profiles').select('user_id');
check(peek?.length === 1, 'Alumni read only their own alumni profile row');

// --- Alumni Network
const alNet = await al.client.rpc('alumni_network', {});
check(
  !alNet.error &&
    alNet.data.some((r) => r.user_id === al.user.id) &&
    !alNet.data.some((r) => r.user_id === ari.user.id),
  'The network shows opted-in alumni only',
  alNet.error?.message,
);
check(
  !JSON.stringify(alNet.data ?? []).includes('@example.com'),
  'The network never includes emails',
);
const search = await al.client.rpc('alumni_network', { p_search: 'e2e labs' });
check(!search.error && search.data.length === 1, 'The network searches employer');
const deanNet = await dean.client.rpc('alumni_network', {});
check(!deanNet.error && deanNet.data.length >= 1, 'University Admins can browse the network');
for (const [name, who] of [
  ['students', ana],
  ['Faculty', fay],
  ['Active Members', mo],
]) {
  check(denied(await who.client.rpc('alumni_network', {})), `No Alumni Network for ${name}`);
  check(denied(await who.client.rpc('alumni_hub')), `No Alumni hub for ${name}`);
}
check(denied(await anon.rpc('alumni_network', {})), 'No Alumni Network when signed out');

// --- Active Alum membership (complimentary, granted by a University Admin)
check(
  denied(
    await ari.client
      .from('alumni_memberships')
      .insert({ user_id: ari.user.id, university_id: uni, source: 'complimentary' }),
  ),
  'Members can’t write their own membership',
);
check(
  denied(
    await fay.client.rpc('admin_set_active_alum', {
      p_user_id: ari.user.id,
      p_active: true,
      p_ends_at: null,
      p_reason: 'E2E try',
    }),
  ),
  'Faculty can’t grant Active Alum',
);
check(
  denied(
    await dean.client.rpc('admin_set_active_alum', {
      p_user_id: ari.user.id,
      p_active: true,
      p_ends_at: inHours(-24),
      p_reason: 'E2E past',
    }),
  ),
  'An end date in the past is refused',
);
check(
  denied(
    await dean.client.rpc('admin_set_active_alum', {
      p_user_id: ana.user.id,
      p_active: true,
      p_ends_at: null,
      p_reason: 'E2E student',
    }),
  ),
  'Students can’t be made Active Alum',
);
check((await accountType(ari)) === 'alumni', 'E2E Ari starts as a regular Alumni account');
check(
  denied(
    await ari.client.from('events').insert({
      university_id: uni,
      title: 'E2E Alum mixer',
      description: 'Alumni mixer for the e2e run.',
      category: 'community',
      starts_at: inHours(72),
      ends_at: inHours(74),
      location_name: 'Alumni Hall',
      location_address: '1400 Brush Row Rd, Wilberforce, OH',
    }),
  ),
  'Regular Alumni can’t create events',
);
const grant = await dean.client.rpc('admin_set_active_alum', {
  p_user_id: ari.user.id,
  p_active: true,
  p_ends_at: inHours(24 * 30),
  p_reason: 'E2E alumni association president',
});
check(
  !grant.error,
  'University Admins grant a complimentary Active Alum membership',
  grant.error?.message,
);
check((await accountType(ari)) === 'active_alum', 'The account becomes Active Alum');
const { data: ariPerms } = await ari.client.rpc('my_permissions');
check(
  ariPerms?.some((p) => p.permission === 'events.create') &&
    ariPerms?.some((p) => p.permission === 'posts.create'),
  'Active Alum get creator permissions',
);
const { data: ariMem } = await ari.client.from('alumni_memberships').select('source, status');
check(
  ariMem?.length === 1 && ariMem[0].source === 'complimentary',
  'Active Alum see their own membership',
);
const { data: alMem } = await al.client.from('alumni_memberships').select('id');
check(alMem?.length === 0, 'Others can’t see someone’s membership');
const { data: ariNote } = await ari.client
  .from('notifications')
  .select('title')
  .eq('user_id', ari.user.id);
check(
  ariNote?.some(
    (n) => n.title === 'You’re now an Active Alum' || n.title === "You're now an Active Alum",
  ),
  'The member gets an Account notice',
);
check(
  denied(
    await dean.client.rpc('admin_set_active_alum', {
      p_user_id: ari.user.id,
      p_active: true,
      p_ends_at: null,
      p_reason: 'E2E again',
    }),
  ),
  'No second membership while one is current',
);
const list = await dean.client.rpc('admin_alumni_memberships', { p_include_ended: false });
check(!list.error && list.data.some((m) => m.user_id === ari.user.id), 'Admins list memberships');
check(
  denied(await fay.client.rpc('admin_alumni_memberships', {})),
  'Faculty can’t list memberships',
);

// --- Alumni events
const ariEvent = await ari.client
  .from('events')
  .insert({
    university_id: uni,
    title: 'E2E Class of 2012 reunion',
    description: 'Reunion for the e2e run.',
    category: 'community',
    starts_at: inHours(96),
    ends_at: inHours(99),
    location_name: 'Alumni Hall',
    location_address: '1400 Brush Row Rd, Wilberforce, OH',
    status: 'published',
    alumni_event: true,
    reunion_class_year: 2012,
  })
  .select('id, host_kind, alumni_event')
  .single();
check(
  !ariEvent.error && ariEvent.data.host_kind === 'university' && ariEvent.data.alumni_event,
  'Active Alum host alumni events (school events)',
  ariEvent.error?.message,
);
const fayEvent = await fay.client
  .from('events')
  .insert({
    university_id: uni,
    title: 'E2E Class of 2015 reunion',
    description: 'Ten-year reunion for the e2e run.',
    category: 'community',
    starts_at: inHours(120),
    ends_at: inHours(123),
    location_name: 'Alumni Hall',
    location_address: '1400 Brush Row Rd, Wilberforce, OH',
    status: 'published',
    alumni_event: true,
    reunion_class_year: 2015,
  })
  .select('id')
  .single();
check(!fayEvent.error, 'Faculty host a reunion', fayEvent.error?.message);
check(
  denied(
    await mo.client.from('events').insert({
      university_id: uni,
      title: 'E2E Member alumni night',
      description: 'Member night for the e2e run.',
      category: 'community',
      starts_at: inHours(48),
      ends_at: inHours(50),
      location_name: 'Club',
      location_address: '1400 Brush Row Rd, Wilberforce, OH',
      status: 'published',
      alumni_event: true,
    }),
  ),
  'Active Member events can’t be alumni events',
);
check(
  denied(
    await fay.client
      .from('events')
      .update({ reunion_class_year: 2099 })
      .eq('id', fayEvent.data?.id),
  ),
  'Reunion years can’t be in the future',
);

// --- Alumni hub
const hub = await al.client.rpc('alumni_hub');
const mine = hub.data?.upcoming_events?.find((e) => e.id === fayEvent.data?.id);
check(
  !hub.error && mine?.my_class === true,
  'The hub marks your class reunion',
  hub.error?.message,
);
check(
  hub.data?.upcoming_events?.some((e) => e.id === ariEvent.data?.id),
  'The hub lists Active Alum alumni events',
);
check(hub.data?.in_network === true && hub.data?.network_count >= 1, 'The hub counts the network');
const rsvp = await al.client
  .from('event_registrations')
  .insert({ event_id: fayEvent.data?.id, user_id: al.user.id, university_id: uni });
check(!rsvp.error, 'Alumni RSVP to the reunion', rsvp.error?.message);

// --- Alumni engagement analytics (aggregate only)
const fayA = await fay.client.rpc('alumni_engagement_analytics', { p_days: 30 });
check(
  !fayA.error &&
    fayA.data.alumni >= 1 &&
    fayA.data.active_alum >= 1 &&
    fayA.data.alumni_registrations >= 1,
  'Faculty see alumni engagement totals',
  fayA.error?.message,
);
check(
  !JSON.stringify(fayA.data ?? {}).includes('E2E Al') &&
    !JSON.stringify(fayA.data ?? {}).includes('@example.com'),
  'Alumni analytics contain no names or emails',
);
check(
  denied(await fay.client.rpc('alumni_engagement_analytics', { p_days: 12 })),
  'Only 7/30/90/365-day windows are accepted',
);
for (const [name, who] of [
  ['students', ana],
  ['alumni', al],
  ['Active Alum', ari],
]) {
  check(
    denied(await who.client.rpc('alumni_engagement_analytics', { p_days: 30 })),
    `No alumni analytics for ${name}`,
  );
}

// --- Ending the membership
const end = await dean.client.rpc('admin_set_active_alum', {
  p_user_id: ari.user.id,
  p_active: false,
  p_ends_at: null,
  p_reason: 'E2E term ended',
});
check(!end.error, 'Admins end a complimentary membership', end.error?.message);
check((await accountType(ari)) === 'alumni', 'The account goes back to Alumni');
const { data: stillThere } = await al.client
  .from('events')
  .select('id')
  .eq('id', ariEvent.data?.id);
check(stillThere?.length === 1, 'Events an Active Alum made stay up');
const audit = await dean.client.rpc('admin_audit_log', { p_limit: 50 });
check(
  !audit.error &&
    audit.data.some((a) => a.action === 'alumni.membership_granted') &&
    audit.data.some((a) => a.action === 'alumni.membership_ended'),
  'Grants and endings are in the audit log',
  audit.error?.message,
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
