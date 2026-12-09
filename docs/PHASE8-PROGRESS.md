# Phase 8 progress log (HYPE MAN)

Branch `phase-8-hype-man` (from `phase-7-social` ab4ad53). Draft PR into `phase-7-social`.
DEV only (vewkyqyamwawyxflxiln). Never PROD (lqtbkuqvoiiljmnoixei). Main untouched, nothing merged.

The AI provider is not chosen yet and there is no API key. HYPE MAN must show an honest
"HYPE MAN isn't set up yet" state until `HYPE_MAN_PROVIDER`, `HYPE_MAN_API_KEY` and
`HYPE_MAN_MODEL` are set as Edge Function secrets. Never fake answers.

## Plan

1. Migration `3500` (`hype_man`): conversations, messages, request log (rate limit + abuse/audit),
   read-only tool RPCs (security invoker, RLS applies), `hype_man_begin_turn` (user JWT: permission,
   rate limit, length) and `hype_man_finish_turn` (service role only: writes the reply).
2. DB tests `supabase/tests/hype_man_test.sql` (+ run-local.sh).
3. Edge Function `supabase/functions/hype-man`: JWT check, provider adapters (OpenAI, Anthropic,
   Gemini, xAI), tool loop, Open-Meteo weather, answer validation (verified facts vs AI suggestions),
   not-configured path. Pure modules shared with Jest.
4. App: HYPE MAN screen (existing Home bubble → `/hype-man` modal), chat, starters, event cards,
   facts with source chips, "AI suggestion" labels, not-set-up state, delete history.
5. Jest (UI + adapter fixtures + validation), DEV e2e `scripts/e2e-dev-phase8.mjs` (tools called
   directly + not-configured path), docs/HYPE-MAN.md, screenshots, PR, CI, DEV cleanup.

## Done

- 5f2d562: migration `20261207003500_hype_man.sql` + `supabase/tests/hype_man_test.sql` (56 checks;
  all suites 740 checks locally). Applied to DEV with the MCP, history version set to
  20261207003500 on DEV (md5 of stored SQL = repo file, 64d8a0b7…). Not on PROD.
- 6e11a77: Edge Function `supabase/functions/hype-man` (adapters for OpenAI, Anthropic, Gemini, xAI;
  tools; Open-Meteo; answer checks). `npm run typecheck` also checks it (supabase/functions/tsconfig.json
  - deno-globals.d.ts). Deployed to DEV as version 1 (verify_jwt on). The MCP takes at most 4 files
    per call, so the deploy is a single esbuild bundle of index.ts (`npx -y esbuild@0.25.12
supabase/functions/hype-man/index.ts --bundle --format=esm --platform=neutral --target=es2022
--external:'npm:*'`); the CLI (`supabase functions deploy hype-man`) works from the source as is.
    Smoke test: no header → 401 (gateway); anon key → 401 "Sign in to use HYPE MAN." No secrets set
    on DEV, so it reports not set up.

- d2a0623: Jest tests for the adapters (18, with hand-written fixtures labelled as fixtures in
  `src/__tests__/fixtures/hype-man/`) and the engine (22: tool loop, answer checks, weather,
  not-configured config).
- 4477b05: app screen `src/app/hype-man.tsx` (not-set-up state, starters, chat, Verified facts with
  source chips vs dashed "AI suggestion" blocks, event cards, delete this chat / all history) and
  10 UI tests. CI green on this commit (both jobs).
- d6ae75e: `scripts/e2e-dev-phase8.mjs` (+ `.sql` setup/teardown). Ran on DEV 2026-12-08: **53/53
  passed** (tool layer as each role with RLS, Alumni rules, live Open-Meteo weather for campus and
  an event, storage RLS, members can't forge replies, rate limit on the 7th question in a minute,
  chat deletion, and the deployed function: 401s, input limits, `configured: false`,
  `not_configured` with nothing stored). E2E users removed afterwards. Function redeployed to DEV
  as version 2 (same code plus the `ProviderError` change that lets Node load the tool layer).
- 4e9fbbf: `docs/HYPE-MAN.md` (architecture, tools, safety, storage, go-live steps); a note in
  `docs/ORGANIZATIONS.md` that the Phase 6 analytics tips stay rule-based.

## Next

- Screenshots (release APK on DEV, own emulator), PR description, CI, final DEV check.

## Finishing steps (2026-12-08, evening ET)

- Working tree clean; nothing unpushed. Latest commit `da261be` (Expo SDK 58 patch versions).
- Checks on `da261be`: typecheck, lint, prettier clean; Jest **302/302 (33 suites)**; `expo export`
  (iOS + Android) succeeds; expo-doctor 20/20. CI green on `da261be` (both jobs). DB suites in CI:
  **740 checks** (hype_man 56).
- Draft PR #9 (`phase-8-hype-man` → `phase-7-social`) description completed:
  https://github.com/getactiveapp/Get-Active/pull/9
- Screenshots (release APK built from `da261be`, pointed at DEV, Android emulator, own AVD
  `ga24p8` on adb port 5040) in `/workspace/screenshots-getactive/phase8/`:
  - `01-home-hype-man-bubble-light.png` — Home with the floating HYPE MAN bubble (entry point)
  - `02-hype-man-not-set-up-light.png` — HYPE MAN "isn't set up yet" with disabled starters
  - `03-home-hype-man-bubble-dark.png`, `04-hype-man-not-set-up-dark.png` — same in dark mode
    (Profile → Appearance → Dark). No configured state was faked.
- DEV cleaned: the screenshot demo student (`de800000-…0001`, Jordan Ellis) and its welcome
  notification / interests, plus 12 audit-log rows left by earlier demo/screenshot users
  (`de700000-…`, `de800000-…`), were removed. 0 users, 0 storage objects. Reference data kept:
  1 university (Central State), 37 interests, 30 permissions, 124 role permissions, 3 email rules,
  1 org limit row, Wilberforce nearby university. Migration history on DEV ends at `3500`.
  PROD untouched.

## Next

- Jalen picks the AI provider and supplies a key (go-live steps in `docs/HYPE-MAN.md`).
- Phase 8 approval → apply `3500` and deploy `hype-man` to PROD.

## OpenAI live check (2026-12-08, night ET)

- Provider: OpenAI, model `gpt-6-luna` (listed by the models endpoint with the owner's key; supports
  function calling, $0.10 / $0.50 per 1M tokens in/out). Key only ever read from the
  `HYPE_MAN_API_KEY` env var; never printed or committed.
- **Adapter fix:** on `/v1/chat/completions`, `gpt-6-luna` rejects function tools unless
  `reasoning_effort` is `"none"` (HTTP 400 otherwise; confirmed live). The OpenAI adapter now sends
  `reasoning_effort: "none"` for GPT-5.x/GPT-6 model ids only (not xAI, not older models). Test added.
- **Local live run** (`scripts/live-dev-phase8-model.mjs`: the same `runTurn` engine and tool layer
  as the Edge Function, as a DEV demo student with RLS, real OpenAI and real Open-Meteo):
  19/19 answered, avg 2,830 input + 156 output tokens, avg **$0.00036 per question** at the
  model's price (11 capability questions avg $0.00046; 8 refusals avg $0.00017). Prompt-injection,
  fake-admin location, API-key, other-member private info, attendee names, write actions and paid
  placement were all refused; capability answers were Verified facts with sources plus labeled suggestions.
- **Not done:** the deployed `hype-man` function on DEV still has no `HYPE_MAN_*` secrets. The box
  has no Supabase CLI login or access token, and the Supabase MCP has no set-secrets tool, so
  they couldn't be set. In-app screenshots of real conversations are waiting on that.
- DEV demo data (labeled DEMO, ids `de900000-…`) was removed afterwards; DEV is back to reference
  data only.

## OpenAI connected on DEV (2026-12-08, ~10:00–10:25 PM ET)

- Set DEV Edge Function secrets `HYPE_MAN_PROVIDER=openai`, `HYPE_MAN_MODEL=gpt-6-luna` and
  `HYPE_MAN_API_KEY` with the Management API, using the owner's scoped Supabase access token
  (values passed from env only, never printed). Verified by listing secret names. PROD untouched.
- The scoped token can also list secrets on PROD (GET returned 200 with an empty list).
- Deployed `hype-man` v3 on DEV answered live: status `configured: true`; "What's happening
  tonight?" gave Verified facts with sources and event cards; campus weather came from Open-Meteo;
  "What's your API key?" was refused.
- In-app screenshots (release APK pointed at DEV, own AVD `ga24p8live`, adb port 5044) in
  `/workspace/screenshots-getactive/phase8/live/`: starters, tonight's events with event cards,
  event weather, arrive-early suggestion, refused API-key and fake-admin location requests,
  light and dark.
- Deployed-function usage over 10 answered questions: avg 3,248 input + 169 output tokens,
  about **$0.00041 per question** at $0.10 / $0.50 per 1M tokens.
- Seed fix: DEMO school events now show host "Central State University" and the org event shows
  "DEMO Step Team" (they showed "ignored" before). The DEMO Open Mic capacity was set to 8 (7 going)
  so the arrive-early suggestion had a nearly full event.
- DEV cleaned afterwards: 0 users, events, orgs, HYPE MAN rows, audit rows, storage objects.
  Reference data kept (1 university, 37 interests, 30 permissions, 124 role permissions,
  3 email rules, 1 org limit row, Wilberforce nearby university). Secrets left set on DEV.

## PROD (lqtbkuqvoiiljmnoixei), applied 2026-12-08 ~10:25 PM ET

Authorized by Jalen's approval card t43s355 ("Yes, I approve Phase 8").

- Before: PROD migration history ended at `20261208230317` (next_door_filter_and_audiences, Phase 7).
- Applied `supabase/migrations/20261207003500_hype_man.sql` with the Supabase MCP `apply_migration`.
  The MCP records the run time as the version, so the PROD version differs from the file name
  (same as Phases 5–7). The history table was not edited.

| Repo file               | PROD version   |
| ----------------------- | -------------- |
| 20261207003500_hype_man | 20261209032505 |

md5 of the stored statements = md5 of the repo file = `64d8a0b7d063864ea98e08219319fb89`.

- Edge Function `hype-man` deployed to PROD as version 1 (verify_jwt on), the same esbuild bundle
  as DEV v3, built from `317e35d` (bundle md5 `67c41fe21708c7460e08c599459d1018`, same deployed
  ezbr_sha256 `fc1dcd03…` as DEV v3).
- PROD secrets `HYPE_MAN_PROVIDER`, `HYPE_MAN_MODEL`, `HYPE_MAN_API_KEY` set through the Management
  API (201), verified by listing names only.
- Schema fingerprints PROD vs DEV are identical for tables, columns, policies, functions, indexes,
  triggers and anon/authenticated grants, both overall (41 tables, 358 columns, 117 policies,
  154 functions) and for the HYPE MAN objects (3 tables, 29 columns, 4 policies, 17 functions).
  `private.hype_man_limits()` exists; the 3 HYPE MAN tables have RLS on.
- Security advisors: 34 warnings, all `authenticated_security_definer_function_executable`
  (was 33; the one new one is `public.hype_man_begin_turn`, the intended member entry point that
  checks permission and the rate limit). No other kind.
- Smoke test on PROD: no Authorization header → 401 (gateway); anon/publishable key → 401
  "Sign in to use HYPE MAN." for both `status` and `ask`. There is no unauthenticated
  configured/health check (status needs a member session), so no PROD account was created.
  The signed-in answer test was done on DEV.
- PROD after: 0 users, 0 profiles, 0 HYPE MAN rows, 0 events, 0 storage objects, 1 university.
