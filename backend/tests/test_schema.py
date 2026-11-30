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
        if table == "bus_layouts":
            continue  # seat plans belong to no trip
        assert db.execute(f"SELECT COUNT(*) FROM {APP}.{table}").fetchone()[0] == 0


def add_layout(db, name="Test coach 55"):
    return db.execute(
        f"INSERT INTO {APP}.bus_layouts (name, seat_count, plan) "
        "VALUES (%s, 55, '{\"rows\": []}') RETURNING id",
        (name,),
    ).fetchone()[0]


def test_each_bus_gets_a_plan_that_can_be_changed(db):
    with as_app(db):
        first = add_layout(db, "Coach A")
        second = add_layout(db, "Coach B")
        choose = (
            f"INSERT INTO {APP}.bus_layout_choices (bus_id, layout_id) VALUES (%s, %s) "
            "ON CONFLICT (bus_id) DO UPDATE SET layout_id = EXCLUDED.layout_id"
        )
        db.execute(choose, (1, first))
        db.execute(choose, (2, first))
        db.execute(choose, (1, second))
        chosen = db.execute(
            f"SELECT bus_id, layout_id FROM {APP}.bus_layout_choices ORDER BY bus_id"
        ).fetchall()
    assert chosen == [(1, second), (2, first)]


def test_a_plan_in_use_cannot_be_deleted_until_its_bus_is_gone(db):
    with as_app(db):
        layout = add_layout(db)
        db.execute(
            f"INSERT INTO {APP}.bus_layout_choices (bus_id, layout_id) VALUES (1, %s)",
            (layout,),
        )

    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        with as_app(db):
            db.execute(f"DELETE FROM {APP}.bus_layouts WHERE id = %s", (layout,))

    db.execute(f"DELETE FROM {SRC}.trip_buses WHERE id = 1")
    with as_app(db):
        db.execute(f"DELETE FROM {APP}.bus_layouts WHERE id = %s", (layout,))


def test_plans_need_a_name_and_an_object(db):
    for name, plan in (("", "{}"), ("Coach", "[]")):
        with pytest.raises(psycopg.errors.CheckViolation):
            with as_app(db):
                db.execute(
                    f"INSERT INTO {APP}.bus_layouts (name, seat_count, plan) "
                    "VALUES (%s, 55, %s)",
                    (name, plan),
                )


def test_guide_links_store_only_a_32_byte_hash_and_must_expire_later(db):
    link = (
        f"INSERT INTO {APP}.guide_links (bus_id, token_hash, expires_at) "
        "VALUES (1, %s, now() + %s::interval)"
    )
    with as_app(db):
        db.execute(link, (bytes(32), "5 days"))

    for token_hash, valid_for in (
        (bytes(16), "5 days"),        # not a SHA-256
        (bytes(32), "5 days"),        # same hash twice
        (b"\x01" * 32, "-1 hour"),    # already expired
    ):
        with pytest.raises((psycopg.errors.CheckViolation, psycopg.errors.UniqueViolation)):
            with as_app(db):
                db.execute(link, (token_hash, valid_for))


def test_marks_say_whether_the_office_or_the_guide_made_them(db):
    check_id = uuid.uuid4()
    with as_app(db):
        db.execute(
            f"INSERT INTO {APP}.checks (id, bus_id, label, made_by) "
            "VALUES (%s, 1, 'Stop', 'guide')",
            (check_id,),
        )
        db.execute(
            f"INSERT INTO {APP}.check_marks (check_id, passenger_id, status) "
            "VALUES (%s, 1, 'present')",
            (check_id,),
        )
        db.execute(
            f"INSERT INTO {APP}.check_marks (check_id, passenger_id, status, marked_by) "
            "VALUES (%s, 2, 'absent', 'guide')",
            (check_id,),
        )
        by = db.execute(
            f"SELECT marked_by FROM {APP}.check_marks ORDER BY passenger_id"
        ).fetchall()
    assert by == [("office",), ("guide",)]

    with pytest.raises(psycopg.errors.CheckViolation):
        with as_app(db):
            db.execute(
                f"UPDATE {APP}.check_marks SET marked_by = 'someone' WHERE passenger_id = 1"
            )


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
