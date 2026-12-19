# ENEV Bus Check – agent guide

Read this file at the start of every session. It is the project map and the rules that always apply.

## What this is
A phone app (PWA) for the person in the coach on an Enev Group trip. Kept as simple as possible, in two steps per coach: **1 · Настаняване** (before the trip, put every passenger on a seat of the seat map) and **2 · Качване** (at the meeting point, tap a seat when the person gets on: red turns green; the missing ones are listed below with a call button). People board once and the coach leaves, so there are no stops. A trip with one coach opens that coach straight away. Works without internet and syncs later.

It is a separate project from the Enev Group Management System, but reads the same database: trips, buses and passengers come from the Management System tables, so nothing is typed twice.

## Data and access (the most important rule)
- Shared PostgreSQL on Supabase. Management System tables live in `public` (`SOURCE_SCHEMA`); this app's own tables live in `bus_check` (`APP_SCHEMA`).
- At runtime the app connects as the limited role `bus_check_app`. It can read only:
  - `trips`: id, destination, departure_date, return_date, departure_time, meeting_point
  - `trip_buses`: id, trip_id, name, seats
  - `bookings`: id, trip_id, bus_id, status, phone
  - `passengers`: id, booking_id, full_name
  and read/write the `bus_check` tables. **Never** widen this to EGN, prices, payments or expenses. The list lives in `backend/schema.py` (`READ_COLUMNS`) and is covered by tests.
- This app never writes to Management System tables.
- `backend/setup_db.py` creates the schema, tables, role and grants. It needs the admin (postgres) address and is run by hand, test database first.

## Map
| Path | What |
| --- | --- |
| `backend/main.py` | API: office routes (Bearer login) and guide routes (`X-Guide-Token`, one bus only) |
| `backend/auth.py` | Office password and tokens, guide link tokens, lockout after wrong tries |
| `backend/layouts.py` | Seat plan format and its validation |
| `backend/database.py` | Connection pool (as `bus_check_app`); tables are always written as `{APP}.x` / `{SRC}.x` |
| `backend/schema.py` | Tables, role grants, row-level security |
| `backend/setup_db.py` | One-off setup of a database (test first, then real) |
| `backend/config.py` | Reads settings from the environment or `local-secrets.txt` |
| `backend/tests/` | Tests, run against the TEST Supabase project only |
| `backend/seed_layouts.py` | Adds the company's coach plans (`layouts.COACHES`) to a database |
| `backend/demo_db.py`, `run_demo.py` | Demo data (made-up people, `buscheck_demo*` schemas on TEST) and the API on it, for building the app |
| `frontend/` | The phone app (React + Vite). `src/BusScreen.jsx` is the bus screen shared by office and guide; `src/styles.css` holds the whole look |
| `backend/local-secrets.txt` | Database addresses and passwords – git-ignored, never read aloud or commit |

## Commands
- Tests: `cd backend; .venv\Scripts\python -m pytest -q tests` (once: `.venv\Scripts\python -m pip install -r requirements-dev.txt`). They need `BUS_CHECK_TEST_ADMIN_URL` (TEST project, postgres user) and only touch the `buscheck_pytest*` schemas and the `bus_check_pytest` role.
- Run the API locally: `cd backend; .venv\Scripts\python -m uvicorn main:app --port 8002` (docs only with `BUS_CHECK_ENABLE_DOCS=1`; never on Render). Needs `BUS_CHECK_DATABASE_URL`, `BUS_CHECK_PASSWORD_HASH`, `BUS_CHECK_SECRET_KEY`, `BUS_CHECK_FRONTEND_URL`.
- Set up a database: `cd backend; .venv\Scripts\python setup_db.py [--dry-run]`.
- Demo for building the app: `cd backend; .venv\Scripts\python demo_db.py` (once, or to reset), then `.venv\Scripts\python run_demo.py` (API on 8002) and `cd frontend; npm run dev` (app on 5174; 5173 is the Management System). The demo password is `BUS_CHECK_DEMO_PASSWORD` in `local-secrets.txt`.

## Languages
Bulgarian and English, switched with БГ / EN (login, trip list, guide's dead-link page); the phone remembers the choice. Every text the app shows lives in `frontend/src/i18n.js`: add a key to both `bg` and `en`, never write text straight into a screen. Data (trip names, people) comes from the Management System as it is; `demo_db.py --en` loads English demo data for screenshots.

## Look of the app
Cream paper (`#f6f2ea`), deep teal (`#0b3c47`, `#0e6f7a`) and gold (`#c9a046`), taken from the ENEV logo. Lora for headings, Manrope for text, JetBrains Mono for small labels, all self-hosted (no Google requests). Trips are boarding-ticket cards; words are the coach's ("качени", "тръгване", "сборен пункт"). Movement: view transitions between screens, the name flies onto its seat, seats rise in one after another. Every animation respects reduced motion.
- `requirements.txt` pins exact versions.

## Project rules
- Seats are remembered per bus for the whole trip. Boarding is stored as a check (present/absent per passenger); the screen shows only the bus's latest check.
- A passenger is shown on a bus only while their booking is active and its `bus_id` is that bus; a stale seat from an earlier bus is ignored.
- Ids of checks are UUIDs so the phone can create them offline.
- Offline: every bus change goes through the outbox (`frontend/src/offline.js`) and is sent in order; checks and marks carry the phone's time (`started_at`, `marked_at`), clamped by `phone_time()` on the server. The last API answers are kept in localStorage and wiped on logout or a dead guide link. `public/sw.js` keeps only the app's own files, never API data.
- Buses and who rides in which bus come from the Management System only. A bus named after a coach's plate ("СВ6320АО") gets that coach's plan by itself (`plan_for_plate`, Cyrillic look-alike letters read as Latin); any other bus (often a hired coach) gets a plain 2+2 plan made from its seat count in the Management System (`simple_plan`, no middle door, a back row of 5 when one seat is left over). The office can pick a plan (`bus_layouts`) inside the bus instead; a plan picked by hand wins, can be changed, and "Автоматична схема" drops it again.
- Guide links: one per bus, the secret token is never stored (only its SHA-256), the guide sees only that bus (names, seats, booking phone) and may mark present/absent (`marked_by = 'guide'`). A link dies when the trip is finished, at 23:59 Sofia time on the trip's last day (`return_date`, or the departure day for a one-day trip, read live from the Management System), or when revoked. Every guide request checks all three. The guide screen blocks copying and shows a watermark (bus and date); a website cannot block screenshots.
- Timestamps are `timestamptz`.
- A trip moves to "Past" by itself after its last day; "Приключи" closes it earlier (and stops the guide links). Finished trips stay readable and can be reopened.
- Boarding uses the bus's latest check; the first tap on a bus with no check starts "Качване" by itself. "Започни отначало" (with a question first) starts a new one where everyone is red again, e.g. for the way back. The guide sees boarding only. Taps read the newest view (`current()` from `useBus`), so quick taps one after another all count.

## Rules for all ENEV projects
**Language.** Talk to the owner in Bulgarian. Code, comments and commit messages in English.

**Modern web.** For any HTML, CSS or client-side JS work, use the `modern-web-guidance` skill first. Baseline target: **Baseline Widely available**. Prefer native platform features over custom JS or libraries.

**Design must not look AI-generated.** No generic purple gradient hero, stock copy, or three identical icon cards. Use the ENEV brand and copy that sounds like the company. Ask about the look before inventing one.

**Security and privacy.**
- The shared database holds client names, phones and EGN numbers. Never paste them into external services, logs or commits.
- Never commit secrets. Never send project data to unknown or "free" AI APIs.

**Explaining the project.** Build first, explain the whole later. When a build step is finished, say so plainly ("✅ Стъпка X е готова") and explain it in 5–6 plain sentences: what, why, and how it fits the whole. No exercises, no terminal homework, no small isolated pieces. Add the same short entry to `docs/RESHENIYA.md` (the decisions log). Interview preparation (one project at a time, big picture first, then mock interviews in English) happens after all projects are built.

**Workflow.** Plan before large changes. Ask before deleting data, changing the schema of the real database or pushing. Run the tests before saying a change is done.
