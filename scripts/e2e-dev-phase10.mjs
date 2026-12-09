// End-to-end check of Phase 10 (Faculty / Staff / University Admin) against the DEV Supabase
// project, with each member's own JWT so RLS and the RPCs' permission checks apply.
// Setup and teardown SQL: scripts/e2e-dev-phase10.sql.
//   node --env-file=.env scripts/e2e-dev-phase10.mjs
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) throw new Error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY');
if (!url.includes('vewkyqyamwawyxflxiln'))
  throw new Error('Refusing to run against anything but DEV');

const PASSWORD = 'E2eTestPass2026';
const EVENT = 'e2e00000-0000-4000-8000-0000000e0e01';
const results = [];
const check = (ok, label, detail = '') => {
  results.push({ ok: Boolean(ok), label });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
};
const denied = (r) => Boolean(r.error);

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
const fay = await signIn('e2e-fay@centralstate.edu'); // faculty, hosts the e2e event
const dean = await signIn('e2e-dean@centralstate.edu'); // staff + University Admin
const mo = await signIn('e2e-mo.csu@centralstate.edu'); // Active Member
const al = await signIn('e2e-al@example.com'); // alumni
const ari = await signIn('e2e-ari@example.com'); // Active Alum
const { data: me } = await ana.client
  .from('profiles')
  .select('university_id')
  .eq('id', ana.user.id)
  .single();
const uni = me.university_id;

// --- Activity + analytics (aggregate only)
for (const who of [ana, ben, fay]) await who.client.rpc('record_activity');
const again = await ana.client.rpc('record_activity');
check(!again.error, 'record_activity is idempotent per day', again.error?.message);
const deanA = await dean.client.rpc('university_analytics', { p_days: 30 });
check(
  !deanA.error && deanA.data.active_users.today >= 3,
  'Admins see active members today (counts only)',
  deanA.error?.message ?? String(deanA.data?.active_users?.today),
);
check(
  !JSON.stringify(deanA.data ?? {}).includes('e2e-ana'),
  'Analytics never include member emails',
);
const fayA = await fay.client.rpc('university_analytics', { p_days: 90 });
check(!fayA.error && fayA.data.period_days === 90, 'Faculty see university analytics');
check(
  denied(await fay.client.rpc('university_analytics', { p_days: 5 })),
  'Only 7/30/90/365-day windows are accepted',
);
for (const [name, who] of [
  ['student', ana],
  ['Active Member', mo],
  ['alumni', al],
  ['Active Alum', ari],
]) {
  check(
    denied(await who.client.rpc('university_analytics', { p_days: 30 })),
    `No university analytics for ${name}`,
  );
}

// --- Dashboard overview: queues only for permitted roles
const ovDean = await dean.client.rpc('dashboard_overview');
check(
  !ovDean.error && ovDean.data.is_university_admin && ovDean.data.queues.pending_accounts !== null,
  'Admin overview includes moderation queues',
  ovDean.error?.message,
);
const ovFay = await fay.client.rpc('dashboard_overview');
check(
  !ovFay.error &&
    ovFay.data.my_events &&
    ovFay.data.queues.pending_accounts === null &&
    ovFay.data.queues.content_reports === null,
  'Faculty overview: own events, no moderation queues',
);
const ovAna = await ana.client.rpc('dashboard_overview');
check(
  !ovAna.error && ovAna.data.my_events === null && ovAna.data.university_analytics === false,
  'Student overview has nothing to manage',
  ovAna.error?.message,
);

// --- Members and roles (University Admin only)
check(denied(await fay.client.rpc('admin_list_members', {})), 'Faculty can’t list members');
check(
  denied(await ana.client.rpc('admin_member', { p_user_id: fay.user.id })),
  'Students can’t open a member',
);
const list = await dean.client.rpc('admin_list_members', { p_search: 'e2e', p_limit: 50 });
check(!list.error && list.data.length >= 7, 'Admins search members', list.error?.message);
const det = await dean.client.rpc('admin_member', { p_user_id: fay.user.id });
check(!det.error && det.data.email === 'e2e-fay@centralstate.edu', 'Admins see member details');

check(
  denied(
    await dean.client.rpc('admin_set_university_admin', {
      p_user_id: ana.user.id,
      p_make: true,
      p_reason: 'E2E try',
    }),
  ),
  'Students can’t be appointed University Admin',
);
check(
  denied(
    await dean.client.rpc('admin_set_university_admin', {
      p_user_id: fay.user.id,
      p_make: true,
      p_reason: 'x',
    }),
  ),
  'A reason is required',
);
const appoint = await dean.client.rpc('admin_set_university_admin', {
  p_user_id: fay.user.id,
  p_make: true,
  p_reason: 'E2E appoint',
});
check(!appoint.error, 'Admin appoints verified Faculty', appoint.error?.message);
const { data: fayPerms } = await fay.client.rpc('my_permissions');
check(
  fayPerms?.some((p) => p.permission === 'audit_log.view'),
  'The new admin gets admin permissions',
);
const demote = await fay.client.rpc('admin_set_university_admin', {
  p_user_id: fay.user.id,
  p_make: false,
  p_reason: 'E2E self',
});
check(!demote.error, 'An admin can step down while another admin remains', demote.error?.message);
await dean.client.rpc('admin_set_university_admin', {
  p_user_id: fay.user.id,
  p_make: true,
  p_reason: 'E2E appoint again',
});
const remove = await dean.client.rpc('admin_set_university_admin', {
  p_user_id: fay.user.id,
  p_make: false,
  p_reason: 'E2E remove',
});
check(!remove.error, 'Admin removes the admin role', remove.error?.message);
const lastAdmin = await dean.client.rpc('admin_set_university_admin', {
  p_user_id: dean.user.id,
  p_make: false,
  p_reason: 'E2E last',
});
check(lastAdmin.error, 'The last University Admin can’t step down', lastAdmin.error?.message);
check(
  denied(
    await fay.client.rpc('admin_set_university_admin', {
      p_user_id: dean.user.id,
      p_make: false,
      p_reason: 'E2E not admin',
    }),
  ),
  'Non-admins can’t remove admins',
);

const grant = await dean.client.rpc('admin_grant_permission', {
  p_user_id: mo.user.id,
  p_permission: 'applications.review_active_member',
  p_expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
  p_reason: 'E2E helps review',
});
check(!grant.error, 'Admin grants a permission with an end date', grant.error?.message);
const { data: moPerms } = await mo.client.rpc('my_permissions');
check(
  moPerms?.some((p) => p.permission === 'applications.review_active_member'),
  'The grant takes effect',
);
check(
  denied(
    await dean.client.rpc('admin_grant_permission', {
      p_user_id: mo.user.id,
      p_permission: 'roles.manage',
      p_expires_at: null,
      p_reason: 'E2E nope',
    }),
  ),
  'Admin-only permissions can’t be granted individually',
);
const moDet = await dean.client.rpc('admin_member', { p_user_id: mo.user.id });
const grantId = moDet.data?.grants?.[0]?.id;
const revoke = await dean.client.rpc('admin_revoke_permission', {
  p_grant_id: grantId,
  p_reason: 'E2E done',
});
check(!revoke.error, 'Admin revokes the grant', revoke.error?.message);

const toStaff = await dean.client.rpc('admin_change_account_type', {
  p_user_id: fay.user.id,
  p_account_type: 'staff',
  p_reason: 'E2E switch',
});
check(!toStaff.error, 'Admin switches Faculty → Staff', toStaff.error?.message);
check(
  denied(
    await dean.client.rpc('admin_change_account_type', {
      p_user_id: ana.user.id,
      p_account_type: 'faculty',
      p_reason: 'E2E nope',
    }),
  ),
  'Students can’t be switched to Faculty',
);
await dean.client.rpc('admin_change_account_type', {
  p_user_id: fay.user.id,
  p_account_type: 'faculty',
  p_reason: 'E2E switch back',
});

const unverify = await dean.client.rpc('admin_set_verification', {
  p_user_id: ben.user.id,
  p_verified: false,
  p_reason: 'E2E serious violation',
});
check(!unverify.error, 'Admin removes a member’s verification', unverify.error?.message);
const { data: benPerms } = await ben.client.rpc('my_permissions');
check((benPerms ?? []).length === 0, 'Without verification the member has no permissions');
const restore = await dean.client.rpc('admin_set_verification', {
  p_user_id: ben.user.id,
  p_verified: true,
  p_reason: 'E2E appeal accepted',
});
check(!restore.error, 'Admin restores verification', restore.error?.message);

// --- University settings and email rules (RLS + triggers)
const { data: before } = await dean.client.from('universities').select('*').eq('id', uni).single();
const fayUpd = await fay.client
  .from('universities')
  .update({ yard_boundary_m: 999 })
  .eq('id', uni)
  .select('id');
check(!fayUpd.error && fayUpd.data.length === 0, 'Faculty can’t change campus settings');
const badTz = await dean.client
  .from('universities')
  .update({ timezone: 'Mars/Base' })
  .eq('id', uni)
  .select('id');
check(badTz.error, 'Invalid time zones are refused');
const slug = await dean.client
  .from('universities')
  .update({ slug: 'e2e-slug' })
  .eq('id', uni)
  .select('id');
check(slug.error, 'Admins can’t change the school’s slug');
const upd = await dean.client
  .from('universities')
  .update({ yard_boundary_m: 1700 })
  .eq('id', uni)
  .select('yard_boundary_m');
check(
  !upd.error && upd.data[0]?.yard_boundary_m === 1700,
  'Admin changes the Yard boundary',
  upd.error?.message,
);
await dean.client
  .from('universities')
  .update({ yard_boundary_m: before.yard_boundary_m })
  .eq('id', uni);

const badRule = await dean.client.from('university_email_rules').insert({
  university_id: uni,
  account_type: 'faculty',
  domain: 'e2e-test.edu',
  example: 'someone@other.edu',
});
check(badRule.error, 'An email rule’s example must fit the rule');
const rule = await dean.client
  .from('university_email_rules')
  .insert({
    university_id: uni,
    account_type: 'faculty',
    domain: 'e2e-test.edu',
    example: 'prof@e2e-test.edu',
  })
  .select('id')
  .single();
check(!rule.error, 'Admin adds an email rule', rule.error?.message);
const del = await dean.client
  .from('university_email_rules')
  .delete()
  .eq('id', rule.data?.id)
  .select('id');
check(!del.error && del.data.length === 1, 'Admin removes the email rule');
const { data: studentRules } = await dean.client
  .from('university_email_rules')
  .select('id')
  .eq('university_id', uni)
  .eq('account_type', 'student');
if (studentRules?.length === 1) {
  const lastStudent = await dean.client
    .from('university_email_rules')
    .delete()
    .eq('id', studentRules[0].id)
    .select('id');
  check(lastStudent.error, 'The last student email rule can’t be removed');
}
const { data: lim } = await dean.client
  .from('university_organization_limits')
  .select('*')
  .eq('university_id', uni)
  .single();
const limUpd = await dean.client
  .from('university_organization_limits')
  .update({ max_officers_per_organization: lim.max_officers_per_organization + 1 })
  .eq('university_id', uni)
  .select('university_id');
check(!limUpd.error && limUpd.data.length === 1, 'Admin changes organization limits');
await dean.client
  .from('university_organization_limits')
  .update({ max_officers_per_organization: lim.max_officers_per_organization })
  .eq('university_id', uni);

// --- Events and attendance corrections
const evs = await fay.client.rpc('admin_event_list', { p_scope: 'past', p_search: 'E2E Admin' });
check(
  !evs.error && evs.data[0]?.id === EVENT && evs.data[0].removed_check_ins === 1,
  'Faculty see all events with counts only',
  evs.error?.message,
);
check(!('attendees' in (evs.data?.[0] ?? {})), 'The event list carries no attendee names');
check(
  denied(await ana.client.rpc('admin_event_list', { p_scope: 'past' })),
  'Students can’t list all events',
);
const { data: att } = await dean.client
  .from('event_attendance')
  .select('id, status')
  .eq('event_id', EVENT);
const attId = att?.[0]?.id;
check(
  denied(
    await fay.client.rpc('reinstate_attendance', {
      p_attendance_id: attId,
      p_reason: 'E2E host try',
    }),
  ),
  'Hosts can’t restore check-ins',
);
const rein = await dean.client.rpc('reinstate_attendance', {
  p_attendance_id: attId,
  p_reason: 'E2E removed by mistake',
});
check(!rein.error, 'Admin restores a removed check-in', rein.error?.message);
const { data: att2 } = await ana.client
  .from('event_attendance')
  .select('status, revoked_at')
  .eq('event_id', EVENT)
  .single();
check(
  att2?.status === 'verified' && att2.revoked_at === null,
  'The member’s check-in counts again',
);
const { data: notes } = await ana.client
  .from('notifications')
  .select('title')
  .like('title', 'Check-in restored%');
check(notes?.length === 1, 'The member is told');
const corr = await dean.client.rpc('attendance_corrections', { p_event_id: EVENT });
check(
  !corr.error && corr.data.some((c) => c.action === 'attendance.reinstated'),
  'Admins see the correction history',
);
check(
  denied(await fay.client.rpc('attendance_corrections', { p_event_id: EVENT })),
  'Hosts can’t read the correction history',
);

// --- Audit log
const audit = await dean.client.rpc('admin_audit_log', { p_limit: 100 });
const actions = new Set((audit.data ?? []).map((r) => r.action));
for (const a of [
  'admin.appointed',
  'admin.removed',
  'permission.granted',
  'permission.revoked',
  'account.type_changed',
  'account.verification_removed',
  'account.verification_restored',
  'university.settings_changed',
  'university.email_rule_added',
  'university.email_rule_removed',
  'organization.limits_changed',
  'attendance.reinstated',
]) {
  check(actions.has(a), `Audit log records ${a}`);
}
const cat = await dean.client.rpc('admin_audit_log', { p_category: 'admin' });
check(
  !cat.error && cat.data.every((r) => r.action.startsWith('admin.')),
  'Audit log filters by category',
);
check(denied(await fay.client.rpc('admin_audit_log', {})), 'Non-admins can’t read the audit log');

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
