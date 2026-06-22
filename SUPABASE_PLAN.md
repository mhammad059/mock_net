# Plan — GitHub Pages frontend + Supabase backend (per-user logs)

Goal: host the mock test on GitHub Pages (static) and give each registered user
their own saved test logs, viewable only by them. Keep the "no build step"
ethos (plain HTML/CSS/vanilla JS, Supabase loaded from a CDN).

## The core idea

GitHub Pages can only serve static files — it cannot run `server.py`. So every
`/api/*` endpoint the app currently calls gets re-homed:

| Today (server.py)            | After                                            |
|------------------------------|--------------------------------------------------|
| `GET /api/questions`         | static `questions.json` fetched by relative path |
| `POST /api/log`              | `insert` into Supabase `runs` table              |
| `GET /api/logs`              | `select` from `runs` (RLS-scoped to the user)    |
| `GET /api/logs/<id>`         | `select … eq('id', id)` from `runs`              |
| `POST /api/review`           | `upsert` into Supabase `reviews` table           |

Security model: the Supabase **anon (publishable) key is meant to live in client
code** — it is not a secret. Data isolation comes from **Row-Level Security
(RLS)**: every policy requires `auth.uid() = user_id`, so a user can only ever
read/write their own rows, even though everyone shares one key. The question
bank + answer keys stay public (already true; fine for a study tool).

## Decisions (LOCKED 2026-06-22)

1. **Auth model — gated save.** Anonymous visitors can take tests (practice).
   Saving a run and viewing log history require sign-in. (Result still shows
   in-memory if you finish a test while logged out; we prompt "sign in to save".)
2. **All-Supabase, single backend.** No dual/pluggable backend. All database
   calls live behind one thin module `app/api.js` (good structure, not two
   implementations). The local `logs/*.md` AI-analysis workflow is replaced by an
   **"Export run as .md/JSON"** button (see P6). `server.py` becomes optional —
   local dev can be `python3 -m http.server` from `docs/`, talking to Supabase
   like the live site (requires internet).
3. **Login method — email + password only.** (Google OAuth can be added later.)

## Architecture change: one thin data-access module

Introduce **`app/api.js`** — a single module (Supabase only) that the UI calls
instead of `fetch('/api/…')`:

```js
DB = {
  // auth
  getUser(), onAuthChange(cb), signUp(email, pw), signIn(email, pw), signOut(),
  // data
  getQuestions(), saveRun(run), listRuns(), getRun(id), saveReview(q),
}
```

Swap the 5 fetch sites in `app.js` to call `DB.*`: `loadBank → DB.getQuestions`,
`submitTest → DB.saveRun`, `persistReview → DB.saveReview`, `openLogs →
DB.listRuns`, `openRun → DB.getRun`. `DB` returns the **same shapes** the UI
already uses, so screen code barely changes. Keeping all DB code in this one
file is just clean structure — it is *not* a second backend.

`config.js` (kept out of nothing-secret trouble; anon key is publishable):
```js
window.APP_CONFIG = {
  supabaseUrl: 'https://<ref>.supabase.co',
  supabaseAnonKey: '<publishable-anon-key>',
};
```

Supabase client with no bundler:
```js
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
```

## Supabase setup (dashboard)

1. Create a project → copy **Project URL** and **anon/public key** into `config.js`.
2. Authentication → Providers → enable **Email**. For frictionless signup,
   optionally turn **off** "Confirm email" while developing.
3. Run the SQL below (SQL Editor).

### Schema + RLS (paste-ready)

```sql
-- One row per submitted test. Score columns are extracted for cheap listing;
-- the full self-contained answer array (stem/options/explanation) lives in jsonb.
create table public.runs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  created_at     timestamptz not null default now(),
  time_limit_min int,
  limit_mode     text,
  overtime_sec   int,
  eng_correct    int, eng_total   int,
  math_correct   int, math_total  int,
  total_correct  int, total_total int,
  snapshot       jsonb,
  answers        jsonb not null
);
alter table public.runs enable row level security;

create policy "runs: read own"   on public.runs for select using (auth.uid() = user_id);
create policy "runs: insert own" on public.runs for insert with check (auth.uid() = user_id);
create policy "runs: delete own" on public.runs for delete using (auth.uid() = user_id);

create index runs_user_created_idx on public.runs (user_id, created_at desc);

-- Flagged questions as a study set (replaces review/<id>.md on disk).
create table public.reviews (
  user_id     uuid not null references auth.users(id) on delete cascade,
  question_id text not null,
  stem        text,
  options     jsonb,
  answer      text,
  explanation text,
  section     text,
  type        text,
  flagged_at  timestamptz not null default now(),
  primary key (user_id, question_id)
);
alter table public.reviews enable row level security;
create policy "reviews: all own" on public.reviews
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

`saveRun` insert maps the existing payload: extract the score fields into
columns, store `snapshot` and the enriched `answers` array as jsonb.
`saveReview` does `upsert(..., { onConflict: 'user_id,question_id' })` so
re-flagging is idempotent.

## Auth UI

- Top bar shows **"Sign in / Sign up"** (opens a small modal: email + password,
  toggle between the two) when logged out, or **`user@email ▾` → Sign out** when
  logged in.
- Gate: `saveRun` and the Logs screen require a session. On submit while logged
  out, show "Sign in to save this run" (the result still displays in-memory).
- `DB.onAuthChange` re-renders the top bar and refreshes the Logs list.

## Static-hosting / path fixes

The app currently uses absolute paths (`/app/app.js`, `/api/questions`) which
break under `https://<user>.github.io/<repo>/`. Fix by making the deployable a
**flat static folder with relative paths**:

- Make **`docs/`** the GitHub Pages source and the single home of the frontend:
  `index.html`, `style.css`, `app.js`, `api.js`, `config.js`, plus a copy of
  `questions.json`. All asset refs become relative (`./app.js`, `./questions.json`).
- Local dev = any static server from `docs/` (e.g. `python3 -m http.server`),
  talking to Supabase exactly like the live site. `server.py` is no longer
  required (it can be kept as a convenience static server or retired).

## Deployment (GitHub Pages)

1. `git init`, commit, push to a GitHub repo.
2. Settings → Pages → Source = **Deploy from branch**, branch `main`, folder
   `/docs`.
3. Site goes live at `https://<user>.github.io/<repo>/`. Custom domain optional.
4. **Never commit the `service_role` key** — only the anon/publishable key, which
   is safe in a public repo because RLS protects the data.

## Status (2026-06-22)

- ✅ **P1** — `api.js` data layer extracted; all 5 fetch sites call `DB.*`.
- ✅ **P2** — Supabase project `mock_net` (ref `gwsqcbclizeneedlewnp`); `runs` +
  `reviews` tables with RLS; email auth on; email confirmation off (autoconfirm).
- ✅ **P3** — `DB` points at Supabase (`api.js` + `config.js`); question bank stays
  a static asset. Verified end-to-end via curl: signup → insert → **RLS isolation**
  (A sees own run, B and anon see none) → delete-own. 
- ✅ **P4** — Email/password auth UI (top-bar Sign in/out, modal) + gated save
  (anonymous practice; sign-in required to save runs / view logs; a finished run
  is held and saved automatically if you sign in from the results screen).
- ✅ **P5** — frontend flattened into `docs/` (GitHub Pages source) with relative
  paths + `.nojekyll`; `docs/questions.json` is a deploy copy of `data/`; `server.py`
  reduced to a static file server for `docs/`. Verified: all assets resolve at root,
  bank loads (424), old `/app/` paths 404.
- ✅ **P6** — "Export .md / Export JSON" buttons on the Results and Run-view
  screens (client-side Blob download). The .md lists each wrong question in full
  (stem, options with correct + your pick marked, explanation) + unanswered — for
  offline / AI analysis. Verified the markdown builder output.
- 🔄 **P7** — deploy. Migration committed on `main` (`docs/` is Pages-ready;
  junk untracked; no secrets but the publishable anon key). Remaining = user
  actions (SSH push + Pages UI aren't reachable from the agent sandbox):
  1. `git push -u origin main`
  2. Make the repo **public** (free Pages requires it; the anon key is safe to expose).
  3. GitHub → Settings → Pages → Source **Deploy from branch** → `main` → `/docs` → Save.
  4. Site: `https://mhammad059.github.io/mock_net/` (~1 min to go live).

Cleanup: two throwaway verification accounts may remain in Supabase →
Authentication → Users (`met-verify-a-…@example.com`, `met-verify-b-…@example.com`);
delete them at will.

## Phased task list

- **P1 — Extract `api.js` (no behavior change yet).** Add `api.js` + `config.js`;
  swap the 5 fetch sites in `app.js` to `DB.*`. For this step `DB` can still wrap
  the existing `server.py` endpoints so we can verify nothing broke before
  introducing Supabase. *(pure groundwork)*
- **P2 — Supabase project + schema.** Create project, run the SQL, enable email
  auth, fill `config.js`. *(~30–45 min, no code)*
- **P3 — Point `DB` at Supabase.** Implement the data + auth methods against the
  Supabase client; normalize return shapes to match the UI. Remove the temporary
  server.py wiring from `DB`.
- **P4 — Auth UI + gated save.** Email/password sign in/up modal, top-bar user
  state, require sign-in for save + Logs (anonymous practice still allowed).
- **P5 — Static layout + relative paths.** Move frontend to `docs/`, fix paths,
  copy `questions.json`.
- **P6 — Export for AI analysis.** "Download run as .md/JSON" button on the run
  view (replaces the old on-disk `logs/*.md`).
- **P7 — Deploy.** Push, enable Pages, smoke-test signup → take test → save →
  confirm a second account cannot see the first account's runs (RLS isolation).

## What does NOT change

- The test engine, scoring, option shuffle, Review tab, timer, results breakdown,
  clickable wrong-question modal, and log-page rendering all stay as-is — they
  already read from in-memory shapes the data layer reproduces.
- The question bank stays a static JSON asset (not loaded into Postgres).
