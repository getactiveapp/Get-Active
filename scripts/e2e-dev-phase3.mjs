// End-to-end check of Phase 3 against the DEV Supabase project through the
// real Auth, PostgREST, Storage and Realtime APIs (publishable key only).
// Test users are created and deleted by SQL around this script; see
// docs/HOME_AND_PROFILE.md. Usage: node --env-file=.env scripts/e2e-dev-phase3.mjs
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

// 1x1 JPEG
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
  'base64',
);

const ana = await signIn('e2e-ana.csu@centralstate.edu');
const ben = await signIn('e2e-ben.csu@centralstate.edu');
const dean = await signIn('e2e-dean@centralstate.edu');

const { data: profile } = await ana.client
  .from('profiles')
  .select('*')
  .eq('id', ana.user.id)
  .single();
const uni = profile.university_id;

// Interests
const { data: catalog, error: catErr } = await ana.client
  .from('interests')
  .select('key')
  .order('sort_order');
check(!catErr && catalog.length === 37, 'interest catalog loads', catErr?.message);
const { error: intErr } = await ana.client
  .from('profile_interests')
  .insert(['basketball', 'tech'].map((k) => ({ user_id: ana.user.id, interest_key: k })));
check(!intErr, 'member saves interests', intErr?.message);
const { data: seenByBen } = await ben.client
  .from('profile_interests')
  .select('interest_key')
  .eq('user_id', ana.user.id);
check(seenByBen?.length === 2, 'classmate sees those interests');

// Notifications + preferences
const { data: welcome } = await ana.client.from('notifications').select('*');
check(
  welcome?.length === 1 && welcome[0].title === 'You’re verified',
  'welcome notification delivered',
);
const { count: unread } = await ana.client
  .from('notifications')
  .select('id', { count: 'exact', head: true })
  .is('read_at', null);
check(unread === 1, 'unread count via head query', String(unread));
const { data: marked } = await ana.client.rpc('mark_all_notifications_read');
check(marked === 1, 'mark all read');
const { error: prefErr } = await ana.client
  .from('notification_preferences')
  .upsert({ user_id: ana.user.id, category: 'posts', in_app_enabled: false });
check(!prefErr, 'preference saved', prefErr?.message);
// Event reminders stay on in the app (always-on since 1500).
const { error: remindersOffErr } = await ana.client
  .from('notification_preferences')
  .upsert({ user_id: ana.user.id, category: 'event_reminders', in_app_enabled: false });
check(!!remindersOffErr, 'event reminders cannot be turned off in the app');
const { error: accountOffErr } = await ana.client
  .from('notification_preferences')
  .upsert({ user_id: ana.user.id, category: 'account', in_app_enabled: false });
check(!!accountOffErr, 'account notifications cannot be disabled');
const { error: forgeErr } = await ana.client
  .from('notifications')
  .insert({ user_id: ana.user.id, category: 'account', title: 'Forged' });
check(!!forgeErr, 'client cannot create notifications');

// Profile photo
const path = `${uni}/${ana.user.id}/e2e-${Date.now()}.jpg`;
const { error: upErr } = await ana.client.storage
  .from('avatars')
  .upload(path, JPEG, { contentType: 'image/jpeg' });
check(!upErr, 'upload own profile photo', upErr?.message);
const { error: badUpErr } = await ana.client.storage
  .from('avatars')
  .upload(`${uni}/${ben.user.id}/evil.jpg`, JPEG, { contentType: 'image/jpeg' });
check(!!badUpErr, 'cannot upload into another member’s folder');
const { error: typeErr } = await ana.client.storage
  .from('avatars')
  .upload(`${uni}/${ana.user.id}/note.txt`, Buffer.from('hi'), { contentType: 'text/plain' });
check(!!typeErr, 'non-image uploads are refused by the bucket');
const { error: setErr } = await ana.client
  .from('profiles')
  .update({ avatar_path: path })
  .eq('id', ana.user.id);
check(!setErr, 'avatar_path saved', setErr?.message);
const { data: signed, error: signErr } = await ben.client.storage
  .from('avatars')
  .createSignedUrl(path, 60);
const fetched = signed ? await fetch(signed.signedUrl) : null;
check(
  !signErr && fetched?.status === 200,
  'classmate can view the photo via signed URL',
  signErr?.message,
);

// Active Member application -> approval -> realtime notification
let realtimeTitle = null;
const channel = ben.client.channel('e2e-notifications').on(
  'postgres_changes',
  {
    event: 'INSERT',
    schema: 'public',
    table: 'notifications',
    filter: `user_id=eq.${ben.user.id}`,
  },
  (payload) => {
    realtimeTitle = payload.new.title;
  },
);
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('realtime subscribe timeout')), 15000);
  channel.subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      clearTimeout(t);
      resolve();
    }
  });
});
// Realtime needs a moment after SUBSCRIBED before postgres_changes flow.
await new Promise((r) => setTimeout(r, 4000));
const { error: applyErr } = await ben.client.from('active_member_applications').insert({
  applicant_id: ben.user.id,
  university_id: uni,
  organization_name: 'E2E Robotics',
  organization_category: 'Club',
  applicant_role_title: 'Founder',
  description: 'End-to-end test application, deleted after the run.',
});
check(!applyErr, 'student applies for Active Member', applyErr?.message);
const { data: queue } = await dean.client.rpc('list_pending_active_member_applications');
const { error: reviewErr } = await dean.client.rpc('review_active_member_application', {
  p_application_id: queue?.[0]?.application_id,
  p_approve: true,
  p_notes: 'E2E',
});
check(!reviewErr, 'admin approves', reviewErr?.message);
for (let i = 0; i < 30 && !realtimeTitle; i++) await new Promise((r) => setTimeout(r, 500));
check(
  realtimeTitle === 'You’re an Active Member',
  'approval notification arrives over Realtime',
  realtimeTitle ?? 'none',
);
await ben.client.removeChannel(channel);
const { data: anaSeesRealtime } = await ana.client
  .from('notifications')
  .select('id')
  .eq('user_id', ben.user.id);
check(anaSeesRealtime?.length === 0, 'members cannot read others’ notifications');

// Search
const { data: hits, error: searchErr } = await ana.client.rpc('search_campus', {
  p_query: 'robot',
});
check(
  !searchErr &&
    hits?.some(
      (h) => h.kind === 'active_member' && h.title === 'E2E Ben' && h.subtitle === 'E2E Robotics',
    ) &&
    // Since Phase 6 the approval also creates the organization profile, which search lists too.
    hits?.every((h) => h.kind === 'active_member' || h.kind === 'organization'),
  'search finds the new Active Member by organization',
  JSON.stringify(hits),
  searchErr?.message,
);

// Cleanup of storage through the API (Storage forbids direct table deletes).
const { error: rmErr } = await ana.client.storage.from('avatars').remove([path]);
check(!rmErr, 'member deletes own photo', rmErr?.message);
await ana.client.from('profiles').update({ avatar_path: null }).eq('id', ana.user.id);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
