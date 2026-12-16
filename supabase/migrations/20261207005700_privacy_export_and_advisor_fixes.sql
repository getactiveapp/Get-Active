-- 5700: Phase 13 (security / privacy / safety), part 3: "Download my data" and advisor fixes.
--
-- * export_my_data(): a member's own Get Active data as JSON (spec §21 privacy controls, §55
--   data handling). Other members' private details are never included: people appear by display
--   name only where the member already sees them (connections, blocks), reports the member filed
--   never name the moderator, and reports about the member aren't included (to protect
--   reporters). Push tokens are left out. 5 exports a day, each one in the audit log.
-- * Advisor fixes: covering indexes for the 5 unindexed foreign keys; one permissive policy per
--   table / role / action where there were several (same access, written as one policy; the
--   profiles and profile_interests ones are in 5600); pg_net moved out of the public schema.

-- -----------------------------------------------------------------------------
-- 1. Download my data
-- -----------------------------------------------------------------------------
create or replace function public.export_my_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_university uuid;
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select university_id into v_university from public.profiles where id = v_uid;
  if v_university is null then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('export:' || v_uid::text, 0));
  if (select count(*) from public.audit_log a
      where a.actor_id = v_uid and a.action = 'account.data_exported'
        and a.created_at > now() - interval '1 day') >= 5 then
    raise exception 'You can download your data up to 5 times a day' using errcode = '54000';
  end if;

  v_out := jsonb_build_object(
    'format', 'get-active-export-v1',
    'exported_at', now(),
    'account', (select to_jsonb(p) || jsonb_build_object(
                  'email', (select u.email from auth.users u where u.id = v_uid),
                  'university', (select un.name from public.universities un where un.id = p.university_id))
                from public.profiles p where p.id = v_uid),
    'interests', coalesce((select jsonb_agg(i.interest_key order by i.interest_key)
                           from public.profile_interests i where i.user_id = v_uid), '[]'),
    'notification_settings', (select to_jsonb(s) - 'user_id' from public.notification_settings s where s.user_id = v_uid),
    'notification_preferences', coalesce((select jsonb_agg(to_jsonb(n) - 'user_id')
                           from public.notification_preferences n where n.user_id = v_uid), '[]'),
    'event_reminder_preferences', coalesce((select jsonb_agg(to_jsonb(n) - 'user_id')
                           from public.event_reminder_preferences n where n.user_id = v_uid), '[]'),
    'events_hosted', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at)
                           from public.events e where e.created_by = v_uid), '[]'),
    'event_signups', coalesce((select jsonb_agg(jsonb_build_object('event_id', r.event_id, 'event', e.title,
                             'starts_at', e.starts_at, 'signed_up_at', r.created_at) order by r.created_at)
                           from public.event_registrations r left join public.events e on e.id = r.event_id
                           where r.user_id = v_uid), '[]'),
    'attendance', coalesce((select jsonb_agg((to_jsonb(a) - 'reviewed_by' - 'revoked_by' - 'user_id')
                             || jsonb_build_object('event', e.title) order by a.checked_in_at)
                           from public.event_attendance a left join public.events e on e.id = a.event_id
                           where a.user_id = v_uid), '[]'),
    'manual_check_in_requests', coalesce((select jsonb_agg(to_jsonb(m) - 'user_id')
                           from public.event_manual_check_ins m where m.user_id = v_uid), '[]'),
    'event_likes', coalesce((select jsonb_agg(to_jsonb(l) - 'user_id') from public.event_likes l where l.user_id = v_uid), '[]'),
    'event_invites_sent', coalesce((select jsonb_agg(jsonb_build_object('event_id', i.event_id,
                             'to', p.display_name, 'sent_at', i.created_at))
                           from public.event_invites i left join public.profiles p on p.id = i.recipient_id
                           where i.sender_id = v_uid), '[]'),
    'event_invites_received', coalesce((select jsonb_agg(jsonb_build_object('event_id', i.event_id,
                             'from', p.display_name, 'received_at', i.created_at))
                           from public.event_invites i left join public.profiles p on p.id = i.sender_id
                           where i.recipient_id = v_uid), '[]'),
    'posts', coalesce((select jsonb_agg(to_jsonb(po) order by po.created_at) from public.posts po where po.author_id = v_uid), '[]'),
    'post_likes', coalesce((select jsonb_agg(to_jsonb(l) - 'user_id') from public.post_likes l where l.user_id = v_uid), '[]'),
    'post_shares', coalesce((select jsonb_agg(jsonb_build_object('post_id', s.post_id, 'channel', s.channel,
                             'to', p.display_name, 'shared_at', s.created_at))
                           from public.post_shares s left join public.profiles p on p.id = s.recipient_id
                           where s.sharer_id = v_uid), '[]'),
    'hidden_posts', coalesce((select jsonb_agg(to_jsonb(h) - 'user_id') from public.post_hides h where h.user_id = v_uid), '[]'),
    'organizations_owned', coalesce((select jsonb_agg(to_jsonb(o)) from public.organizations o where o.owner_id = v_uid), '[]'),
    'organization_roles', coalesce((select jsonb_agg(jsonb_build_object('organization', o.name, 'role', m.role,
                             'since', m.created_at))
                           from public.organization_members m join public.organizations o on o.id = m.organization_id
                           where m.user_id = v_uid), '[]'),
    'active_member_applications', coalesce((select jsonb_agg(to_jsonb(a) - 'reviewer_id')
                           from public.active_member_applications a where a.applicant_id = v_uid), '[]'),
    'friend_finder_settings', (select to_jsonb(f) - 'user_id' from public.friend_finder_settings f where f.user_id = v_uid),
    'friend_finder_activity', jsonb_build_object(
        'likes_sent', (select count(*) from public.friend_finder_swipes w where w.swiper_id = v_uid and w.action = 'like'),
        'passes', (select count(*) from public.friend_finder_swipes w where w.swiper_id = v_uid and w.action = 'pass')),
    'connections', coalesce((select jsonb_agg(jsonb_build_object('with', p.display_name, 'status', c.status,
                             'since', c.created_at))
                           from public.friend_connections c
                           join public.profiles p on p.id = case when c.requester_id = v_uid then c.addressee_id else c.requester_id end
                           where v_uid in (c.requester_id, c.addressee_id)), '[]'),
    'blocked_members', coalesce((select jsonb_agg(jsonb_build_object('member', p.display_name, 'blocked_at', b.created_at))
                           from public.user_blocks b join public.profiles p on p.id = b.blocked_id
                           where b.blocker_id = v_uid), '[]'),
    'reports_filed', coalesce((select jsonb_agg(jsonb_build_object('kind', r.target_kind, 'reason', r.reason,
                             'details', r.details, 'about', r.post_excerpt, 'status', r.status,
                             'outcome_note', case when r.status = 'actioned' then 'Action was taken' else null end,
                             'reported_at', r.created_at, 'reviewed_at', r.reviewed_at) order by r.created_at)
                           from public.content_reports r where r.reporter_id = v_uid), '[]'),
    'account_suspensions', coalesce((select jsonb_agg(jsonb_build_object('reason', s.reason, 'from', s.created_at,
                             'until', s.ends_at, 'lifted_at', s.lifted_at) order by s.created_at)
                           from public.member_suspensions s where s.user_id = v_uid), '[]'),
    'hype_man_chats', coalesce((select jsonb_agg(jsonb_build_object('title', c.title, 'started_at', c.created_at,
                             'messages', coalesce((select jsonb_agg(jsonb_build_object('from', m.role, 'text', m.content,
                                 'at', m.created_at) order by m.created_at)
                               from public.hype_man_messages m where m.conversation_id = c.id), '[]'))
                             order by c.created_at)
                           from public.hype_man_conversations c where c.user_id = v_uid), '[]'),
    'yard_listings', coalesce((select jsonb_agg(to_jsonb(l) - 'reviewed_by' order by l.created_at)
                           from public.yard_listings l where l.seller_id = v_uid), '[]'),
    'yard_offers', coalesce((select jsonb_agg(to_jsonb(o) - 'buyer_id' order by o.created_at)
                           from public.yard_offers o where o.buyer_id = v_uid), '[]'),
    'yard_bids', coalesce((select jsonb_agg(to_jsonb(b) - 'bidder_id' order by b.created_at)
                           from public.yard_bids b where b.bidder_id = v_uid), '[]'),
    'yard_reports_filed', coalesce((select jsonb_agg(jsonb_build_object('listing_id', r.listing_id, 'reason', r.reason,
                             'details', r.details, 'status', r.status, 'reported_at', r.created_at))
                           from public.yard_reports r where r.reporter_id = v_uid), '[]'),
    'yard_strikes', coalesce((select jsonb_agg(to_jsonb(s) - 'user_id') from public.yard_strikes s where s.user_id = v_uid), '[]'),
    'yard_restrictions', coalesce((select jsonb_agg(to_jsonb(r) - 'user_id' - 'created_by' - 'lifted_by')
                           from public.yard_restrictions r where r.user_id = v_uid), '[]'),
    'alumni_profile', (select to_jsonb(a) - 'user_id' from public.alumni_profiles a where a.user_id = v_uid),
    'alumni_memberships', coalesce((select jsonb_agg(to_jsonb(m) - 'user_id' - 'granted_by' - 'ended_by')
                           from public.alumni_memberships m where m.user_id = v_uid), '[]'),
    'active_member_memberships', coalesce((select jsonb_agg(to_jsonb(m) - 'user_id')
                           from public.active_member_memberships m where m.user_id = v_uid), '[]'),
    'payments', jsonb_build_object(
        'stripe_customer', exists (select 1 from private.stripe_customers s where s.user_id = v_uid),
        'note', 'Card details are held by Stripe, never by Get Active. Receipts are in Manage membership.'),
    'university_admin_roles', coalesce((select jsonb_agg(jsonb_build_object('since', a.granted_at, 'revoked_at', a.revoked_at))
                           from public.university_admins a where a.user_id = v_uid), '[]'),
    'extra_permissions', coalesce((select jsonb_agg(jsonb_build_object('permission', g.permission,
                             'since', g.granted_at, 'expires_at', g.expires_at, 'revoked_at', g.revoked_at))
                           from public.user_permission_grants g where g.user_id = v_uid), '[]'),
    'phones_with_push', coalesce((select jsonb_agg(jsonb_build_object('platform', t.platform, 'added_at', t.created_at))
                           from public.push_tokens t where t.user_id = v_uid), '[]'),
    'days_active_last_400', (select count(*) from private.member_activity_days d where d.user_id = v_uid),
    'notifications', coalesce((select jsonb_agg(jsonb_build_object('category', n.category, 'title', n.title,
                             'body', n.body, 'at', n.created_at, 'read_at', n.read_at) order by n.created_at desc)
                           from (select * from public.notifications n where n.user_id = v_uid
                                 order by n.created_at desc limit 500) n), '[]'),
    'your_actions_log', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'at', a.created_at)
                             order by a.created_at desc)
                           from (select * from public.audit_log a where a.actor_id = v_uid
                                 order by a.created_at desc limit 500) a), '[]')
  );

  perform private.write_audit(v_university, 'account.data_exported', 'profiles', v_uid::text,
    jsonb_build_object('bytes', octet_length(v_out::text)));
  return v_out;
end;
$$;
revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Covering indexes for foreign keys (performance advisor: unindexed_foreign_keys)
-- -----------------------------------------------------------------------------
create index if not exists alumni_memberships_ended_by_idx on public.alumni_memberships (ended_by);
create index if not exists alumni_memberships_granted_by_idx on public.alumni_memberships (granted_by);
create index if not exists organization_contacts_reviewed_by_idx on public.organization_contacts (reviewed_by);
create index if not exists organization_contacts_submitted_by_idx on public.organization_contacts (submitted_by);
create index if not exists organization_limit_overrides_user_idx on public.organization_limit_overrides (user_id);

-- -----------------------------------------------------------------------------
-- 3. One permissive policy per table / role / action (advisor: multiple_permissive_policies).
--    Each merged policy is the OR of the policies it replaces, so access is unchanged.
-- -----------------------------------------------------------------------------
drop policy "Applicants can read their own applications" on public.active_member_applications;
drop policy "Authorized reviewers can read applications at their university" on public.active_member_applications;
create policy "Applicants and authorized reviewers read applications"
  on public.active_member_applications for select to authenticated
  using ((applicant_id = (select auth.uid()))
         or private.has_permission('applications.review_active_member', university_id));

drop policy active_member_memberships_select_admin on public.active_member_memberships;
drop policy active_member_memberships_select_own on public.active_member_memberships;
create policy active_member_memberships_select
  on public.active_member_memberships for select to authenticated
  using ((user_id = (select auth.uid())) or private.has_permission('users.manage', university_id));

drop policy alumni_memberships_select_admin on public.alumni_memberships;
drop policy alumni_memberships_select_own on public.alumni_memberships;
create policy alumni_memberships_select
  on public.alumni_memberships for select to authenticated
  using ((user_id = (select auth.uid())) or private.has_permission('users.manage', university_id));

drop policy alumni_profiles_select_admin on public.alumni_profiles;
drop policy alumni_profiles_select_own on public.alumni_profiles;
create policy alumni_profiles_select
  on public.alumni_profiles for select to authenticated
  using ((user_id = (select auth.uid())) or private.has_permission('users.manage', university_id));

-- The admins' FOR ALL policy also granted SELECT; the existing SELECT policy already covers
-- admins, so FOR ALL becomes INSERT / UPDATE / DELETE.
drop policy "University Admins manage limit overrides" on public.organization_limit_overrides;
create policy "University Admins add limit overrides"
  on public.organization_limit_overrides for insert to authenticated
  with check ((select private.is_university_admin(organization_limit_overrides.university_id)));
create policy "University Admins change limit overrides"
  on public.organization_limit_overrides for update to authenticated
  using ((select private.is_university_admin(organization_limit_overrides.university_id)))
  with check ((select private.is_university_admin(organization_limit_overrides.university_id)));
create policy "University Admins remove limit overrides"
  on public.organization_limit_overrides for delete to authenticated
  using ((select private.is_university_admin(organization_limit_overrides.university_id)));

drop policy "Active universities are visible to everyone" on public.universities;
drop policy "Admins can see their university even when inactive" on public.universities;
create policy "Active universities are visible to visitors"
  on public.universities for select to anon
  using (is_active);
create policy "Active universities are visible; admins see theirs even when inactive"
  on public.universities for select to authenticated
  using (is_active or private.is_university_admin(id));

drop policy "Admins can see admin assignments at their university" on public.university_admins;
drop policy "Users can see their own admin assignments" on public.university_admins;
create policy "Members see their own admin assignments; admins see their university's"
  on public.university_admins for select to authenticated
  using ((user_id = (select auth.uid())) or private.has_permission('roles.manage', university_id));

drop policy "Email rules of active universities are visible" on public.university_email_rules;
drop policy "University admins manage email rules" on public.university_email_rules;
create policy "Email rules of active universities are visible to visitors"
  on public.university_email_rules for select to anon
  using (exists (select 1 from public.universities u
                 where u.id = university_email_rules.university_id and u.is_active));
create policy "Email rules are visible; admins see their university's"
  on public.university_email_rules for select to authenticated
  using (exists (select 1 from public.universities u
                 where u.id = university_email_rules.university_id and u.is_active)
         or (select private.has_permission('university.manage_settings', university_email_rules.university_id)));
create policy "University admins add email rules"
  on public.university_email_rules for insert to authenticated
  with check ((select private.has_permission('university.manage_settings', university_email_rules.university_id)));
create policy "University admins change email rules"
  on public.university_email_rules for update to authenticated
  using ((select private.has_permission('university.manage_settings', university_email_rules.university_id)))
  with check ((select private.has_permission('university.manage_settings', university_email_rules.university_id)));
create policy "University admins remove email rules"
  on public.university_email_rules for delete to authenticated
  using ((select private.has_permission('university.manage_settings', university_email_rules.university_id)));

drop policy "Admins can see grants at their university" on public.user_permission_grants;
drop policy "Users can see their own permission grants" on public.user_permission_grants;
create policy "Members see their own grants; admins see their university's"
  on public.user_permission_grants for select to authenticated
  using ((user_id = (select auth.uid())) or private.has_permission('roles.manage', university_id));

-- -----------------------------------------------------------------------------
-- 4. pg_net out of the public schema (security advisor: extension_in_public). pg_net isn't
--    relocatable, so it is re-created in the extensions schema. Its functions and tables
--    stay in the net schema, so net.http_post and the push dispatcher are unchanged. Requests
--    in flight at this moment lose their response row; the dispatcher retries them.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension e join pg_namespace n on n.oid = e.extnamespace
             where e.extname = 'pg_net' and n.nspname = 'public') then
    drop extension pg_net;
    create extension pg_net with schema extensions;
  end if;
end;
$$;
