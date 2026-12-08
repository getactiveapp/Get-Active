// End-to-end check of Phase 6 (organizations / Active Members: an approved application
// creates the organization, profiles, officers, organization events and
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
    kind: 'university',
    status: 'active',
  })
  .select()
  .single();
check(!promoErr, 'an Active Member creates an organization', promoErr?.message);
check(
  promo?.name === 'E2E Promoters' && promo.kind === 'member',
  'the server sets name trimming and kind (client values ignored)',
  JSON.stringify([promo?.name, promo?.kind]),
);
const { error: dupErr } = await dean.client
  .from('organizations')
  .insert({ university_id: uni, owner_id: dean.user.id, name: 'e2e promoters', category: 'other' });
check(dupErr?.code === '23505', 'organization names are unique per campus', dupErr?.message);
const { error: secondOrg } = await mo.client
  .from('organizations')
  .insert({ university_id: uni, owner_id: mo.user.id, name: 'E2E Second Org', category: 'other' });
check(
  !!secondOrg && /own up to 1 organization/.test(secondOrg.message),
  'an Active Member can own only 1 organization',
  secondOrg?.message,
);

// --- Contact details need University Admin approval ---------------------------------------
const { data: contact, error: contactErr } = await mo.client
  .from('organization_contacts')
  .insert({
    organization_id: promo.id,
    university_id: uni,
    contact_email: 'e2e-promo@example.com',
    instagram_handle: 'e2epromo',
  })
  .select()
  .single();
check(
  !contactErr && contact?.status === 'pending',
  'contact details start pending approval',
  contactErr?.message ?? contact?.status,
);
const { error: badUrl } = await mo.client
  .from('organization_contacts')
  .update({ website_url: 'http://insecure.example.com' })
  .eq('organization_id', promo.id);
check(!!badUrl, 'website links must be https', badUrl?.message);
const { data: anaContact } = await ana.client
  .from('organization_contacts')
  .select('organization_id')
  .eq('organization_id', promo.id);
check((anaContact ?? []).length === 0, 'pending contact details are hidden from other members');
await mo.client
  .from('organization_contacts')
  .update({ status: 'approved' })
  .eq('organization_id', promo.id);
const { data: stillPending } = await mo.client
  .from('organization_contacts')
  .select('status')
  .eq('organization_id', promo.id)
  .single();
check(
  stillPending?.status === 'pending',
  'managers cannot approve their own contact details',
  stillPending?.status,
);
const { error: anaReview } = await ana.client.rpc('review_organization_contact', {
  p_organization_id: promo.id,
  p_approve: true,
});
check(!!anaReview, 'only University Admins review contact details', anaReview?.message);
const { data: pendingList } = await dean.client.rpc('list_pending_organization_contacts');
check(
  (pendingList ?? []).some((c) => c.organization_id === promo.id),
  'admins see pending contact details in the review list',
);
const { error: approveErr } = await dean.client.rpc('review_organization_contact', {
  p_organization_id: promo.id,
  p_approve: true,
  p_reason: 'E2E ok',
});
const { data: anaApproved } = await ana.client
  .from('organization_contacts')
  .select('status')
  .eq('organization_id', promo.id);
check(
  !approveErr && anaApproved?.length === 1 && anaApproved[0].status === 'approved',
  'an admin approves contact details and they become public',
  approveErr?.message,
);
const { data: moDecision } = await mo.client
  .from('notifications')
  .select('title')
  .eq('title', 'Contact details approved');
check(moDecision?.length === 1, 'the owner is told about the contact decision');
await mo.client
  .from('organization_contacts')
  .update({ instagram_handle: 'promo.yardfest.edited' })
  .eq('organization_id', promo.id);
const { data: backPending } = await mo.client
  .from('organization_contacts')
  .select('status')
  .eq('organization_id', promo.id)
  .single();
const { data: anaAfterEdit } = await ana.client
  .from('organization_contacts')
  .select('organization_id')
  .eq('organization_id', promo.id);
check(
  backPending?.status === 'pending' && (anaAfterEdit ?? []).length === 0,
  'editing approved contact details sends them back to pending (hidden again)',
  backPending?.status,
);
const { error: rejectNoReason } = await dean.client.rpc('review_organization_contact', {
  p_organization_id: promo.id,
  p_approve: false,
});
check(!!rejectNoReason, 'rejecting contact details needs a reason', rejectNoReason?.message);
const { error: rejectErr } = await dean.client.rpc('review_organization_contact', {
  p_organization_id: promo.id,
  p_approve: false,
  p_reason: 'E2E: use the campus email',
});
const { data: moRejected } = await mo.client
  .from('notifications')
  .select('body')
  .eq('title', 'Contact details not approved');
check(
  !rejectErr && (moRejected ?? []).some((n) => n.body.includes('E2E: use the campus email')),
  'an admin rejects with a reason and the owner is told',
  rejectErr?.message,
);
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
check(!!anaOfficer, 'students cannot be officers', anaOfficer?.message);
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
const { error: fayOfficer } = await mo.client.rpc('add_organization_officer', {
  p_organization_id: promo.id,
  p_username: 'e2e_fay',
});
check(!fayOfficer, 'the owner adds Faculty as an officer (Advisor)', fayOfficer?.message);
const { error: alOfficer } = await mo.client.rpc('add_organization_officer', {
  p_organization_id: promo.id,
  p_username: 'e2e_al',
});
check(!!alOfficer, 'alumni cannot be officers', alOfficer?.message);
const { data: advisorList } = await ana.client.rpc('organization_officers', {
  p_organization_id: promo.id,
});
check(
  (advisorList ?? []).some((o) => o.username === 'e2e_fay' && o.account_type === 'faculty'),
  'the officer list shows the Faculty advisor’s account type',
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

// --- Visibility ---------------------------------------------------------
const { data: alSeesPromo } = await al.client.from('organizations').select('id').eq('id', promo.id);
const { data: alSeesLife } = await al.client.from('organizations').select('id').eq('id', life.id);
check(
  alSeesPromo?.length === 0 && alSeesLife?.length === 1,
  'alumni see school organizations, not Active Member organizations',
);
const { data: alDir } = await al.client.rpc('search_organizations', { p_query: 'E2E' });
check(
  (alDir ?? []).every((o) => o.kind === 'university') && (alDir ?? []).length >= 1,
  'the alumni directory lists only school organizations',
);

// --- Organization events ----------------------------------------------------------------
const { error: anaHijack } = await ana.client
  .from('events')
  .insert(eventRow(ana, 'E2E Not Theirs', { organization_id: promo.id }));
check(!!anaHijack, 'only managers can host events for an organization', anaHijack?.message);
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
const { data: lifeEvent, error: lifeEventErr } = await dean.client
  .from('events')
  .insert(eventRow(dean, 'E2E Welcome Week', { organization_id: life.id }))
  .select()
  .single();
check(!lifeEventErr, 'a University Admin hosts as the school organization', lifeEventErr?.message);
const { data: alSeesOrgEvent } = await al.client.from('events').select('id').eq('id', orgEvent.id);
check(alSeesOrgEvent?.length === 0, 'alumni still don’t see Active Member events');

// --- Officers moderate the organization's events ------------------------------------------
await ana.client
  .from('event_registrations')
  .insert({ event_id: orgEvent.id, user_id: ana.user.id, university_id: uni });
const { data: fayEditOrgEvent } = await fay.client
  .from('events')
  .update({ location_name: 'E2E Advisor Edit' })
  .eq('id', orgEvent.id)
  .select();
check(
  fayEditOrgEvent?.length === 1,
  'a Faculty officer can edit an organization event created by another officer',
);
const { data: fayGoing } = await fay.client
  .from('event_registrations')
  .select('user_id')
  .eq('event_id', orgEvent.id);
check(
  (fayGoing ?? []).length >= 1,
  'a Faculty officer sees the going list of the organization’s events',
);
const { data: anaEditOrgEvent } = await ana.client
  .from('events')
  .update({ location_name: 'E2E Hijack' })
  .eq('id', orgEvent.id)
  .select();
check(
  (anaEditOrgEvent ?? []).length === 0,
  'students outside the organization cannot edit its events',
);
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
const { data: stats, error: statsErr } = await mo.client.rpc('organization_analytics', {
  p_organization_id: promo.id,
});
check(
  !statsErr &&
    stats?.events_published === 1 &&
    stats.registrations === 1 &&
    stats.posts === 1 &&
    !Object.keys(stats).some((k) => k.includes('follower')),
  'organization analytics count events, registrations and posts',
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
check(
  Array.isArray(stats?.hype_man_tips) && stats.hype_man_tips.length >= 1,
  'managers get HYPE MAN tips with organization analytics',
  JSON.stringify(stats?.hype_man_tips),
);
const { data: anaTips } = await ana.client.rpc('my_event_analytics');
check(!anaTips, 'students cannot get HYPE MAN analytics tips');

// --- Home: organization-hosted events -------------------------------------------------------
const { data: homeOrgEvents, error: homeOrgErr } = await ana.client
  .from('events')
  .select('id, host_name, organization_id')
  .not('organization_id', 'is', null)
  .eq('status', 'published')
  .gt('ends_at', new Date().toISOString());
check(
  !homeOrgErr &&
    homeOrgEvents?.some((e) => e.id === orgEvent.id && e.host_name === 'E2E Promoters'),
  'Home can list organization-hosted events, labeled with the organization name',
  homeOrgErr?.message,
);
const { data: alHomeOrgEvents } = await al.client
  .from('events')
  .select('id, organization_id')
  .not('organization_id', 'is', null)
  .eq('status', 'published');
check(
  !(alHomeOrgEvents ?? []).some((e) => e.id === orgEvent.id) &&
    (alHomeOrgEvents ?? []).some((e) => e.id === lifeEvent?.id),
  'alumni see school organization events on Home, not Active Member ones',
);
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
