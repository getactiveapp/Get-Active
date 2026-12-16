-- 5800: Phase 13 follow-up. When a HYPE MAN reply is deleted (the member deletes a chat, all
-- their HYPE MAN history, or their account), reports about it no longer keep the member's
-- question: the excerpts are cleared and open reports are closed, since there is nothing left to
-- review. Same idea as events_close_reports (5500) for deleted events.
create or replace function private.hype_man_message_close_reports()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.content_reports
     set context_excerpt = null,
         post_excerpt = null,
         status = case when status = 'open' then 'dismissed'::public.report_status else status end,
         resolution_note = case when status = 'open'
                                then 'The member deleted this HYPE MAN chat.' else resolution_note end,
         reviewed_at = case when status = 'open' then now() else reviewed_at end
   where hype_man_message_id = old.id;
  return old;
end;
$$;
revoke all on function private.hype_man_message_close_reports() from public, anon, authenticated;

create trigger hype_man_messages_close_reports
  before delete on public.hype_man_messages
  for each row execute function private.hype_man_message_close_reports();
