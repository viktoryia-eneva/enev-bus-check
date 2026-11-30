# ENEV Bus Check

A phone app for headcounts on Enev Group coach trips. The person in charge picks a trip and a bus, sees the seat map (2+2, middle door, 54–55 seats), seats each passenger once, and at every stop marks who is back on board. It is built to work without internet and sync later.

## How it fits with the Management System
Both apps share one PostgreSQL database on Supabase. The Management System owns trips, buses, bookings and passengers; this app reads them and never changes them. Its own data (seats, headcounts, finished trips) lives in a separate `bus_check` schema.

The app connects as the role `bus_check_app`, which can read names, trips, buses and the booking phone number, and nothing else. EGN numbers, prices and payments are closed to it in the database itself, not just hidden in the UI. Row-level security also keeps other roles out of the `bus_check` tables.

| Table | What |
| --- | --- |
| `bus_layouts` | Seat plans of the coaches the agency hires (rows, aisle, door, real seat numbers) |
| `bus_layout_choices` | Which plan each bus of a trip uses; picked late and can be changed |
| `seat_assignments` | Which passenger sits on which seat of a bus, for the whole trip |
| `checks` | One headcount (departure, a stop, the hotel); UUID ids so a phone can create them offline |
| `check_marks` | Present / absent per passenger per headcount |
| `finished_trips` | Trips closed by hand; deleting the row reopens the trip |
| `guide_links` | One link per bus for its guide; only a SHA-256 of the token is stored |

## Guide links
The office creates a link for each bus and sends it to that bus's guide. The guide opens it without a password and sees only that bus: passengers, seats and booking phones. The guide can also mark people present or absent, and the office sees those marks live, labelled as the guide's. A link stops working when the trip is finished, 5 days after departure at the latest, or at once when the office revokes it.

When the Management System deletes a passenger, bus or trip, the matching rows here go with it. That deletion is never blocked.

## Status
- [x] Database schema, limited role and tests
- [x] API (office and guide), with tests
- [ ] Phone screens (PWA)
- [ ] Offline mode
- [ ] Deployment

See `AGENTS.md` for commands and rules.
