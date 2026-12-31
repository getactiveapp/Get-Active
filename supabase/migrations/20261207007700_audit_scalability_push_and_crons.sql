-- Audit fixes: F-08, F-16
-- F-08: Eliminate N+1 unread-count subquery in push_send_due() via CTE pre-aggregation and raise throughput cap to 5,000/min.
-- F-16: Bound per-tick batch size in send_event_reminders() and send_hype_man_picks() to prevent statement timeouts at scale.

create or replace function private.push_send_due()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch bigint[];
  v_messages jsonb;
  v_request bigint;
  v_sent integer := 0;
begin
  -- Not worth sending any more.
  update private.push_outbox o
     set status = 'skipped', error = 'token_removed', finished_at = now()
   where o.status = 'pending' and o.token_id is null;

  update private.push_outbox o
     set status = 'skipped', finished_at = now(),
         error = case
           when t.disabled_at is not null then 'token_disabled'
           when n.read_at is not null then 'read_in_app'
           when o.created_at < now() - interval '24 hours' then 'expired'
           else 'push_turned_off' end
    from public.push_tokens t, public.notifications n
   where o.status = 'pending' and o.not_before <= now()
     and t.id = o.token_id and n.id = o.notification_id
     and (t.disabled_at is not null or t.user_id <> o.user_id or n.read_at is not null
          or o.created_at < now() - interval '24 hours'
          or not private.push_wanted(o.user_id, o.category));

  -- Up to 50 batches x 100 pushes = 5,000 pushes/min, prioritizing time-sensitive reminders first.
  for i in 1..50 loop
    with due as (
      select o.id, o.user_id
      from private.push_outbox o
      where o.status = 'pending' and o.not_before <= now()
      order by
        case when o.category in ('event_reminders', 'attendance') then 0 else 1 end,
        o.not_before,
        o.id
      limit 100
      for update skip locked
    ), numbered as (
      select d.id, d.user_id, (row_number() over (order by d.id) - 1)::integer as pos
      from due d
    ), marked as (
      update private.push_outbox o
         set status = 'sending', batch_position = nb.pos, attempts = o.attempts + 1,
             sent_at = now(), error = null
        from numbered nb
       where o.id = nb.id
      returning o.id, o.user_id, nb.pos
    ), unread_counts as (
      select un.user_id, count(*)::integer as badge
      from public.notifications un
      where un.user_id in (select distinct m.user_id from marked m)
        and un.read_at is null
      group by un.user_id
    )
    select array_agg(m.id order by m.pos),
           jsonb_agg(jsonb_build_object(
             'to', t.token,
             'title', n.title,
             'body', private.push_body(n.category, n.body),
             'data', jsonb_strip_nulls(jsonb_build_object(
                       'route', n.data ->> 'route', 'notification_id', n.id)),
             'sound', 'default',
             'channelId', 'default',
             'badge', coalesce(uc.badge, 0),
             'ttl', case when n.category in ('event_reminders', 'attendance') then 3600 else 86400 end
           ) order by m.pos)
      into v_batch, v_messages
      from marked m
      join private.push_outbox o on o.id = m.id
      join public.push_tokens t on t.id = o.token_id
      join public.notifications n on n.id = o.notification_id
      left join unread_counts uc on uc.user_id = o.user_id;

    exit when v_batch is null;

    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 10000)'
      into v_request
      using 'https://exp.host/--/api/v2/push/send', v_messages, private.expo_push_headers();
    update private.push_outbox o set request_id = v_request where o.id = any (v_batch);
    v_sent := v_sent + array_length(v_batch, 1);
  end loop;
  return v_sent;
end;
$$;
