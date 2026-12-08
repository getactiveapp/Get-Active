// End-to-end check of Phase 6 (organizations / Active Members: an approved application
// creates the organization, profiles, officers, followers, organization events and
// notifications, posts with the alumni rule, creator analytics, logos, University Admin
// suspension, rename sync, search and deletion) against the DEV Supabase project
// through the real Auth, PostgREST and Storage APIs (publishable key only).
// Test users come from scripts/e2e-dev-phase4.sql + scripts/e2e-dev-phase6.sql (setup)
// and are deleted with their teardown.
// Usage: node --env-file=.env scripts/e2e-dev-phase6.mjs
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

const ana = await signIn('e2e-ana.csu@centralstate.edu'); // student
const ben = await signIn('e2e-ben.csu@centralstate.edu'); // student, applies for Active Member
const fay = await signIn('e2e-fay@centralstate.edu'); // faculty
const dean = await signIn('e2e-dean@centralstate.edu'); // University Admin
const mo = await signIn('e2e-mo.csu@centralstate.edu'); // Active Member
const al = await signIn('e2e-al@example.com'); // alumni

const { data: me } = await mo.client.from('profiles').select('*').eq('id', mo.user.id).single();
const uni = me.university_id;
const later = (days, hours = 0) => new Date(Date.now() + days * 86400000 + hours * 3600000);
const eventRow = (who, title, extra = {}) => ({
  university_id: uni,
  created_by: who.user.id,
  host_name: 'ignored',
  title,
  description: 'End-to-end test event, deleted after the run.',
  category: 'community',
  starts_at: later(3).toISOString(),
  ends_at: later(3, 2).toISOString(),
  location_name: 'Student Center',
  location_address: '1 Main St, Wilberforce, OH',
  status: 'published',
  ...extra,
});
const uploaded = { logos: [], posts: [] };
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

// --- An approved application creates the Active Member's organization ---------------
const { error: applyErr } = await ben.client.from('active_member_applications').insert({
  applicant_id: ben.user.id,
  university_id: uni,
  organization_name: 'E2E Robotics',
  organization_category: 'Student club',
  applicant_role_title: 'Founder',
  description: 'End-to-end test application, deleted after the run.',
});
check(!applyErr, 'a student applies for Active Member', applyErr?.message);
const { data: queue } = await dean.client.rpc('list_pending_active_member_applications');
const app = (queue ?? []).find((a) => a.applicant_id === ben.user.id) ?? queue?.[0];
const { error: reviewErr } = await dean.client.rpc('review_active_member_application', {
  p_application_id: app?.application_id,
  p_approve: true,
  p_notes: 'E2E',
});
check(!reviewErr, 'a University Admin approves it', reviewErr?.message);
const { data: benOrgs } = await ben.client.rpc('my_organizations');
const robotics = benOrgs?.[0];
check(
  benOrgs?.length === 1 &&
    robotics.name === 'E2E Robotics' &&
    robotics.category === 'student_organization' &&
    robotics.kind === 'member',
  'approval creates the organization profile from the application',
  JSON.stringify(benOrgs?.map((o) => [o.name, o.category, o.kind])),
);

// --- Creating organizations --------------------------------------------------------
const { error: anaCreate } = await ana.client.from('organizations').insert({
  university_id: uni,
  owner_id: ana.user.id,
  name: 'E2E Not Allowed',
  category: 'other',
});
check(!!anaCreate, 'students cannot create organizations', anaCreate?.message);
const { data: promo, error: promoErr } = await mo.client
  .from('organizations')
  .insert({
    university_id: uni,
    owner_id: mo.user.id,
    name: '  E2E   Promoters ',
    category: 'entertainment_promoter',
    description: 'Parties and shows.',
    contact_email: 'e2e-promo@example.com',
    instagram_handle: 'e2epromo',
    follower_count: 999,
    kind: 'university',
    status: 'active',
  })
  .select()
  .single();
check(!promoErr, 'an Active Member creates an organization', promoErr?.message);
check(
  promo?.name === 'E2E Promoters' && promo.follower_count === 0 && promo.kind === 'member',
  'the server sets name trimming, follower count and kind (client values ignored)',
  JSON.stringify([promo?.name, promo?.follower_count, promo?.kind]),
);
const { error: dupErr } = await mo.client
  .from('organizations')
  .insert({ university_id: uni, owner_id: mo.user.id, name: 'e2e promoters', category: 'other' });
check(dupErr?.code === '23505', 'organization names are unique per campus', dupErr?.message);
const { error: badUrl } = await mo.client
  .from('organizations')
  .update({ website_url: 'http://insecure.example.com' })
  .eq('id', promo.id);
check(!!badUrl, 'website links must be https', badUrl?.message);
const { error: moSuspends } = await mo.client
  .from('organizations')
  .update({ status: 'suspended', suspended_reason: 'nope' })
  .eq('id', promo.id);
check(!!moSuspends, 'owners cannot change their organization’s status', moSuspends?.message);
const { data: fayOrgEdit } = await fay.client
  .from('organizations')
  .update({ description: 'hijacked' })
  .eq('id', promo.id)
  .select();
check((fayOrgEdit ?? []).length === 0, 'other members cannot edit an organization');

const { data: life, error: lifeErr } = await dean.client
  .from('organizations')
  .insert({
    university_id: uni,
    owner_id: dean.user.id,
    name: 'E2E Student Life',
    category: 'campus_office',
  })
  .select()
  .single();
check(
  !lifeErr && life?.kind === 'university',
  'a University Admin’s organization is a school organization',
  lifeErr?.message ?? life?.kind,
);

// --- Officers ------------------------------------------------------------------------
const { error: anaOfficer } = await mo.client.rpc('add_organization_officer', {
  p_organization_id: promo.id,
  p_username: 'e2e_ana',
});
check(!!anaOfficer, 'only Active Members can be officers', anaOfficer?.message);
const { error: benAddsSelf } = await ben.client.rpc('add_organization_officer', {
  p_organization_id: promo.id,
  p_username: 'e2e_ben',
});
check(!!benAddsSelf, 'only the owner adds officers', benAddsSelf?.message);
const { error: officerErr } = await mo.client.rpc('add_organization_officer', {
  p_organization_id: promo.id,
  p_username: '@e2e_ben',
});
check(
  !officerErr,
  'the owner adds an Active Member as an officer by @username',
  officerErr?.message,
);
const { data: officers } = await ana.client.rpc('organization_officers', {
  p_organization_id: promo.id,
});
check(
  officers?.length === 2 && officers.some((o) => o.role === 'officer' && o.username === 'e2e_ben'),
  'members see the owner and officers',
);
const { error: forgedMember } = await ben.client
  .from('organization_members')
  .insert({ organization_id: life.id, user_id: ben.user.id, role: 'officer' });
check(!!forgedMember, 'nobody can add themselves as an officer directly', forgedMember?.message);
const { data: benNotes } = await ben.client
  .from('notifications')
  .select('title')
  .eq('title', 'You’re an officer');
check(benNotes?.length === 1, 'the new officer is notified');
const { data: benEdit } = await ben.client
  .from('organizations')
  .update({ description: 'Parties, shows and robots.' })
  .eq('id', promo.id)
  .select();
check(benEdit?.length === 1, 'officers can edit the organization profile');

// --- Visibility and following ---------------------------------------------------------
const { data: alSeesPromo } = await al.client.from('organizations').select('id').eq('id', promo.id);
const { data: alSeesLife } = await al.client.from('organizations').select('id').eq('id', life.id);
check(
  alSeesPromo?.length === 0 && alSeesLife?.length === 1,
  'alumni see school organizations, not Active Member organizations',
);
const { error: alFollowPromo } = await al.client
  .from('organization_followers')
  .insert({ organization_id: promo.id, user_id: al.user.id });
check(!!alFollowPromo, 'alumni cannot follow Active Member organizations', alFollowPromo?.message);
const { error: alFollowLife } = await al.client
  .from('organization_followers')
  .insert({ organization_id: life.id, user_id: al.user.id });
check(!alFollowLife, 'alumni can follow school organizations', alFollowLife?.message);
const { error: anaFollow } = await ana.client
  .from('organization_followers')
  .insert({ organization_id: promo.id, user_id: ana.user.id });
check(!anaFollow, 'a student follows an organization', anaFollow?.message);
const { error: forgedFollow } = await ana.client
  .from('organization_followers')
  .insert({ organization_id: robotics.id, user_id: fay.user.id });
check(!!forgedFollow, 'nobody can follow on someone else’s behalf', forgedFollow?.message);
const { data: counted } = await ana.client
  .from('organizations')
  .select('follower_count')
  .eq('id', promo.id)
  .single();
check(counted?.follower_count === 1, 'the follower count updates');
const { data: followerRows } = await mo.client
  .from('organization_followers')
  .select('user_id')
  .eq('organization_id', promo.id);
check(followerRows?.length === 0, 'follower identities stay private (even from the owner)');
const { data: following } = await ana.client.rpc('search_organizations', {
  p_query: null,
  p_category: null,
  p_following: true,
});
check(
  following?.length === 1 && following[0].id === promo.id,
  'the directory filters to organizations you follow',
);
const { data: alDir } = await al.client.rpc('search_organizations', { p_query: 'E2E' });
check(
  (alDir ?? []).every((o) => o.kind === 'university') && (alDir ?? []).length >= 1,
  'the alumni directory lists only school organizations',
);

// --- Organization events ----------------------------------------------------------------
const { error: fayHijack } = await fay.client
  .from('events')
  .insert(eventRow(fay, 'E2E Not Theirs', { organization_id: promo.id }));
check(!!fayHijack, 'only managers can host events for an organization', fayHijack?.message);
const { data: orgEvent, error: orgEventErr } = await ben.client
  .from('events')
  .insert(eventRow(ben, 'E2E Promo Night', { organization_id: promo.id }))
  .select()
  .single();
check(
  !orgEventErr && orgEvent?.host_name === 'E2E Promoters',
  'an officer publishes an event as the organization',
  orgEventErr?.message ?? orgEvent?.host_name,
);
const { error: moveOrg } = await ben.client
  .from('events')
  .update({ organization_id: robotics.id })
  .eq('id', orgEvent.id);
check(!!moveOrg, 'an event’s organization can’t be changed later', moveOrg?.message);
await sleep(500);
const { data: anaOrgNotes } = await ana.client
  .from('notifications')
  .select('category, title, data')
  .eq('category', 'organizations');
check(
  anaOrgNotes?.some((n) => n.data?.route === `/events/${orgEvent.id}`),
  'followers are notified of new organization events',
  JSON.stringify(anaOrgNotes?.map((n) => n.title)),
);
const { data: lifeEvent, error: lifeEventErr } = await dean.client
  .from('events')
  .insert(eventRow(dean, 'E2E Welcome Week', { organization_id: life.id }))
  .select()
  .single();
check(!lifeEventErr, 'a University Admin hosts as the school organization', lifeEventErr?.message);
const { data: alNotes } = await al.client
  .from('notifications')
  .select('data')
  .eq('category', 'organizations');
check(
  alNotes?.some((n) => n.data?.route === `/events/${lifeEvent?.id}`),
  'alumni following a school organization hear about its events',
);
const { data: alSeesOrgEvent } = await al.client.from('events').select('id').eq('id', orgEvent.id);
check(alSeesOrgEvent?.length === 0, 'alumni still don’t see Active Member events');

// --- Posts --------------------------------------------------------------------------------
const { error: anaPost } = await ana.client
  .from('posts')
  .insert({ university_id: uni, author_id: ana.user.id, body: 'Hi' });
check(!!anaPost, 'students cannot publish posts', anaPost?.message);
const { data: post, error: postErr } = await mo.client
  .from('posts')
  .insert({
    university_id: uni,
    author_id: mo.user.id,
    organization_id: promo.id,
    event_id: orgEvent.id,
    body: 'Promo Night is this week!',
    audience: 'university',
  })
  .select()
  .single();
check(
  !postErr && post?.audience === 'member',
  'the owner posts as the organization; the audience is set by the server',
  postErr?.message ?? post?.audience,
);
await sleep(500);
const { data: anaPostNotes } = await ana.client
  .from('notifications')
  .select('data')
  .eq('category', 'organizations');
check(
  anaPostNotes?.some((n) => n.data?.route === `/organizations/${promo.id}`),
  'followers are notified of organization posts',
);
const { data: alSeesPost } = await al.client.from('posts').select('id').eq('id', post.id);
check(alSeesPost?.length === 0, 'alumni don’t see Active Member posts');
const { data: fayPost, error: fayPostErr } = await fay.client
  .from('posts')
  .insert({ university_id: uni, author_id: fay.user.id, body: 'Office hours moved to 3pm.' })
  .select()
  .single();
check(
  !fayPostErr && fayPost?.audience === 'university',
  'faculty publish personal posts',
  fayPostErr?.message,
);
const { data: alSeesFay } = await al.client.from('posts').select('id').eq('id', fayPost.id);
check(alSeesFay?.length === 1, 'alumni see school posts');
const postPath = `${uni}/${fayPost.id}/e2e.jpg`;
const { error: postImgErr } = await fay.client.storage
  .from('post-images')
  .upload(postPath, jpeg, { contentType: 'image/jpeg' });
if (!postImgErr) uploaded.posts.push(postPath);
const { error: anaPostImg } = await ana.client.storage
  .from('post-images')
  .upload(`${uni}/${fayPost.id}/hijack.jpg`, jpeg, { contentType: 'image/jpeg' });
check(
  !postImgErr && !!anaPostImg,
  'only the author uploads a post photo',
  postImgErr?.message ?? (anaPostImg ? '' : 'another member was allowed'),
);
const { data: benEditsPost } = await ben.client
  .from('posts')
  .update({ body: 'edited by officer' })
  .eq('id', post.id)
  .select();
check((benEditsPost ?? []).length === 0, 'only the author edits a post');
const { data: edited, error: editErr } = await mo.client
  .from('posts')
  .update({ body: 'Promo Night is this Friday!' })
  .eq('id', post.id)
  .select()
  .single();
check(!editErr && !!edited?.edited_at, 'the author edits a post and it is marked edited');
const { error: swapEvent } = await mo.client
  .from('posts')
  .update({ event_id: lifeEvent.id })
  .eq('id', post.id);
check(!!swapEvent, 'a post’s linked event can be removed but not swapped', swapEvent?.message);
const { data: post2 } = await mo.client
  .from('posts')
  .insert({ university_id: uni, author_id: mo.user.id, organization_id: promo.id, body: 'Two' })
  .select()
  .single();
const { data: benDeletes } = await ben.client.from('posts').delete().eq('id', post2.id).select();
check(benDeletes?.length === 1, 'officers can remove organization posts');
const { data: anaDeletes } = await ana.client.from('posts').delete().eq('id', post.id).select();
check((anaDeletes ?? []).length === 0, 'other members cannot delete posts');

// --- Analytics --------------------------------------------------------------------------------
await ana.client
  .from('event_registrations')
  .insert({ event_id: orgEvent.id, user_id: ana.user.id, university_id: uni });
const { data: stats, error: statsErr } = await mo.client.rpc('organization_analytics', {
  p_organization_id: promo.id,
});
check(
  !statsErr &&
    stats?.events_published === 1 &&
    stats.registrations === 1 &&
    stats.followers === 1 &&
    stats.posts === 1,
  'organization analytics count events, registrations, followers and posts',
  statsErr?.message ?? JSON.stringify(stats && { ...stats, events: stats.events?.length }),
);
check(
  !JSON.stringify(stats ?? {}).includes(ana.user.id),
  'analytics are counts only (no member identities)',
);
const { error: anaStats } = await ana.client.rpc('organization_analytics', {
  p_organization_id: promo.id,
});
check(!!anaStats, 'non-managers cannot read organization analytics', anaStats?.message);
const { data: fayStats, error: fayStatsErr } = await fay.client.rpc('my_event_analytics');
check(
  !fayStatsErr && fayStats?.posts === 1,
  'faculty see analytics for their own events and posts',
  fayStatsErr?.message,
);
const { error: anaMine } = await ana.client.rpc('my_event_analytics');
check(!!anaMine, 'students have no creator analytics', anaMine?.message);

// --- Logos ------------------------------------------------------------------------------------
const logoPath = `${uni}/${promo.id}/e2e.jpg`;
const { error: logoErr } = await mo.client.storage
  .from('organization-logos')
  .upload(logoPath, jpeg, { contentType: 'image/jpeg' });
if (!logoErr) uploaded.logos.push(logoPath);
const { error: logoRowErr } = await mo.client
  .from('organizations')
  .update({ logo_path: logoPath })
  .eq('id', promo.id);
check(!logoErr && !logoRowErr, 'the owner uploads a logo', logoErr?.message ?? logoRowErr?.message);
const { error: anaLogo } = await ana.client.storage
  .from('organization-logos')
  .upload(`${uni}/${promo.id}/hijack.jpg`, jpeg, { contentType: 'image/jpeg' });
check(!!anaLogo, 'others cannot upload a logo', anaLogo?.message);
const { data: signed } = await ana.client.storage
  .from('organization-logos')
  .createSignedUrl(logoPath, 60);
const { data: alSigned } = await al.client.storage
  .from('organization-logos')
  .createSignedUrl(logoPath, 60);
check(!!signed?.signedUrl && !alSigned?.signedUrl, 'logos follow organization visibility');

// --- Rename and search --------------------------------------------------------------------------
await mo.client.from('organizations').update({ name: 'E2E Promoters Club' }).eq('id', promo.id);
const { data: renamed } = await ana.client
  .from('events')
  .select('host_name')
  .eq('id', orgEvent.id)
  .single();
check(renamed?.host_name === 'E2E Promoters Club', 'renaming updates its events’ organizer');
const { data: hits } = await ana.client.rpc('search_campus', { p_query: 'Promoters Club' });
check(
  (hits ?? []).some((h) => h.kind === 'organization' && h.id === promo.id),
  'campus search finds organizations',
);

// --- University Admin suspension ------------------------------------------------------------------
const { error: noReason } = await dean.client
  .from('organizations')
  .update({ status: 'suspended' })
  .eq('id', promo.id);
check(!!noReason, 'suspending needs a reason', noReason?.message);
const { error: suspendErr } = await dean.client
  .from('organizations')
  .update({ status: 'suspended', suspended_reason: 'E2E: policy check' })
  .eq('id', promo.id);
check(!suspendErr, 'a University Admin suspends an organization', suspendErr?.message);
const { data: anaSeesSuspended } = await ana.client
  .from('organizations')
  .select('id')
  .eq('id', promo.id);
const { data: moSeesSuspended } = await mo.client
  .from('organizations')
  .select('status, suspended_reason')
  .eq('id', promo.id);
check(
  anaSeesSuspended?.length === 0 && moSeesSuspended?.[0]?.suspended_reason === 'E2E: policy check',
  'suspended organizations are hidden; the owner sees why',
);
const { data: moNotes } = await mo.client
  .from('notifications')
  .select('title')
  .eq('title', 'Organization suspended');
check(moNotes?.length === 1, 'the owner is notified of the suspension');
const { error: suspendedEvent } = await mo.client
  .from('events')
  .insert(eventRow(mo, 'E2E While Suspended', { organization_id: promo.id }));
check(!!suspendedEvent, 'suspended organizations can’t host events', suspendedEvent?.message);
const { error: suspendedPost } = await mo.client
  .from('posts')
  .insert({ university_id: uni, author_id: mo.user.id, organization_id: promo.id, body: 'x' });
check(!!suspendedPost, 'suspended organizations can’t post', suspendedPost?.message);
const { error: restoreErr } = await dean.client
  .from('organizations')
  .update({ status: 'active', suspended_reason: null })
  .eq('id', promo.id);
check(!restoreErr, 'a University Admin restores it', restoreErr?.message);
const { data: audit } = await dean.client
  .from('audit_log')
  .select('action')
  .like('action', 'organization.%');
const actions = new Set((audit ?? []).map((r) => r.action));
check(
  ['organization.suspended', 'organization.restored', 'organization.officer_added'].every((a) =>
    actions.has(a),
  ),
  'suspensions, restores and officer changes are audited',
  JSON.stringify([...actions]),
);

// --- Deleting -----------------------------------------------------------------------------------
const { data: benLeaves } = await ben.client
  .from('organization_members')
  .delete()
  .eq('organization_id', promo.id)
  .eq('user_id', ben.user.id)
  .select();
check(benLeaves?.length === 1, 'an officer can step down');
const { data: moOwnerRow } = await mo.client
  .from('organization_members')
  .delete()
  .eq('organization_id', promo.id)
  .eq('user_id', mo.user.id)
  .select();
check((moOwnerRow ?? []).length === 0, 'the owner can’t remove themselves');
await mo.client.storage.from('organization-logos').remove(uploaded.logos);
const { data: deleted } = await mo.client
  .from('organizations')
  .delete()
  .eq('id', promo.id)
  .select();
check(deleted?.length === 1, 'the owner deletes the organization');
const { data: orphan } = await ben.client
  .from('events')
  .select('organization_id, host_name')
  .eq('id', orgEvent.id)
  .single();
check(
  orphan?.organization_id === null && orphan.host_name === 'E2E Promoters Club',
  'its events stay, with the organizer name kept',
);
const { data: postGone } = await mo.client.from('posts').select('id').eq('id', post.id);
check(postGone?.length === 0, 'its posts are removed with it');

// Remove remaining Storage objects (the SQL teardown can't).
await fay.client.storage.from('post-images').remove(uploaded.posts);

const anon = createClient(url, key, { auth: { persistSession: false } });
const { data: anonOrgs } = await anon.from('organizations').select('id');
const { error: anonSearch } = await anon.rpc('search_organizations', { p_query: 'E2E' });
check(
  (anonOrgs ?? []).length === 0 && !!anonSearch,
  'signed-out callers can’t read organizations',
  anonSearch?.message,
);

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
