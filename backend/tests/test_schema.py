import uuid

import psycopg
import pytest

import schema
from conftest import APP, ROLE, SRC, as_app, build


def test_app_reads_names_buses_trips_and_booking_phone(db):
    with as_app(db):
        names = db.execute(
            f"""
            SELECT p.full_name
            FROM {SRC}.passengers p
            JOIN {SRC}.bookings b ON b.id = p.booking_id
            WHERE b.bus_id = 1 AND b.status = 'active'
            ORDER BY p.id
            """
        ).fetchall()
        phone = db.execute(f"SELECT phone FROM {SRC}.bookings WHERE id = 1").fetchone()
        bus = db.execute(f"SELECT name, seats FROM {SRC}.trip_buses WHERE id = 1").fetchone()
        trip = db.execute(f"SELECT destination, departure_date FROM {SRC}.trips").fetchone()

    assert [n[0] for n in names] == ["Test Person One", "Test Person Two"]
    assert phone[0] == "0888000001"
    assert bus == ("Bus 1", 55)
    assert trip == ("Test City", "2026-12-12")


@pytest.mark.parametrize(
    "query",
    [
        f"SELECT egn FROM {SRC}.passengers",
        f"SELECT latin_name FROM {SRC}.passengers",
        f"SELECT * FROM {SRC}.passengers",
        f"SELECT total_price_cents FROM {SRC}.bookings",
        f"SELECT paid_amount_cents FROM {SRC}.bookings",
        f"SELECT name FROM {SRC}.bookings",
        f"SELECT price_cents FROM {SRC}.trips",
        f"SELECT guide FROM {SRC}.trip_buses",
        f"SELECT amount_cents FROM {SRC}.payments",
    ],
)
def test_app_cannot_read_egn_money_or_anything_unlisted(db, query):
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with as_app(db):
            db.execute(query)


@pytest.mark.parametrize(
    "query",
    [
        f"UPDATE {SRC}.passengers SET full_name = 'x' WHERE id = 1",
        f"DELETE FROM {SRC}.passengers WHERE id = 1",
        f"INSERT INTO {SRC}.trips (destination, departure_date) VALUES ('x', 'y')",
        f"UPDATE {SRC}.bookings SET status = 'cancelled' WHERE id = 1",
    ],
)
def test_app_never_writes_management_tables(db, query):
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with as_app(db):
            db.execute(query)


def test_one_seat_per_passenger_and_one_passenger_per_seat(db):
    with as_app(db):
        db.execute(
            f"INSERT INTO {APP}.seat_assignments (bus_id, passenger_id, seat_number) "
            "VALUES (1, 1, 7)"
        )

    with pytest.raises(psycopg.errors.UniqueViolation):
        with as_app(db):
            db.execute(
                f"INSERT INTO {APP}.seat_assignments (bus_id, passenger_id, seat_number) "
                "VALUES (1, 2, 7)"
            )

    with pytest.raises(psycopg.errors.UniqueViolation):
        with as_app(db):
            db.execute(
                f"INSERT INTO {APP}.seat_assignments (bus_id, passenger_id, seat_number) "
                "VALUES (1, 1, 8)"
            )

    with pytest.raises(psycopg.errors.CheckViolation):
        with as_app(db):
            db.execute(
                f"INSERT INTO {APP}.seat_assignments (bus_id, passenger_id, seat_number) "
                "VALUES (1, 2, 0)"
            )


def test_checks_take_ids_made_on_the_phone_and_marks_can_change(db):
    check_id = uuid.uuid4()
    with as_app(db):
        db.execute(
            f"INSERT INTO {APP}.checks (id, bus_id, label) VALUES (%s, 1, 'Stop')",
            (check_id,),
        )
        mark = (
            f"INSERT INTO {APP}.check_marks (check_id, passenger_id, status) "
            "VALUES (%s, 1, %s) "
            "ON CONFLICT (check_id, passenger_id) DO UPDATE SET status = EXCLUDED.status"
        )
        db.execute(mark, (check_id, "absent"))
        db.execute(mark, (check_id, "present"))
        status = db.execute(
            f"SELECT status FROM {APP}.check_marks WHERE check_id = %s", (check_id,)
        ).fetchall()

    assert status == [("present",)]

    with pytest.raises(psycopg.errors.CheckViolation):
        with as_app(db):
            db.execute(mark, (check_id, "maybe"))


def test_deleting_in_management_removes_our_rows_and_never_blocks(db):
    check_id = uuid.uuid4()
    with as_app(db):
        db.execute(
            f"INSERT INTO {APP}.seat_assignments (bus_id, passenger_id, seat_number) "
            "VALUES (1, 1, 1), (1, 2, 2)"
        )
        db.execute(
            f"INSERT INTO {APP}.checks (id, bus_id, label) VALUES (%s, 1, 'Start')",
            (check_id,),
        )
        db.execute(
            f"INSERT INTO {APP}.check_marks (check_id, passenger_id, status) "
            "VALUES (%s, 1, 'present'), (%s, 2, 'absent')",
            (check_id, check_id),
        )
        db.execute(f"INSERT INTO {APP}.finished_trips (trip_id) VALUES (1)")

    # The Management System deletes a passenger, then the whole trip
    db.execute(f"DELETE FROM {SRC}.passengers WHERE id = 1")
    assert db.execute(f"SELECT passenger_id FROM {APP}.seat_assignments").fetchall() == [(2,)]
    assert db.execute(f"SELECT passenger_id FROM {APP}.check_marks").fetchall() == [(2,)]

    db.execute(f"DELETE FROM {SRC}.trips WHERE id = 1")
    for table in schema.APP_TABLES:
        assert db.execute(f"SELECT COUNT(*) FROM {APP}.{table}").fetchone()[0] == 0


def test_other_roles_see_nothing_of_our_tables(db):
    db.execute(f"INSERT INTO {APP}.finished_trips (trip_id) VALUES (1)")
    db.execute("DROP ROLE IF EXISTS bus_check_pytest_other")
    db.execute("CREATE ROLE bus_check_pytest_other NOLOGIN")
    db.execute("GRANT bus_check_pytest_other TO CURRENT_USER WITH SET TRUE, INHERIT FALSE")
    try:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with db.transaction():
                db.execute("SET LOCAL ROLE bus_check_pytest_other")
                db.execute(f"SELECT * FROM {APP}.finished_trips")
    finally:
        db.execute("DROP ROLE bus_check_pytest_other")


def test_app_still_sees_rows_when_supabase_turns_on_row_level_security(db):
    for table in schema.READ_COLUMNS:
        db.execute(f"ALTER TABLE {SRC}.{table} ENABLE ROW LEVEL SECURITY")
    with db.transaction():
        schema.setup(db, APP, SRC, ROLE, None)

    with as_app(db):
        count = db.execute(f"SELECT COUNT(*) FROM {SRC}.passengers").fetchone()[0]
    assert count == 3


def test_setup_runs_twice_without_changes(db):
    def snapshot():
        return db.execute(
            """
            SELECT schemaname, tablename, policyname FROM pg_policies
            WHERE schemaname IN (%s, %s) ORDER BY 1, 2, 3
            """,
            (APP, SRC),
        ).fetchall()

    before = snapshot()
    with db.transaction():
        schema.setup(db, APP, SRC, ROLE, None)
    assert snapshot() == before
    build(db)  # a full rebuild works too


def test_unsafe_names_are_refused():
    with pytest.raises(ValueError):
        schema.check_names("public; DROP TABLE trips")
