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

(nothing yet)
