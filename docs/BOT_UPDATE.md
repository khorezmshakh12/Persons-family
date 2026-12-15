# Updating Staffs via the Telegram bot (AgenIX)

The owner can request site changes from Telegram. The bot follows the normal
`DEVELOPMENT.md` workflow and never deploys on its own.

1. **`/staffs <task>`** — the bot creates a `bot/<short-name>` branch from
   `origin/main`, makes only the requested change, runs `npm run verify`
   (tsc, eslint, tests, build) until it is green, pushes the branch and
   opens a PR against `main` (what, why, how it was tested).
2. **`/tasdiq`** — only with the owner's explicit approval, the PR is
   squash-merged into `main`; the bot then follows the Cloud Build run
   (verify → migrate → deploy → smoke) and reports the result.
3. **`/qaytar`** — the command itself is the owner's approval: the bot opens
   a revert PR for the last merged bot change and, once CI is green,
   squash-merges it automatically and follows the Cloud Build deploy (no
   second `/tasdiq` needed).

Hard rules: the bot never pushes to `main`, merges only on the owner's
`/tasdiq` or `/qaytar`, and never
touches `src/lib/auth/**`, `src/lib/db/**`, `src/lib/gcp/**`, `src/proxy.ts`
or `supabase/migrations/` — if a task needs them, it stops and asks the owner.
