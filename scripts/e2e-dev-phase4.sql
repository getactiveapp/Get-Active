-- Setup / teardown for scripts/e2e-dev-phase4.mjs on DEV ONLY.
-- Users are created already confirmed, so no email is sent.

-- == setup ==
do $$
declare csu uuid; r record;
begin
  select id into csu from public.universities where slug = 'central-state';
  for r in select * from (values
    ('e2e00000-0000-4000-8000-00000000000a'::uuid, 'e2e-ana.csu@centralstate.edu',
     jsonb_build_object('account_type','student','display_name','E2E Ana','university_id',csu)),
    ('e2e00000-0000-4000-8000-00000000000b'::uuid, 'e2e-ben.csu@centralstate.edu',
     jsonb_build_object('account_type','student','display_name','E2E Ben','university_id',csu)),
    ('e2e00000-0000-4000-8000-00000000000f'::uuid, 'e2e-fay@centralstate.edu',
     jsonb_build_object('account_type','faculty','display_name','E2E Fay','job_title','Professor','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000ad'::uuid, 'e2e-dean@centralstate.edu',
     jsonb_build_object('account_type','staff','display_name','E2E Dean','job_title','Dean of Students','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000a0'::uuid, 'e2e-mo.csu@centralstate.edu',
     jsonb_build_object('account_type','student','display_name','E2E Mo Promoter','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000a1'::uuid, 'e2e-al@example.com',
     jsonb_build_object('account_type','alumni','display_name','E2E Al Alumni','graduation_year','2015','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000a2'::uuid, 'e2e-ari@example.com',
     jsonb_build_object('account_type','alumni','display_name','E2E Ari Active Alum','graduation_year','2012','university_id',csu))
  ) v(id, email, meta) loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', r.id, 'authenticated', 'authenticated', r.email,
      extensions.crypt('E2eTestPass2026', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', r.meta, now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), r.id, r.id::text,
      jsonb_build_object('sub', r.id::text, 'email', r.email, 'email_verified', true), 'email', now(), now(), now());
  end loop;
  update public.profiles set verification_status = 'verified', verified_at = now()
  where id in ('e2e00000-0000-4000-8000-00000000000f', 'e2e00000-0000-4000-8000-0000000000ad',
               'e2e00000-0000-4000-8000-0000000000a0', 'e2e00000-0000-4000-8000-0000000000a1',
               'e2e00000-0000-4000-8000-0000000000a2');
  update public.profiles set account_type = 'active_alum'
  where id = 'e2e00000-0000-4000-8000-0000000000a2';
  -- Mo stands in for an approved Active Member (party promoter).
  update public.profiles set account_type = 'active_member'
  where id = 'e2e00000-0000-4000-8000-0000000000a0';
  -- Since Phase 12 an Active Member needs a paid membership to host events and lead organizations.
  insert into public.active_member_memberships (user_id, university_id, provider_ref)
  values ('e2e00000-0000-4000-8000-0000000000a0', csu, 'sub_e2e_mo');
  insert into public.university_admins (university_id, user_id)
  values (csu, 'e2e00000-0000-4000-8000-0000000000ad');
end $$;

-- == teardown == (the script removes uploaded images through the Storage API first)
-- delete from public.audit_log
--   where actor_id::text like 'e2e00000-%' or target_id like 'e2e00000-%'
--      or metadata ->> 'user_id' like 'e2e00000-%' or metadata ->> 'created_by' like 'e2e00000-%';
-- delete from auth.users where id::text like 'e2e00000-%';  -- cascades to profiles, events, registrations,
--   notifications, reminder times and the reminder ledger
