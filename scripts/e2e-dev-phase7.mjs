// End-to-end check of Phase 7 (social: campus feed, Next Door, likes, hides, sharing,
// Friend Finder, reports and moderation, blocks, search) against the DEV Supabase project
// through the real Auth and PostgREST APIs (publishable key only).
// Test users come from the setup block of scripts/e2e-dev-phase4.sql and are deleted with
// its teardown block (see scripts/e2e-dev-phase7.sql).
// Usage: node --env-file=.env scripts/e2e-dev-phase7.mjs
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
const mo = await signIn('e2e-mo.csu@centralstate.edu'); // Active Member
const al = await signIn('e2e-al@example.com'); // alumni
const ari = await signIn('e2e-ari@example.com'); // Active Alum

const { data: me } = await fay.client.from('profiles').select('*').eq('id', fay.user.id).single();
const uni = me.university_id;
const later = (days, hours = 0) => new Date(Date.now() + days * 86400000 + hours * 3600000);
const feedIds = async (who, scope = 'latest') => {
  const { data, error } = await who.client.rpc('campus_feed', { p_scope: scope, p_limit: 50 });
  if (error) return { error };
  return { ids: data.map((r) => r.post_id), rows: data };
};

// --- Setup: an event Ana is going to, interests and class years --------------------
const { data: jazz, error: evErr } = await fay.client
  .from('events')
  .insert({
    university_id: uni,
    created_by: fay.user.id,
    host_name: 'ignored',
    title: 'E2E Jazz Night',
    description: 'End-to-end test event on the Yard, deleted after the run.',
    category: 'arts',
    tags: ['music'],
    starts_at: later(2).toISOString(),
    ends_at: later(2, 2).toISOString(),
    location_name: 'The Yard',
    location_address: '1 Main St, Wilberforce, OH',
    status: 'published',
  })
  .select()
  .single();
check(!evErr, 'Faculty publishes a school event', evErr?.message);
for (const who of [ana, ben]) {
  await who.client
    .from('event_registrations')
    .insert({ event_id: jazz.id, user_id: who.user.id, university_id: uni });
  await who.client
    .from('profile_interests')
    .insert({ user_id: who.user.id, interest_key: 'music' });
  await who.client.from('profiles').update({ graduation_year: 2028 }).eq('id', who.user.id);
}

// --- Posting rules and Next Door --------------------------------------------------------
const newPost = (who, body, extra = {}) =>
  who.client
    .from('posts')
    .insert({ university_id: uni, author_id: who.user.id, body, ...extra })
    .select()
    .single();
const { error: anaPost } = await newPost(ana, 'E2E student post');
check(!!anaPost, 'students cannot post', anaPost?.message);
const { data: fayPost } = await newPost(fay, 'E2E Jazz Night this week, come through!', {
  event_id: jazz.id,
});
const { data: moPost } = await newPost(mo, 'E2E party Saturday, pull up!');
const { data: moNextDoor, error: ndErr } = await newPost(
  mo,
  'E2E best study spot? Library 2nd floor.',
  {
    next_door_topic: 'recommendation',
  },
);
check(
  !ndErr && moNextDoor?.next_door_topic === 'recommendation',
  'an Active Member posts to Next Door',
  ndErr?.message,
);
const { error: ariNd } = await newPost(ari, 'E2E alum on Next Door', {
  next_door_topic: 'discussion',
});
check(!!ariNd, 'Active Alum cannot post to Next Door', ariNd?.message);
const { data: ariPost } = await newPost(ari, 'E2E alumni mixer at homecoming');
check(
  fayPost?.audience === 'university' &&
    ariPost?.audience === 'university' &&
    moPost?.audience === 'member',
  'audience is set by the server (school vs Active Member)',
);
const { error: counterErr } = await fay.client
  .from('posts')
  .update({ like_count: 999 })
  .eq('id', fayPost.id);
check(!!counterErr, 'authors cannot change counters', counterErr?.message);

// --- Campus feed ------------------------------------------------------------------------
const alFeed = await feedIds(al);
check(
  alFeed.ids?.includes(fayPost.id) &&
    alFeed.ids.includes(ariPost.id) &&
    !alFeed.ids.includes(moPost.id) &&
    !alFeed.ids.includes(moNextDoor.id),
  'alumni feed: school posts only (no Active Member or Next Door posts)',
);
const { error: alNd } = await al.client.rpc('campus_feed', { p_scope: 'next_door' });
check(!!alNd, 'alumni cannot open Next Door', alNd?.message);
const anaFeed = await feedIds(ana, 'for_you');
check(
  anaFeed.rows?.[0]?.post_id === fayPost.id && anaFeed.rows[0].reason === 'You’re going',
  'For you ranks the post about an event Ana is going to first, with the reason',
  JSON.stringify(anaFeed.rows?.slice(0, 2)),
);
const anaNd = await feedIds(ana, 'next_door');
check(anaNd.ids?.length === 1 && anaNd.ids[0] === moNextDoor.id, 'Next Door lists community posts');
const { error: followErr } = await ana.client.rpc('campus_feed', { p_scope: 'following' });
check(!!followErr, 'there is no following feed', followErr?.message);

// --- Likes and hides --------------------------------------------------------------------------
const { error: likeErr } = await ana.client
  .from('post_likes')
  .insert({ post_id: fayPost.id, user_id: ana.user.id });
await al.client.from('post_likes').insert({ post_id: fayPost.id, user_id: al.user.id });
const { error: alLikeMo } = await al.client
  .from('post_likes')
  .insert({ post_id: moPost.id, user_id: al.user.id });
const { data: liked } = await ben.client
  .from('posts')
  .select('like_count')
  .eq('id', fayPost.id)
  .single();
check(!likeErr && liked?.like_count === 2, 'likes are counted by the database', likeErr?.message);
check(!!alLikeMo, 'alumni cannot like Active Member posts', alLikeMo?.message);
const { data: whoLiked } = await ben.client
  .from('post_likes')
  .select('*')
  .eq('post_id', fayPost.id);
check(whoLiked?.length === 0, 'nobody can list who liked a post');
const { data: mine } = await ana.client.rpc('my_post_likes', {
  p_post_ids: [fayPost.id, moPost.id],
});
check(mine?.length === 1 && mine[0] === fayPost.id, 'my_post_likes returns my own likes');
await ana.client.from('post_hides').insert({ post_id: moPost.id, user_id: ana.user.id });
const anaAfterHide = await feedIds(ana);
check(!anaAfterHide.ids?.includes(moPost.id), 'a hidden post leaves that member’s feed');

// --- Friend Finder ------------------------------------------------------------------------
const { error: offErr } = await ana.client.rpc('friend_finder_matches', {});
check(!!offErr, 'Friend Finder is off until turned on', offErr?.message);
for (const who of [ana, ben]) {
  const { error } = await who.client.from('friend_finder_settings').upsert({
    user_id: who.user.id,
    university_id: uni,
    discoverable: true,
    show_shared_events: true,
    intro: 'E2E',
  });
  if (error) check(false, 'turn on Friend Finder', error.message);
}
const { error: alFf } = await al.client
  .from('friend_finder_settings')
  .insert({ user_id: al.user.id, university_id: uni, discoverable: true });
check(!!alFf, 'alumni do not have Friend Finder', alFf?.message);
const { data: matches } = await ana.client.rpc('friend_finder_matches', {});
const benMatch = matches?.find((m) => m.user_id === ben.user.id);
check(
  benMatch?.shared_interests?.includes('Music') &&
    benMatch.shared_events?.includes('E2E Jazz Night') &&
    benMatch.same_class_year,
  'Ana matches Ben by interest, a shared event and class year',
  JSON.stringify(benMatch),
);
check(!matches?.some((m) => m.user_id === fay.user.id), 'students don’t match Faculty');
const { data: reqStatus } = await ana.client.rpc('request_connection', { p_user_id: ben.user.id });
const { data: benConns } = await ben.client.rpc('my_connections');
const incoming = benConns?.find((c) => c.user_id === ana.user.id && c.direction === 'received');
const { data: accepted } = await ben.client.rpc('respond_connection', {
  p_connection_id: incoming?.connection_id,
  p_accept: true,
});
check(reqStatus === 'pending' && accepted === 'accepted', 'Ana asks to connect and Ben accepts');
const { data: benNotes } = await ben.client
  .from('notifications')
  .select('category, data')
  .eq('category', 'friend_finder');
check(
  benNotes?.length === 1 && benNotes[0].data.route === '/friend-finder',
  'Ben got a Friend Finder notification',
);

// --- Sharing --------------------------------------------------------------------------------
const { data: ext } = await ana.client.rpc('share_post', { p_post_id: fayPost.id });
const { data: inApp } = await ana.client.rpc('share_post', {
  p_post_id: fayPost.id,
  p_recipient_ids: [ben.user.id],
});
check(ext === 1 && inApp === 1, 'Ana shares outside the app and with Ben');
const { data: shareNote } = await ben.client
  .from('notifications')
  .select('data')
  .eq('category', 'shared_posts');
check(
  shareNote?.[0]?.data?.route === `/posts/${fayPost.id}`,
  'Ben’s shared-post notification opens the post',
);
const { error: shareFayErr } = await ana.client.rpc('share_post', {
  p_post_id: fayPost.id,
  p_recipient_ids: [fay.user.id],
});
check(!!shareFayErr, 'posts can be shared in the app only with connections', shareFayErr?.message);
const { data: shared } = await ana.client
  .from('posts')
  .select('share_count')
  .eq('id', fayPost.id)
  .single();
check(shared?.share_count === 2, 'share count is maintained by the database');

// --- Reports and moderation -------------------------------------------------------------
for (const who of [ana, ben, fay]) {
  const { error } = await who.client.rpc('report_content', {
    p_reason: 'spam',
    p_post_id: moNextDoor.id,
  });
  if (error) check(false, 'report', error.message);
}
const { data: hiddenForBen } = await ben.client.from('posts').select('id').eq('id', moNextDoor.id);
const { data: moSees } = await mo.client
  .from('posts')
  .select('under_review_at')
  .eq('id', moNextDoor.id)
  .single();
check(
  hiddenForBen?.length === 0 && !!moSees?.under_review_at,
  '3 reports hide the post for review (author still sees it)',
);
const { error: queueErr } = await ana.client.rpc('list_open_reports');
check(!!queueErr, 'members cannot see the report queue', queueErr?.message);
const { data: queue } = await dean.client.rpc('list_open_reports');
const item = queue?.find((q) => q.post_id === moNextDoor.id);
check(
  item?.report_count === 3 && item.post_under_review,
  'the University Admin sees the grouped report',
);
const { data: dismissed } = await dean.client.rpc('resolve_report', {
  p_report_id: item?.report_ids?.[0],
  p_action: 'dismiss',
});
const { data: backForBen } = await ben.client.from('posts').select('id').eq('id', moNextDoor.id);
check(dismissed === 3 && backForBen?.length === 1, 'dismissing makes the post visible again');
const { data: newReport } = await ben.client.rpc('report_content', {
  p_reason: 'harassment',
  p_post_id: moPost.id,
  p_details: 'E2E',
});
const { error: noNote } = await dean.client.rpc('resolve_report', {
  p_report_id: newReport,
  p_action: 'remove_post',
});
check(!!noNote, 'removing a post needs a note', noNote?.message);
const { error: removeErr } = await dean.client.rpc('resolve_report', {
  p_report_id: newReport,
  p_action: 'remove_post',
  p_note: 'E2E: not allowed.',
});
const { data: moGone } = await mo.client.from('posts').select('id').eq('id', moPost.id);
const { data: moNote } = await mo.client
  .from('notifications')
  .select('title')
  .eq('title', 'Your post was removed');
check(
  !removeErr && moGone?.length === 0 && moNote?.length === 1,
  'the admin removes the post and the author is told',
  removeErr?.message,
);
const { data: benUserReport, error: userReportErr } = await ben.client.rpc('report_content', {
  p_reason: 'impersonation',
  p_user_id: mo.user.id,
  p_details: 'E2E',
});
check(!userReportErr && !!benUserReport, 'members can report a member', userReportErr?.message);

// --- Blocking --------------------------------------------------------------------------------
await ben.client
  .from('user_blocks')
  .insert({ blocker_id: ben.user.id, blocked_id: mo.user.id, university_id: uni });
const { data: benSeesMo } = await ben.client.from('posts').select('id').eq('author_id', mo.user.id);
const { data: moSeesBen } = await mo.client.from('user_blocks').select('*');
check(
  benSeesMo?.length === 0 && moSeesBen?.length === 0,
  'blocking hides posts; the blocked member isn’t told',
);
await ben.client
  .from('user_blocks')
  .insert({ blocker_id: ben.user.id, blocked_id: ana.user.id, university_id: uni });
const { data: anaConns } = await ana.client.rpc('my_connections');
check(
  !anaConns?.some((c) => c.user_id === ben.user.id),
  'blocking ends the Friend Finder connection',
);
const { data: blockedList } = await ben.client.rpc('my_blocked_members');
check(blockedList?.length === 2, 'members see who they blocked');
await ben.client.from('user_blocks').delete().eq('blocker_id', ben.user.id);
const { data: benSeesMoAgain } = await ben.client
  .from('posts')
  .select('id')
  .eq('author_id', mo.user.id);
check(benSeesMoAgain?.length === 1, 'unblocking restores the posts');

// --- Search -------------------------------------------------------------------------------------
const { data: found } = await ana.client.rpc('search_campus', { p_query: 'study spot' });
const { data: alFound } = await al.client.rpc('search_campus', { p_query: 'study spot' });
check(
  found?.some((r) => r.kind === 'post' && r.id === moNextDoor.id) &&
    !alFound?.some((r) => r.kind === 'post'),
  'campus search finds posts with the same visibility rules',
);

const anon = createClient(url, key, { auth: { persistSession: false } });
const { error: anonFeed } = await anon.rpc('campus_feed', {});
check(!!anonFeed, 'signed-out callers have no feed', anonFeed?.message);

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
