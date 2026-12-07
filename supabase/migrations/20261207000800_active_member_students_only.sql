-- =============================================================================
-- 0800: Active Member applications are for verified Students.
--
-- Spec §12 describes Active Member as the enhanced path for students and the
-- organizations/promoters they run. Approval replaces the account type, so a
-- Faculty, Staff or Alumni applicant would lose their own role's permissions;
-- Alumni have their own enhanced path (Active Alum, §14). Phase 1 allowed any
-- verified non-Active-Member to apply; this narrows it to Students.
-- =============================================================================

drop policy "Verified members can apply at their university" on public.active_member_applications;

create policy "Verified students can apply at their university"
  on public.active_member_applications for insert
  to authenticated
  with check (
    applicant_id = (select auth.uid())
    and status = 'pending'
    and reviewer_id is null
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.university_id = active_member_applications.university_id
        and p.verification_status = 'verified'
        and p.account_type = 'student'
    )
  );

create or replace function public.review_active_member_application(
  p_application_id uuid,
  p_approve boolean,
  p_notes text default null
)
returns public.active_member_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app public.active_member_applications;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select * into v_app
  from public.active_member_applications
  where id = p_application_id
  for update;

  if not found then
    raise exception 'Application not found' using errcode = 'P0002';
  end if;
  if not private.has_permission('applications.review_active_member', v_app.university_id) then
    raise exception 'Not authorized to review applications' using errcode = '42501';
  end if;
  if v_app.applicant_id = auth.uid() then
    raise exception 'You cannot review your own application' using errcode = '42501';
  end if;
  if v_app.status <> 'pending' then
    raise exception 'Application has already been %', v_app.status using errcode = '23514';
  end if;

  update public.active_member_applications
  set status = case when p_approve then 'approved'::public.application_status
                    else 'rejected'::public.application_status end,
      reviewer_id = auth.uid(),
      reviewed_at = now(),
      review_notes = left(p_notes, 2000)
  where id = p_application_id
  returning * into v_app;

  if p_approve then
    update public.profiles
    set account_type = 'active_member'
    where id = v_app.applicant_id
      and university_id = v_app.university_id
      and verification_status = 'verified'
      and account_type = 'student';
    if not found then
      raise exception 'Applicant must be a verified student of this university'
        using errcode = '23514';
    end if;
  end if;

  perform private.write_audit(
    v_app.university_id,
    case when p_approve then 'application.approved' else 'application.rejected' end,
    'active_member_applications',
    v_app.id::text,
    jsonb_build_object('applicant_id', v_app.applicant_id)
  );

  return v_app;
end;
$$;
