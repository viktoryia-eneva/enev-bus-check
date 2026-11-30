# ENEV Bus Check

A phone app for headcounts on Enev Group coach trips. The person in charge picks a trip and a bus, sees the seat map (2+2, middle door, 54–55 seats), seats each passenger once, and at every stop marks who is back on board. It is built to work without internet and sync later.

## How it fits with the Management System
Both apps share one PostgreSQL database on Supabase. The Management System owns trips, buses, bookings and passengers; this app reads them and never changes them. Its own data (seats, headcounts, finished trips) lives in a separate `bus_check` schema.

The app connects as the role `bus_check_app`, which can read names, trips, buses and the booking phone number, and nothing else. EGN numbers, prices and payments are closed to it in the database itself, not just hidden in the UI. Row-level security also keeps other roles out of the `bus_check` tables.

| Table | What |
| --- | --- |
| `seat_assignments` | Which passenger sits on which seat of a bus, for the whole trip |
| `checks` | One headcount (departure, a stop, the hotel); UUID ids so a phone can create them offline |
| `check_marks` | Present / absent per passenger per headcount |
| `finished_trips` | Trips closed by hand; deleting the row reopens the trip |

When the Management System deletes a passenger, bus or trip, the matching rows here go with it. That deletion is never blocked.

## Status
- [x] Database schema, limited role and tests
- [ ] API
- [ ] Phone screens (PWA)
- [ ] Offline mode
- [ ] Deployment

See `AGENTS.md` for commands and rules.
