-- Setup / teardown for scripts/e2e-dev-stripe.mjs on DEV ONLY (Supabase MCP or SQL editor).
-- e2e00000-...-b* accounts: Al and Bea (verified alumni, they buy), Pat (pending alumni),
-- Sam (student), Dean (staff + University Admin), Mo and Nia (students who apply for Active
-- Member, get approved and subscribe).
--
-- == setup ==
do $$
declare csu uuid; r record;
begin
  select id into csu from public.universities where slug = 'central-state';
  for r in select * from (values
    ('e2e00000-0000-4000-8000-0000000000b1'::uuid, 'e2e-stripe-al@example.com',
     jsonb_build_object('account_type','alumni','display_name','E2E Al Alumni','graduation_year','2015','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000b2'::uuid, 'e2e-stripe-bea@example.com',
     jsonb_build_object('account_type','alumni','display_name','E2E Bea Alumni','graduation_year','2011','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000b3'::uuid, 'e2e-stripe-pat@example.com',
     jsonb_build_object('account_type','alumni','display_name','E2E Pat Pending','graduation_year','2012','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000b4'::uuid, 'e2e-stripe-sam.csu@centralstate.edu',
     jsonb_build_object('account_type','student','display_name','E2E Sam Student','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000b5'::uuid, 'e2e-stripe-dean@centralstate.edu',
     jsonb_build_object('account_type','staff','display_name','E2E Dean','job_title','Dean','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000b6'::uuid, 'e2e-stripe-mo.csu@centralstate.edu',
     jsonb_build_object('account_type','student','display_name','E2E Mo Student','university_id',csu)),
    ('e2e00000-0000-4000-8000-0000000000b7'::uuid, 'e2e-stripe-nia.csu@centralstate.edu',
     jsonb_build_object('account_type','student','display_name','E2E Nia Student','university_id',csu))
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
  where id in ('e2e00000-0000-4000-8000-0000000000b1', 'e2e00000-0000-4000-8000-0000000000b2',
               'e2e00000-0000-4000-8000-0000000000b4', 'e2e00000-0000-4000-8000-0000000000b5',
               'e2e00000-0000-4000-8000-0000000000b6', 'e2e00000-0000-4000-8000-0000000000b7');
  insert into public.university_admins (university_id, user_id)
  values (csu, 'e2e00000-0000-4000-8000-0000000000b5');
end $$;

-- == teardown == (after the script canceled the subscriptions and deleted the Stripe customers)
-- delete from public.audit_log
--   where actor_id::text like 'e2e00000-%' or target_id like 'e2e00000-%'
--      or metadata ->> 'user_id' like 'e2e00000-%';
-- delete from private.stripe_events;            -- test-mode events only on DEV
-- delete from auth.users where id::text like 'e2e00000-%';  -- cascades to profiles, admins,
--   memberships, Stripe customer mapping, billing requests and notifications.
