"""ENEV Bus Check API.

Two kinds of callers:
  office  the main login (Bearer token); sees every trip and bus
  guide   a guide link (X-Guide-Token header); sees one bus only

Trips, buses and passengers are read from the Management System tables
(SRC) and never changed. Everything this app writes goes to APP tables.
"""
from contextlib import asynccontextmanager
from datetime import date, datetime, time, timezone
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

import re

import psycopg
from psycopg.types.json import Jsonb
from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

import auth
from config import setting
from database import APP, SRC, close_pool, get_connection
from layouts import plan_problems, seat_numbers, simple_plan

SOFIA = ZoneInfo("Europe/Sofia")
CHECKS_SHOWN = 30
FRONTEND_URL = setting("BUS_CHECK_FRONTEND_URL", "http://localhost:5173").rstrip("/")


@asynccontextmanager
async def lifespan(_app):
    yield
    close_pool()


app = FastAPI(
    title="ENEV Bus Check",
    lifespan=lifespan,
    docs_url="/docs" if setting("BUS_CHECK_ENABLE_DOCS") == "1" else None,
    redoc_url=None,
    openapi_url="/openapi.json" if setting("BUS_CHECK_ENABLE_DOCS") == "1" else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted({"http://localhost:5173", FRONTEND_URL}),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "Authorization", "X-Guide-Token"],
    expose_headers=["Retry-After"],
)


@app.middleware("http")
async def privacy_headers(request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Robots-Tag"] = "noindex, nofollow"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


# ---------------------------------------------------------------------------
# Request bodies
# ---------------------------------------------------------------------------

class LoginRequest(BaseModel):
    password: str = Field(max_length=200)


class LayoutIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    seat_count: int = Field(ge=1, le=99)
    plan: dict[str, Any]

    @field_validator("name")
    @classmethod
    def strip_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Name is required")
        return value


class LayoutChoice(BaseModel):
    layout_id: int


class SeatIn(BaseModel):
    seat_number: int | None = Field(default=None, ge=1, le=99)


class CheckIn(BaseModel):
    id: UUID
    label: str = Field(min_length=1, max_length=80)
    # When the check was started on the phone; it may reach us much later
    started_at: datetime | None = None

    @field_validator("label")
    @classmethod
    def strip_label(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Label is required")
        return value


class MarkIn(BaseModel):
    status: Literal["present", "absent"]
    # When the mark was made on the phone; offline marks arrive later and
    # an older mark never overwrites a newer one
    marked_at: datetime | None = None


# ---------------------------------------------------------------------------
# Access
# ---------------------------------------------------------------------------

def client_address(request: Request) -> str:
    # Behind Render's proxy the real address is the last X-Forwarded-For entry
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[-1].strip()
    return request.client.host if request.client else "unknown"


def stop_if_blocked(client: str):
    wait = auth.retry_after(client)
    if wait:
        raise HTTPException(
            status_code=429,
            detail="Too many failed attempts",
            headers={"Retry-After": str(wait)},
        )


def require_office(authorization: str | None = Header(default=None)):
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token or not auth.verify_access_token(token):
        raise HTTPException(status_code=401, detail="Authentication required")


def require_guide(request: Request, x_guide_token: str | None = Header(default=None)) -> int:
    """The bus id of a working guide link."""
    client = client_address(request)
    stop_if_blocked(client)

    row = None
    if x_guide_token and len(x_guide_token) <= 100:
        with get_connection() as connection:
            row = connection.execute(
                f"""
                SELECT g.bus_id, t.departure_date, t.return_date
                FROM {APP}.guide_links g
                JOIN {SRC}.trip_buses tb ON tb.id = g.bus_id
                JOIN {SRC}.trips t ON t.id = tb.trip_id
                LEFT JOIN {APP}.finished_trips f ON f.trip_id = tb.trip_id
                WHERE g.token_hash = %s
                  AND g.revoked_at IS NULL
                  AND f.trip_id IS NULL
                """,
                (auth.guide_token_hash(x_guide_token),),
            ).fetchone()
        if row is not None and trip_is_over(row):
            row = None

    if row is None:
        auth.record_failure(client)
        raise HTTPException(status_code=401, detail="This link is no longer active")
    return row["bus_id"]


# ---------------------------------------------------------------------------
# Shared reads
# ---------------------------------------------------------------------------

def parse_day(text: str | None) -> date | None:
    try:
        return date.fromisoformat((text or "")[:10])
    except ValueError:
        return None


def trip_end(trip: dict) -> datetime | None:
    """23:59:59 Sofia time on the trip's last day: the return date from the
    Management System, or the departure day for a one-day trip."""
    leaves = parse_day(trip["departure_date"])
    back = parse_day(trip.get("return_date"))
    last = max(d for d in (leaves, back) if d) if (leaves or back) else None
    if last is None:
        return None
    return datetime.combine(last, time(23, 59, 59), SOFIA)


def trip_is_over(trip: dict) -> bool:
    end = trip_end(trip)
    return end is not None and end < datetime.now(SOFIA)


# Bus names in the Management System are number plates, e.g. "СВ6320АО".
# Cyrillic letters that look Latin are read as Latin, so the plate finds
# the plan named after the coach ("6320 (54 места)", "CB3869 (55 места)").
LOOKALIKE = str.maketrans("АВЕКМНОРСТУХ", "ABEKMHOPCTYX")
PLATE = re.compile(r"([A-Z]*)(\d{4})")


def plate_key(text: str) -> tuple[str, str] | None:
    clean = re.sub(r"[^A-Z0-9]", "", (text or "").upper().translate(LOOKALIKE))
    found = PLATE.search(clean)
    return (found.group(1), found.group(2)) if found else None


def plan_for_plate(bus_name: str, layouts: list[dict]) -> dict | None:
    """The one plan whose coach number is in the bus name, else None."""
    plate = plate_key(bus_name)
    if plate is None:
        return None
    found = []
    for layout in layouts:
        key = plate_key(layout["name"].split("(")[0])
        if key and key[1] == plate[1] and plate[0].startswith(key[0]):
            found.append(layout)
    return found[0] if len(found) == 1 else None


def bus_info(connection, bus_id: int) -> dict:
    bus = connection.execute(
        f"""
        SELECT tb.id, tb.name, tb.seats, tb.trip_id,
               t.destination, t.departure_date, t.return_date,
               t.departure_time, t.meeting_point,
               f.trip_id IS NOT NULL AS finished,
               l.id AS layout_id, l.name AS layout_name,
               l.seat_count AS layout_seat_count, l.plan
        FROM {SRC}.trip_buses tb
        JOIN {SRC}.trips t ON t.id = tb.trip_id
        LEFT JOIN {APP}.finished_trips f ON f.trip_id = t.id
        LEFT JOIN {APP}.bus_layout_choices c ON c.bus_id = tb.id
        LEFT JOIN {APP}.bus_layouts l ON l.id = c.layout_id
        WHERE tb.id = %s
        """,
        (bus_id,),
    ).fetchone()
    if bus is None:
        raise HTTPException(status_code=404, detail="Bus not found")

    # No plan picked by hand: use the one named after the coach, else a
    # plain plan with the seat count from the Management System
    bus["layout_auto"] = False
    bus["layout_generic"] = False
    bus["layout_manual"] = bus["layout_id"] is not None
    if bus["layout_id"] is None:
        layouts = connection.execute(
            f"SELECT id, name, seat_count, plan FROM {APP}.bus_layouts"
        ).fetchall()
        auto = plan_for_plate(bus["name"], layouts)
        if auto is not None:
            bus.update(layout_id=auto["id"], layout_name=auto["name"],
                       layout_seat_count=auto["seat_count"], plan=auto["plan"],
                       layout_auto=True)
        elif (plain := simple_plan(bus["seats"] or 0)) is not None:
            bus.update(layout_name=None, layout_seat_count=bus["seats"], plan=plain,
                       layout_auto=True, layout_generic=True)
    return bus


def bus_passengers(connection, bus: dict) -> list[dict]:
    """Active passengers of the bus. On a trip with one bus, bookings
    without a bus belong to it too."""
    return connection.execute(
        f"""
        SELECT p.id, p.full_name, b.phone, s.seat_number AS seat
        FROM {SRC}.passengers p
        JOIN {SRC}.bookings b ON b.id = p.booking_id
        LEFT JOIN {APP}.seat_assignments s
               ON s.passenger_id = p.id AND s.bus_id = %(bus)s
        WHERE b.status = 'active'
          AND (
              b.bus_id = %(bus)s
              OR (
                  b.bus_id IS NULL AND b.trip_id = %(trip)s
                  AND (SELECT count(*) FROM {SRC}.trip_buses
                       WHERE trip_id = %(trip)s) = 1
              )
          )
        ORDER BY p.full_name, p.id
        """,
        {"bus": bus["id"], "trip": bus["trip_id"]},
    ).fetchall()


def bus_checks(connection, bus_id: int) -> list[dict]:
    checks = connection.execute(
        f"""
        SELECT id, label, started_at, made_by
        FROM {APP}.checks WHERE bus_id = %s
        ORDER BY started_at DESC LIMIT {CHECKS_SHOWN}
        """,
        (bus_id,),
    ).fetchall()
    if not checks:
        return []

    marks = connection.execute(
        f"""
        SELECT check_id, passenger_id, status, marked_by, marked_at
        FROM {APP}.check_marks WHERE check_id = ANY(%s)
        """,
        ([c["id"] for c in checks],),
    ).fetchall()

    for check in checks:
        check["marks"] = {
            str(m["passenger_id"]): {
                "status": m["status"],
                "marked_by": m["marked_by"],
                "marked_at": m["marked_at"],
            }
            for m in marks
            if m["check_id"] == check["id"]
        }
    return checks


def bus_view(connection, bus_id: int) -> dict:
    """Everything one bus screen needs, for the office and the guide."""
    bus = bus_info(connection, bus_id)
    layout = None
    if bus["plan"] is not None:
        layout = {
            "id": bus["layout_id"],
            "name": bus["layout_name"],
            "seat_count": bus["layout_seat_count"],
            "plan": bus["plan"],
            "auto": bus["layout_auto"],
            "generic": bus["layout_generic"],
        }
    return {
        "bus": {"id": bus["id"], "name": bus["name"], "seats": bus["seats"]},
        "trip": {
            "id": bus["trip_id"],
            "destination": bus["destination"],
            "departure_date": bus["departure_date"],
            "return_date": bus["return_date"],
            "departure_time": bus["departure_time"],
            "meeting_point": bus["meeting_point"],
            "finished": bus["finished"],
            "over": trip_is_over(bus),
        },
        "layout": layout,
        "passengers": bus_passengers(connection, bus),
        "checks": bus_checks(connection, bus_id),
    }


# ---------------------------------------------------------------------------
# Shared writes (office and guide)
# ---------------------------------------------------------------------------

def set_seat(bus_id: int, passenger_id: int, seat_number: int | None) -> dict:
    with get_connection() as connection:
        bus = bus_info(connection, bus_id)
        riders = {p["id"] for p in bus_passengers(connection, bus)}
        if passenger_id not in riders:
            raise HTTPException(status_code=404, detail="Passenger is not on this bus")

        if seat_number is None:
            connection.execute(
                f"DELETE FROM {APP}.seat_assignments WHERE bus_id = %s AND passenger_id = %s",
                (bus_id, passenger_id),
            )
            return {"seat": None}

        if bus["plan"] is None:
            raise HTTPException(status_code=409, detail="Choose a seat plan first")
        if seat_number not in seat_numbers(bus["plan"]):
            raise HTTPException(status_code=400, detail="No such seat in this plan")

        # A seat still held by someone who has left this bus is freed
        holder = connection.execute(
            f"SELECT passenger_id FROM {APP}.seat_assignments WHERE bus_id = %s AND seat_number = %s",
            (bus_id, seat_number),
        ).fetchone()
        if holder and holder["passenger_id"] != passenger_id:
            if holder["passenger_id"] in riders:
                raise HTTPException(status_code=409, detail="Seat is taken")
            connection.execute(
                f"DELETE FROM {APP}.seat_assignments WHERE bus_id = %s AND seat_number = %s",
                (bus_id, seat_number),
            )

        try:
            connection.execute(
                f"""
                INSERT INTO {APP}.seat_assignments (bus_id, passenger_id, seat_number)
                VALUES (%s, %s, %s)
                ON CONFLICT (bus_id, passenger_id)
                DO UPDATE SET seat_number = EXCLUDED.seat_number, assigned_at = now()
                """,
                (bus_id, passenger_id, seat_number),
            )
        except psycopg.errors.UniqueViolation:
            raise HTTPException(status_code=409, detail="Seat is taken")
    return {"seat": seat_number}


def phone_time(value: datetime | None) -> datetime:
    """A time sent by a phone, which may be offline for hours. Without a
    time zone it is taken as UTC, and a clock running ahead never wins."""
    now = datetime.now(timezone.utc)
    if value is None:
        return now
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return min(value, now)


def create_check(bus_id: int, check: CheckIn, made_by: str) -> dict:
    with get_connection() as connection:
        bus_info(connection, bus_id)
        connection.execute(
            f"""
            INSERT INTO {APP}.checks (id, bus_id, label, made_by, started_at)
            VALUES (%s, %s, %s, %s, %s)
            ON CONFLICT (id) DO NOTHING
            """,
            (check.id, bus_id, check.label, made_by, phone_time(check.started_at)),
        )
        saved = connection.execute(
            f"SELECT id, bus_id, label, started_at, made_by FROM {APP}.checks WHERE id = %s",
            (check.id,),
        ).fetchone()
    if saved["bus_id"] != bus_id:
        raise HTTPException(status_code=409, detail="Check belongs to another bus")
    return saved


def check_bus(connection, check_id: UUID) -> int:
    row = connection.execute(
        f"SELECT bus_id FROM {APP}.checks WHERE id = %s", (check_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Check not found")
    return row["bus_id"]


def save_mark(check_id: UUID, passenger_id: int, mark: MarkIn, marked_by: str,
              only_bus: int | None = None) -> dict:
    marked_at = phone_time(mark.marked_at)

    with get_connection() as connection:
        bus_id = check_bus(connection, check_id)
        if only_bus is not None and bus_id != only_bus:
            raise HTTPException(status_code=404, detail="Check not found")
        bus = bus_info(connection, bus_id)
        if passenger_id not in {p["id"] for p in bus_passengers(connection, bus)}:
            raise HTTPException(status_code=404, detail="Passenger is not on this bus")

        connection.execute(
            f"""
            INSERT INTO {APP}.check_marks
                (check_id, passenger_id, status, marked_by, marked_at)
            VALUES (%s, %s, %s, %s, %s)
            ON CONFLICT (check_id, passenger_id) DO UPDATE
                SET status = EXCLUDED.status,
                    marked_by = EXCLUDED.marked_by,
                    marked_at = EXCLUDED.marked_at
                WHERE {APP}.check_marks.marked_at <= EXCLUDED.marked_at
            """,
            (check_id, passenger_id, mark.status, marked_by, marked_at),
        )
        return connection.execute(
            f"""
            SELECT status, marked_by, marked_at FROM {APP}.check_marks
            WHERE check_id = %s AND passenger_id = %s
            """,
            (check_id, passenger_id),
        ).fetchone()


# ---------------------------------------------------------------------------
# Public
# ---------------------------------------------------------------------------

@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/auth/login")
def login(body: LoginRequest, request: Request):
    client = client_address(request)
    stop_if_blocked(client)
    if not auth.verify_office_password(body.password):
        auth.record_failure(client)
        raise HTTPException(status_code=401, detail="Incorrect password")
    auth.clear_failures(client)
    return {"access_token": auth.create_access_token(), "token_type": "bearer"}


# ---------------------------------------------------------------------------
# Office
# ---------------------------------------------------------------------------

office = APIRouter(dependencies=[Depends(require_office)])


@office.get("/auth/check")
def check_login():
    return {"authenticated": True}


@office.get("/trips")
def list_trips(past: bool = False):
    """Upcoming trips (soonest first), or past ones (latest first). A trip
    is past after its last day, or earlier when finished by hand."""
    with get_connection() as connection:
        trips = connection.execute(
            f"""
            SELECT t.id, t.destination, t.departure_date, t.return_date,
                   t.departure_time, f.finished_at,
                   (SELECT count(*) FROM {SRC}.trip_buses tb
                    WHERE tb.trip_id = t.id) AS bus_count
            FROM {SRC}.trips t
            LEFT JOIN {APP}.finished_trips f ON f.trip_id = t.id
            ORDER BY t.departure_date, t.id
            """
        ).fetchall()

    chosen = [
        t for t in trips
        if (t["finished_at"] is not None or trip_is_over(t)) == past
    ]
    return chosen[::-1] if past else chosen


@office.get("/trips/{trip_id}")
def get_trip(trip_id: int):
    with get_connection() as connection:
        trip = connection.execute(
            f"""
            SELECT t.id, t.destination, t.departure_date, t.return_date,
                   t.departure_time, t.meeting_point, f.finished_at
            FROM {SRC}.trips t
            LEFT JOIN {APP}.finished_trips f ON f.trip_id = t.id
            WHERE t.id = %s
            """,
            (trip_id,),
        ).fetchone()
        if trip is None:
            raise HTTPException(status_code=404, detail="Trip not found")
        trip["over"] = trip_is_over(trip)
        links_work = trip["finished_at"] is None and not trip["over"]

        bus_ids = [
            row["id"]
            for row in connection.execute(
                f"SELECT id FROM {SRC}.trip_buses WHERE trip_id = %s ORDER BY id",
                (trip_id,),
            )
        ]
        trip["buses"] = []
        for bus_id in bus_ids:
            bus = bus_info(connection, bus_id)
            riders = bus_passengers(connection, bus)
            link = connection.execute(
                f"SELECT 1 FROM {APP}.guide_links WHERE bus_id = %s AND revoked_at IS NULL",
                (bus_id,),
            ).fetchone()
            trip["buses"].append({
                "id": bus_id,
                "name": bus["name"],
                "seats": bus["seats"],
                "layout_id": bus["layout_id"],
                "layout_name": bus["layout_name"],
                "layout_seat_count": bus["layout_seat_count"],
                "layout_auto": bus["layout_auto"],
                "layout_generic": bus["layout_generic"],
                "passenger_count": len(riders),
                "seated_count": sum(1 for p in riders if p["seat"] is not None),
                "guide_link_expires_at": trip_end(trip) if link and links_work else None,
            })
    return trip


@office.post("/trips/{trip_id}/finish")
def finish_trip(trip_id: int):
    with get_connection() as connection:
        if not connection.execute(
            f"SELECT 1 FROM {SRC}.trips WHERE id = %s", (trip_id,)
        ).fetchone():
            raise HTTPException(status_code=404, detail="Trip not found")
        connection.execute(
            f"INSERT INTO {APP}.finished_trips (trip_id) VALUES (%s) ON CONFLICT DO NOTHING",
            (trip_id,),
        )
        # Guide links die with the trip and do not come back on reopening
        connection.execute(
            f"""
            UPDATE {APP}.guide_links SET revoked_at = now()
            WHERE revoked_at IS NULL
              AND bus_id IN (SELECT id FROM {SRC}.trip_buses WHERE trip_id = %s)
            """,
            (trip_id,),
        )
    return {"finished": True}


@office.delete("/trips/{trip_id}/finish")
def reopen_trip(trip_id: int):
    with get_connection() as connection:
        connection.execute(
            f"DELETE FROM {APP}.finished_trips WHERE trip_id = %s", (trip_id,)
        )
    return {"finished": False}


@office.get("/layouts")
def list_layouts():
    with get_connection() as connection:
        return connection.execute(
            f"""
            SELECT l.id, l.name, l.seat_count, l.plan,
                   (SELECT count(*) FROM {APP}.bus_layout_choices c
                    WHERE c.layout_id = l.id) AS used_by
            FROM {APP}.bus_layouts l ORDER BY l.name
            """
        ).fetchall()


@office.post("/layouts", status_code=201)
def create_layout(layout: LayoutIn):
    problems = plan_problems(layout.plan, layout.seat_count)
    if problems:
        raise HTTPException(status_code=400, detail=problems)
    try:
        with get_connection() as connection:
            return connection.execute(
                f"""
                INSERT INTO {APP}.bus_layouts (name, seat_count, plan)
                VALUES (%s, %s, %s) RETURNING id, name, seat_count, plan
                """,
                (layout.name, layout.seat_count, Jsonb(layout.plan)),
            ).fetchone()
    except psycopg.errors.UniqueViolation:
        raise HTTPException(status_code=409, detail="A plan with this name exists")


@office.delete("/layouts/{layout_id}")
def delete_layout(layout_id: int):
    try:
        with get_connection() as connection:
            deleted = connection.execute(
                f"DELETE FROM {APP}.bus_layouts WHERE id = %s", (layout_id,)
            ).rowcount
    except psycopg.errors.ForeignKeyViolation:
        raise HTTPException(status_code=409, detail="This plan is used by a bus")
    if not deleted:
        raise HTTPException(status_code=404, detail="Plan not found")
    return {"deleted": True}


@office.get("/buses/{bus_id}")
def get_bus(bus_id: int):
    with get_connection() as connection:
        return bus_view(connection, bus_id)


@office.put("/buses/{bus_id}/layout")
def choose_layout(bus_id: int, choice: LayoutChoice):
    with get_connection() as connection:
        bus = bus_info(connection, bus_id)
        layout = connection.execute(
            f"SELECT id, seat_count, plan FROM {APP}.bus_layouts WHERE id = %s",
            (choice.layout_id,),
        ).fetchone()
        if layout is None:
            raise HTTPException(status_code=404, detail="Plan not found")

        connection.execute(
            f"""
            INSERT INTO {APP}.bus_layout_choices (bus_id, layout_id) VALUES (%s, %s)
            ON CONFLICT (bus_id) DO UPDATE
                SET layout_id = EXCLUDED.layout_id, chosen_at = now()
            """,
            (bus_id, layout["id"]),
        )
        # Seats keep their numbers; people on numbers the new plan lacks
        # lose their seat and are listed so they can be placed again
        removed = connection.execute(
            f"""
            DELETE FROM {APP}.seat_assignments
            WHERE bus_id = %s AND NOT (seat_number = ANY(%s))
            RETURNING passenger_id
            """,
            (bus_id, seat_numbers(layout["plan"])),
        ).fetchall()
        removed_ids = {row["passenger_id"] for row in removed}
        unseated = [
            p["full_name"] for p in bus_passengers(connection, bus) if p["id"] in removed_ids
        ]
    return {
        "layout_id": layout["id"],
        "unseated": unseated,
        "seat_count_differs": layout["seat_count"] != bus["seats"],
    }


@office.delete("/buses/{bus_id}/layout")
def forget_layout_choice(bus_id: int):
    """Drops a plan picked by hand, so the automatic one applies again."""
    with get_connection() as connection:
        bus = bus_info(connection, bus_id)
        connection.execute(
            f"DELETE FROM {APP}.bus_layout_choices WHERE bus_id = %s", (bus_id,)
        )
        bus = bus_info(connection, bus_id)
        removed = []
        if bus["plan"] is not None:
            removed = connection.execute(
                f"""
                DELETE FROM {APP}.seat_assignments
                WHERE bus_id = %s AND NOT (seat_number = ANY(%s))
                RETURNING passenger_id
                """,
                (bus_id, seat_numbers(bus["plan"])),
            ).fetchall()
        removed_ids = {row["passenger_id"] for row in removed}
        unseated = [
            p["full_name"] for p in bus_passengers(connection, bus) if p["id"] in removed_ids
        ]
    return {"unseated": unseated}


@office.put("/buses/{bus_id}/seats/{passenger_id}")
def office_set_seat(bus_id: int, passenger_id: int, seat: SeatIn):
    return set_seat(bus_id, passenger_id, seat.seat_number)


@office.post("/buses/{bus_id}/checks", status_code=201)
def office_create_check(bus_id: int, check: CheckIn):
    return create_check(bus_id, check, "office")


@office.put("/checks/{check_id}/marks/{passenger_id}")
def office_mark(check_id: UUID, passenger_id: int, mark: MarkIn):
    return save_mark(check_id, passenger_id, mark, "office")


@office.delete("/checks/{check_id}")
def delete_check(check_id: UUID):
    with get_connection() as connection:
        deleted = connection.execute(
            f"DELETE FROM {APP}.checks WHERE id = %s", (check_id,)
        ).rowcount
    if not deleted:
        raise HTTPException(status_code=404, detail="Check not found")
    return {"deleted": True}


@office.post("/buses/{bus_id}/guide-link", status_code=201)
def create_guide_link(bus_id: int):
    """A new link for the bus's guide. The old one stops working. The
    token is shown only now; it cannot be looked up later."""
    with get_connection() as connection:
        bus = bus_info(connection, bus_id)
        if bus["finished"]:
            raise HTTPException(status_code=409, detail="The trip is finished")

        # The link works until the end of the trip's last day. That day is
        # read again on every guide request, so a later return date in the
        # Management System moves it.
        expires_at = trip_end(bus)
        if expires_at is None:
            raise HTTPException(status_code=409, detail="The trip has no valid date")
        if expires_at <= datetime.now(SOFIA):
            raise HTTPException(status_code=409, detail="The trip is over")

        connection.execute(
            f"UPDATE {APP}.guide_links SET revoked_at = now() WHERE bus_id = %s AND revoked_at IS NULL",
            (bus_id,),
        )
        token, token_hash = auth.new_guide_token()
        connection.execute(
            f"INSERT INTO {APP}.guide_links (bus_id, token_hash, expires_at) VALUES (%s, %s, %s)",
            (bus_id, token_hash, expires_at),
        )
    # The token sits after "#": browsers never send that part to a server,
    # so it stays out of server logs and Referer headers
    return {"url": f"{FRONTEND_URL}/g#{token}", "expires_at": expires_at}


@office.delete("/buses/{bus_id}/guide-link")
def revoke_guide_link(bus_id: int):
    with get_connection() as connection:
        revoked = connection.execute(
            f"UPDATE {APP}.guide_links SET revoked_at = now() WHERE bus_id = %s AND revoked_at IS NULL",
            (bus_id,),
        ).rowcount
    return {"revoked": revoked}


# ---------------------------------------------------------------------------
# Guide: the same bus screen, limited to the link's bus
# ---------------------------------------------------------------------------

guide = APIRouter(prefix="/guide")


@guide.get("/bus")
def guide_bus(bus_id: int = Depends(require_guide)):
    with get_connection() as connection:
        bus = bus_info(connection, bus_id)
        view = bus_view(connection, bus_id)
    view["link_expires_at"] = trip_end(bus)
    return view


@guide.put("/seats/{passenger_id}")
def guide_set_seat(passenger_id: int, seat: SeatIn, bus_id: int = Depends(require_guide)):
    return set_seat(bus_id, passenger_id, seat.seat_number)


@guide.post("/checks", status_code=201)
def guide_create_check(check: CheckIn, bus_id: int = Depends(require_guide)):
    return create_check(bus_id, check, "guide")


@guide.put("/checks/{check_id}/marks/{passenger_id}")
def guide_mark(check_id: UUID, passenger_id: int, mark: MarkIn,
               bus_id: int = Depends(require_guide)):
    return save_mark(check_id, passenger_id, mark, "guide", only_bus=bus_id)


app.include_router(office)
app.include_router(guide)
