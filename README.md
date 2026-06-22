# MET — Mock Entry Test

A free, browser-based mock test app for practising a university-style entrance
exam (English + Mathematics). It recreates the look and flow of a computer-based
test — timed sections, a Save-to-commit answer model, an in-test Review tab — and
adds accounts so each user gets a private history of their attempts, plus
clickable explanations for every question they miss.

**Live demo:** https://mhammad059.github.io/mock_net/

> Independent, unofficial study tool. Not affiliated with, endorsed by, or
> connected to any university, examination board, or testing organisation. All
> questions are for practice only.

## Features

- **424-question bank** — 110 Mathematics + 314 English (199 synonym/antonym,
  50 analogy, 50 sentence-completion, 15 reading-comprehension), each with a
  verified answer key and explanation.
- **Configurable tests** — choose how many English and Math questions, a time
  limit, and **hard** (auto-submit at zero) or **soft** (snapshot at the limit,
  then count up into overtime) timing.
- **Realistic exam flow** — answers commit only when you press **Save**;
  navigating away without saving discards the pick. **Prev/Next Section** buttons
  plus an in-test **Review** tab for flagging and revisiting unsure questions.
- **Fair scoring** — options are re-lettered randomly per question to neutralise
  the answer key's bias; marking is +1 correct / 0 wrong (no negative).
- **Results you can learn from** — English and Math totals plus a per-question
  breakdown where **wrong and unanswered questions are links** that open the full
  question with the correct answer and explanation.
- **Accounts & private history** — sign in (email + password) to save runs and
  browse your **Logs**; you can also practise anonymously without an account.
  Every user sees only their own data (enforced by database row-level security).
- **Export** — download any run as **Markdown or JSON** for offline review or AI
  analysis of your weak areas.

## Tech stack

- **Frontend:** plain HTML, CSS, and vanilla JavaScript — no build step, no
  framework. Lives in `docs/` and is served as a static site.
- **Backend:** [Supabase](https://supabase.com) — Auth (email/password) and a
  Postgres database with row-level security. The app calls Supabase directly from
  the browser; there is no server of our own.
- **Hosting:** GitHub Pages (static), free tier.

## Run it locally

```bash
git clone git@github.com:mhammad059/mock_net.git
cd mock_net
python3 server.py        # serves docs/ at http://localhost:8000/
# equivalent: python3 -m http.server -d docs 8000
```

Then open <http://localhost:8000/>. An internet connection is required (the app
talks to Supabase and loads the Supabase client from a CDN).

To point the app at **your own** Supabase project, edit `docs/config.js` with your
project URL and **anon/publishable** key, and create the tables — see
[`SUPABASE_PLAN.md`](SUPABASE_PLAN.md) for the paste-ready SQL (tables `runs` and
`reviews` with row-level security). The anon key is designed to live in client
code and is safe to commit; **never** put the `service_role` key in the app.

## Project structure

```
docs/            Deployable static site (GitHub Pages source)
  index.html       Start / test / results / logs / run-view screens + modals
  app.js           Test engine, scoring, log pages, auth UI
  api.js           Data layer — all Supabase calls live here (DB.*)
  config.js        Supabase URL + publishable anon key
  style.css        Styling
  questions.json   The question bank (copy of data/questions.json)
data/            Canonical question bank + human-readable renders and sources
server.py        Minimal local static file server for docs/
SUPABASE_PLAN.md Backend design, schema/SQL, and migration notes
```

> The bank is authored in `data/` and copied to `docs/questions.json` for serving
> (GitHub Pages only serves files under `docs/`). If you regenerate the bank, run
> `cp data/questions.json docs/questions.json`.

## License

No license is currently specified. The practice questions are compiled from
public preparation material and are provided for personal study only.
