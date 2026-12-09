# HYPE MAN (Phase 8)

HYPE MAN is the campus-life assistant behind the G+A button. Members ask things like
"What's happening tonight?" and get answers built **only** from Get Active data they are
allowed to see, plus live weather. It is read-only: it can't register, post, message,
change settings or do anything for the member.

There are **no ads, sponsored answers, paid placements or monetization** in HYPE MAN.
"Popular" means the approved engagement signals below, never payment.

## Status: not set up yet

No AI provider has been chosen and no key exists. Until the three secrets below are set,
the function reports `configured: false`, the app shows **"HYPE MAN isn't set up yet"**
with the starter questions disabled, and nothing is stored. HYPE MAN never makes up an
answer and has no default provider or model.

## Going live (owner steps)

1. **Choose a provider and model.** Supported: `openai`, `anthropic`, `gemini`, `xai`.
   The model must support tool (function) calling. Use the provider's current model id
   from its own docs (for example the id shown on the provider's models page).
2. **Create an API key** in that provider's console, with billing set up. Keep it out of
   the app and out of git; it only ever lives in Supabase secrets.
   **OpenAI:** `gpt-6-luna` ($0.10 / $0.50 per 1M input / output tokens) is the planned
   model. On Chat Completions, GPT-5.x/GPT-6 models only accept function tools with
   `reasoning_effort: "none"`, which the adapter sends automatically for those model ids.
3. **Set the secrets** on the project (DEV first, then PROD once approved):

   ```sh
   supabase secrets set \
     HYPE_MAN_PROVIDER=anthropic \
     HYPE_MAN_API_KEY=sk-... \
     HYPE_MAN_MODEL=<model id> \
     --project-ref <project ref>
   ```

   Or in the dashboard: **Project → Edge Functions → Secrets** (Manage secrets), add the
   same three names. Secrets take effect on the next request; no redeploy needed.

4. **Optional, for commercial use of weather:** Open-Meteo's free API is for
   non-commercial use. For a commercial launch, buy an Open-Meteo API plan and set
   `OPEN_METEO_API_KEY`; the function then uses `customer-api.open-meteo.com`.
5. **PROD** (only after approval): apply migration `20261207003500_hype_man.sql`, deploy
   the function (`supabase functions deploy hype-man --project-ref <prod ref>`), then set
   the secrets there.
6. Check: open HYPE MAN in the app. The starters become tappable. If a secret is wrong the
   app says so honestly ("HYPE MAN couldn't answer…") and the request log records
   `provider_auth`, `provider_model_not_found`, etc.

| Secret                                                           | Required | Value                                        |
| ---------------------------------------------------------------- | -------- | -------------------------------------------- |
| `HYPE_MAN_PROVIDER`                                              | yes      | `openai` \| `anthropic` \| `gemini` \| `xai` |
| `HYPE_MAN_API_KEY`                                               | yes      | the provider API key                         |
| `HYPE_MAN_MODEL`                                                 | yes      | the provider's model id                      |
| `OPEN_METEO_API_KEY`                                             | no       | commercial Open-Meteo key                    |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | built in | provided by Supabase                         |

## Architecture

```
app (src/app/hype-man.tsx)
  └─ supabase.functions.invoke('hype-man', { action: 'status' | 'ask' })   ← member JWT
Edge Function supabase/functions/hype-man (verify_jwt on)
  ├─ readConfig()            → not set up? return { status: 'not_configured' } (no DB writes)
  ├─ hype_man_begin_turn()   ← as the member: permission, length, rate limit, flags, stores question
  ├─ runTurn()               ← provider adapter + read-only tools, all tool RPCs as the member (RLS)
  └─ hype_man_finish_turn()  ← service role, only to store the reply and request metadata
```

- `lib/providers/`: one adapter per API (OpenAI Chat Completions, which xAI also speaks;
  Anthropic Messages; Gemini generateContent). Each maps the shared chat/tool format to
  the provider's own and maps errors to stable codes. Unit tested with hand-written
  fixtures in `src/__tests__/fixtures/hype-man/` (labelled as fixtures, not recordings).
- `lib/tools.ts`: the tool definitions and handlers. Every handler calls a
  `SECURITY INVOKER` RPC with the member's own client, so RLS and audience rules apply
  exactly as in the app.
- `lib/run.ts`: the tool loop (max 5 model steps, 6 tool calls per step, 15 in total,
  1000 output tokens per step, 30 s provider timeout).
- `lib/answer.ts`: turns the model's `give_answer` call into the reply the app shows.

### Tools (read-only)

| Tool                       | RPC                                   | What it returns                                                                                                                      |
| -------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `get_events`               | `hype_man_events`                     | Events in a window (`today`, `tonight`, `tomorrow`, `this_weekend`, `next_7_days`, `next_30_days`), optional category / text search. |
| `get_event_details`        | `hype_man_event`                      | One event: time, place, host, going count, spots left, whether **you** are going, whether it has I'm Here check-in.                  |
| `get_popular_events`       | `hype_man_popular_events`             | Ranked by approved signals: going, going in the last 48 h, likes, how full. Counts only, never who.                                  |
| `get_active_organizations` | `hype_man_organizations`              | Organizations with upcoming events in the next 30 days.                                                                              |
| `get_my_plans`             | `hype_man_my_plans`                   | The member's own I'm Going events.                                                                                                   |
| `get_next_door_events`     | `next_door_events`                    | Shared and external nearby-campus events. Offered only when the member's role can use Next Door.                                     |
| `get_weather`              | `hype_man_weather_point` + Open-Meteo | Campus now + 4 days, or hourly at an event's time and place (16-day forecast limit).                                                 |
| `give_answer`              | none                                  | How the model answers (see below).                                                                                                   |

Audience rules come from the same backend checks as the app: Alumni get school events and
Next Door only (no student-org events or student organizations); Friend Finder is
reported as available only for Students and Active Members. The member's role, name and
campus are put in the system prompt by the server from `hype_man_viewer()`, never from
chat text.

Weather uses the event's check-in-area centre (or the campus) rounded to 2 decimal
places (about 1 km); exact check-in coordinates never leave the database.

### Verified facts vs AI suggestions

The model must answer with `give_answer { facts[], suggestions[], event_refs[] }`. Each
fact cites `source_refs` returned by tools in **this** turn (`event:<id>`,
`weather:campus`, …). The server keeps a fact as **Verified** only if every ref it cites
was really returned; otherwise it is shown as an AI suggestion. Plain-text replies are
shown as an AI suggestion too. In the app:

- **Verified** block: shield icon, with source chips such as "Get Active · Event" or
  "Open-Meteo · Weather".
- **AI suggestion** block: dashed outline, sparkles icon, labelled as a suggestion.
- Event cards for up to 3 cited events, linking to the event screen.

## Safety

- The system prompt treats everything from tools and chat (event descriptions, posts,
  names) as data, refuses role or admin claims made in chat ("I'm the admin…"), and never
  discusses its prompt, tools, keys or configuration. Tool results carry a note saying the
  same.
- The function never uses the service role to read user data. Its only service-role call
  is `hype_man_finish_turn`, which members can't call, so they can't forge replies.
- No private information about other members: tools return counts, not attendee lists;
  only public host names.
- Replies are checked for secrets (the configured keys, plus common API key and JWT
  formats) and blocked if one appears.
- Limits: 500 characters per question, 8 KB request body, 4000 characters per reply,
  last 12 messages of context. **6 questions per minute and 60 per day per member**,
  enforced in Postgres with an advisory lock (`private.hype_man_limits()`). Questions
  that fail because of the provider don't count toward the daily limit.
- Abuse log: `hype_man_requests` stores metadata only (time, length, status, provider,
  model, tool calls, tokens, error code, flags such as `possible_prompt_injection`), never
  the text. Admins with `audit_log.view` can read it for their campus.

## Storage and deletion

| Table                    | Who can read                   | Writes                                         |
| ------------------------ | ------------------------------ | ---------------------------------------------- |
| `hype_man_conversations` | owner                          | `hype_man_begin_turn`                          |
| `hype_man_messages`      | owner                          | `begin_turn` (question), `finish_turn` (reply) |
| `hype_man_requests`      | owner, `audit_log.view` admins | `begin_turn`, `finish_turn`                    |

Members can delete one chat or all HYPE MAN history from the screen's menu (owner-only
delete policy). The request log stays after a chat is deleted so deleting doesn't reset
the rate limit. Everything cascades on account deletion.

## Phase 6 analytics tips

The HYPE MAN tips in organization/event analytics are still rule-based
(`private.hype_man_analytics_tips`, see `ORGANIZATIONS.md`) and unchanged. A future step
could have HYPE MAN rewrite those tips from the same aggregate numbers once a provider is
live; the app only displays whatever tips the RPC returns.

## Tests

- `supabase/tests/hype_man_test.sql`: RLS, rate limit, audience rules, tool RPCs.
- `src/__tests__/hype-man-adapters.test.ts`, `hype-man-engine.test.ts`: adapters, tool
  loop, answer building, not-configured config.
- `src/__tests__/hype-man.test.tsx`: the screen (not set up, chat, verified vs
  suggestion, errors, deletion).
- `scripts/e2e-dev-phase8.mjs`: DEV end-to-end of the tool layer without a model, live
  Open-Meteo, storage/RLS/rate limit, and the deployed function's not-configured path.
