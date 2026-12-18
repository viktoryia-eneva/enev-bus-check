import uuid
from datetime import datetime, timedelta, timezone

from conftest import APP, SRC


def make_plan(seats: int) -> dict:
    """Rows of two + aisle + two, the last row padded."""
    numbers = list(range(1, seats + 1))
    rows = []
    while numbers:
        four = numbers[:4] + ["empty"] * (4 - len(numbers[:4]))
        numbers = numbers[4:]
        rows.append([four[0], four[1], "aisle", four[2], four[3]])
    return {"rows": rows}


def add_layout(client, office, name="Test coach 55", seats=55):
    response = client.post(
        "/layouts", headers=office,
        json={"name": name, "seat_count": seats, "plan": make_plan(seats)},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def ready_bus(client, office, bus_id=1):
    layout = add_layout(client, office, name=f"Coach for bus {bus_id}")
    assert client.put(f"/buses/{bus_id}/layout", headers=office,
                      json={"layout_id": layout}).status_code == 200
    return layout


def guide_link(client, office, bus_id=1):
    response = client.post(f"/buses/{bus_id}/guide-link", headers=office)
    assert response.status_code == 201, response.text
    url = response.json()["url"]
    assert url.startswith("https://bus.example.test/g#")
    return {"X-Guide-Token": url.split("#", 1)[1]}


# --- login -----------------------------------------------------------------

def test_everything_but_login_and_health_needs_the_office_login(client):
    assert client.get("/health").status_code == 200
    for path in ("/trips", "/trips/1", "/layouts", "/buses/1", "/auth/check"):
        assert client.get(path).status_code == 401
    assert client.get("/trips", headers={"Authorization": "Bearer nonsense"}).status_code == 401


def test_wrong_passwords_lock_the_address_out(client):
    for _ in range(5):
        assert client.post("/auth/login", json={"password": "wrong"}).status_code == 401
    response = client.post("/auth/login", json={"password": "wrong"})
    assert response.status_code == 429
    assert int(response.headers["Retry-After"]) > 0


def test_answers_are_never_cached_or_indexed(client):
    response = client.get("/health")
    assert response.headers["Cache-Control"] == "no-store"
    assert "noindex" in response.headers["X-Robots-Tag"]
    assert response.headers["Referrer-Policy"] == "no-referrer"


# --- trips -----------------------------------------------------------------

def test_trips_move_to_past_after_their_last_day(client, office, db):
    db.execute(
        f"INSERT INTO {SRC}.trips (id, destination, departure_date, return_date) VALUES "
        "(2, 'Old City', '2026-01-10', NULL), "
        "(3, 'Long Ago', '2026-01-01', '2026-01-03'), "
        "(4, 'Still On', '2026-01-01', '2099-01-03'), "
        "(5, 'Later', '2099-02-01', NULL)"
    )
    upcoming = client.get("/trips", headers=office).json()
    assert [t["id"] for t in upcoming] == [4, 1, 5]  # soonest first
    assert {t["id"]: t["bus_count"] for t in upcoming}[1] == 2

    past = client.get("/trips?past=true", headers=office).json()
    assert [t["id"] for t in past] == [2, 3]  # latest first


def test_finishing_moves_a_trip_to_finished_and_back(client, office):
    assert client.post("/trips/1/finish", headers=office).status_code == 200
    assert client.get("/trips", headers=office).json() == []
    finished = client.get("/trips?past=true", headers=office).json()
    assert [t["id"] for t in finished] == [1]

    assert client.delete("/trips/1/finish", headers=office).status_code == 200
    assert [t["id"] for t in client.get("/trips", headers=office).json()] == [1]


def test_trip_shows_its_buses_with_plan_and_counts(client, office):
    ready_bus(client, office, 1)
    client.put("/buses/1/seats/1", headers=office, json={"seat_number": 3})
    trip = client.get("/trips/1", headers=office).json()
    first, second = trip["buses"]
    assert first["layout_name"] == "Coach for bus 1"
    assert (first["passenger_count"], first["seated_count"]) == (2, 1)
    assert second["layout_id"] is None
    assert first["guide_link_expires_at"] is None


# --- plans -----------------------------------------------------------------

def test_bad_plans_are_refused_with_reasons(client, office):
    bad = make_plan(55)
    bad["rows"][0][0] = 2  # seat 2 twice
    response = client.post("/layouts", headers=office,
                           json={"name": "Bad", "seat_count": 55, "plan": bad})
    assert response.status_code == 400
    assert any("twice" in reason for reason in response.json()["detail"])

    response = client.post("/layouts", headers=office,
                           json={"name": "Short", "seat_count": 55, "plan": make_plan(54)})
    assert response.status_code == 400


def test_plan_names_are_unique_and_plans_in_use_stay(client, office):
    layout = ready_bus(client, office, 1)
    again = client.post("/layouts", headers=office,
                        json={"name": "Coach for bus 1", "seat_count": 54, "plan": make_plan(54)})
    assert again.status_code == 409
    assert client.delete(f"/layouts/{layout}", headers=office).status_code == 409


def test_changing_to_a_smaller_plan_unseats_only_the_missing_numbers(client, office):
    ready_bus(client, office, 1)
    client.put("/buses/1/seats/1", headers=office, json={"seat_number": 55})
    client.put("/buses/1/seats/2", headers=office, json={"seat_number": 10})

    smaller = add_layout(client, office, name="Coach 54", seats=54)
    response = client.put("/buses/1/layout", headers=office, json={"layout_id": smaller})
    assert response.json() == {
        "layout_id": smaller,
        "unseated": ["Test Person One"],
        "seat_count_differs": True,  # bus 1 has 55 seats in the Management data
    }

    seats = {p["id"]: p["seat"] for p in client.get("/buses/1", headers=office).json()["passengers"]}
    assert seats == {1: None, 2: 10}


# --- the bus screen --------------------------------------------------------

def test_bus_screen_shows_active_passengers_with_phone_and_no_egn(client, office):
    view = client.get("/buses/1", headers=office).json()
    assert [p["full_name"] for p in view["passengers"]] == ["Test Person One", "Test Person Two"]
    assert view["passengers"][0]["phone"] == "0888000001"
    assert set(view["passengers"][0]) == {"id", "full_name", "phone", "seat"}
    assert "egn" not in str(view).lower()


def test_seating_rules(client, office, db):
    db.execute(f"UPDATE {SRC}.trip_buses SET seats = 0 WHERE id = 1")
    assert client.put("/buses/1/seats/1", headers=office,
                      json={"seat_number": 1}).status_code == 409  # no plan at all
    db.execute(f"UPDATE {SRC}.trip_buses SET seats = 55 WHERE id = 1")
    ready_bus(client, office, 1)

    assert client.put("/buses/1/seats/1", headers=office, json={"seat_number": 1}).status_code == 200
    assert client.put("/buses/1/seats/2", headers=office, json={"seat_number": 1}).status_code == 409
    assert client.put("/buses/1/seats/2", headers=office, json={"seat_number": 56}).status_code == 400
    assert client.put("/buses/1/seats/3", headers=office, json={"seat_number": 2}).status_code == 404  # cancelled
    # Moving to another seat, then standing up
    assert client.put("/buses/1/seats/1", headers=office, json={"seat_number": 9}).status_code == 200
    assert client.put("/buses/1/seats/2", headers=office, json={"seat_number": 1}).status_code == 200
    assert client.put("/buses/1/seats/1", headers=office, json={"seat_number": None}).json() == {"seat": None}


def test_a_seat_held_by_someone_who_left_the_bus_is_freed(client, office, db):
    ready_bus(client, office, 1)
    client.put("/buses/1/seats/1", headers=office, json={"seat_number": 5})
    # The Management System moves the booking to bus 2
    db.execute(f"UPDATE {SRC}.bookings SET bus_id = 2 WHERE id = 1")
    db.execute(f"INSERT INTO {SRC}.bookings (id, name, phone, total_price_cents, trip_id, bus_id) "
               "VALUES (3, 'New', '0888000003', 1, 1, 1)")
    db.execute(f"INSERT INTO {SRC}.passengers (id, booking_id, full_name) VALUES (4, 3, 'Test Person Four')")
    assert client.put("/buses/1/seats/4", headers=office, json={"seat_number": 5}).status_code == 200


def test_checks_and_marks_work_offline_and_keep_the_newest_mark(client, office):
    check_id = str(uuid.uuid4())
    body = {"id": check_id, "label": "Stop Nis"}
    assert client.post("/buses/1/checks", headers=office, json=body).status_code == 201
    assert client.post("/buses/1/checks", headers=office, json=body).status_code == 201  # sent twice
    assert client.post("/buses/2/checks", headers=office, json=body).status_code == 409

    now = datetime.now(timezone.utc)
    newer = {"status": "present", "marked_at": now.isoformat()}
    older = {"status": "absent", "marked_at": (now - timedelta(minutes=5)).isoformat()}
    assert client.put(f"/checks/{check_id}/marks/1", headers=office, json=newer).status_code == 200
    late = client.put(f"/checks/{check_id}/marks/1", headers=office, json=older).json()
    assert late["status"] == "present"  # the older offline mark lost

    assert client.put(f"/checks/{check_id}/marks/3", headers=office,
                      json={"status": "present"}).status_code == 404  # cancelled booking

    check = client.get("/buses/1", headers=office).json()["checks"][0]
    assert check["label"] == "Stop Nis"
    assert check["marks"]["1"]["status"] == "present"
    assert check["marks"]["1"]["marked_by"] == "office"

    assert client.delete(f"/checks/{check_id}", headers=office).status_code == 200
    assert client.get("/buses/1", headers=office).json()["checks"] == []


def test_a_check_keeps_the_time_it_was_started_on_the_phone(client, office):
    now = datetime.now(timezone.utc)
    offline = {"id": str(uuid.uuid4()), "label": "Stop Edirne",
               "started_at": (now - timedelta(hours=2)).isoformat()}
    ahead = {"id": str(uuid.uuid4()), "label": "Clock ahead",
             "started_at": (now + timedelta(days=1)).isoformat()}
    made = client.post("/buses/1/checks", headers=office, json=offline).json()
    assert abs(datetime.fromisoformat(made["started_at"]) - (now - timedelta(hours=2))) < timedelta(seconds=1)
    made = client.post("/buses/1/checks", headers=office, json=ahead).json()
    assert datetime.fromisoformat(made["started_at"]) <= datetime.now(timezone.utc)


# --- guide links -----------------------------------------------------------

def test_guide_sees_only_the_bus_of_the_link(client, office):
    ready_bus(client, office, 1)
    guide = guide_link(client, office, 1)

    view = client.get("/guide/bus", headers=guide).json()
    assert view["bus"]["id"] == 1
    assert [p["full_name"] for p in view["passengers"]] == ["Test Person One", "Test Person Two"]
    assert view["link_expires_at"]

    # Office pages stay closed to a guide
    for path in ("/trips", "/buses/2", "/layouts"):
        assert client.get(path, headers=guide).status_code == 401


def test_guide_seats_and_marks_and_the_office_sees_it(client, office):
    ready_bus(client, office, 1)
    guide = guide_link(client, office, 1)
    assert client.put("/guide/seats/2", headers=guide, json={"seat_number": 4}).status_code == 200

    check_id = str(uuid.uuid4())
    assert client.post("/guide/checks", headers=guide,
                       json={"id": check_id, "label": "Hotel"}).status_code == 201
    assert client.put(f"/guide/checks/{check_id}/marks/2", headers=guide,
                      json={"status": "absent"}).status_code == 200

    office_view = client.get("/buses/1", headers=office).json()
    assert {p["id"]: p["seat"] for p in office_view["passengers"]}[2] == 4
    check = office_view["checks"][0]
    assert check["made_by"] == "guide"
    assert check["marks"]["2"] == {**check["marks"]["2"], "status": "absent", "marked_by": "guide"}


def test_guide_cannot_touch_another_bus(client, office):
    ready_bus(client, office, 1)
    guide = guide_link(client, office, 1)
    other_check = str(uuid.uuid4())
    client.post("/buses/2/checks", headers=office, json={"id": other_check, "label": "Bus 2"})

    assert client.put(f"/guide/checks/{other_check}/marks/1", headers=guide,
                      json={"status": "present"}).status_code == 404


def test_a_new_link_replaces_the_old_one_and_revoking_stops_it(client, office):
    first = guide_link(client, office, 1)
    second = guide_link(client, office, 1)
    assert client.get("/guide/bus", headers=first).status_code == 401
    assert client.get("/guide/bus", headers=second).status_code == 200

    assert client.delete("/buses/1/guide-link", headers=office).json() == {"revoked": 1}
    assert client.get("/guide/bus", headers=second).status_code == 401


def test_finishing_the_trip_ends_links_for_good(client, office):
    guide = guide_link(client, office, 1)
    client.post("/trips/1/finish", headers=office)
    assert client.get("/guide/bus", headers=guide).status_code == 401
    assert client.post("/buses/1/guide-link", headers=office).status_code == 409

    client.delete("/trips/1/finish", headers=office)  # reopened
    assert client.get("/guide/bus", headers=guide).status_code == 401


def test_links_end_at_midnight_of_the_last_day(client, office, db):
    guide = guide_link(client, office, 1)
    expires = client.get("/trips/1", headers=office).json()["buses"][0]["guide_link_expires_at"]
    assert expires.startswith("2036-12-12T23:59:59")  # one-day trip, Sofia time

    # A return date set later in the Management System moves the end
    db.execute(f"UPDATE {SRC}.trips SET return_date = '2036-12-14' WHERE id = 1")
    assert client.get("/guide/bus", headers=guide).json()["link_expires_at"].startswith(
        "2036-12-14T23:59:59")

    # Once the last day is over the link stops and no new one can be made
    db.execute(f"UPDATE {SRC}.trips SET departure_date = '2026-01-10', "
               "return_date = '2026-01-11' WHERE id = 1")
    assert client.get("/guide/bus", headers=guide).status_code == 401
    assert client.post("/buses/1/guide-link", headers=office).status_code == 409
    assert client.get("/trips/1", headers=office).json()["buses"][0]["guide_link_expires_at"] is None


def test_a_bus_named_after_a_coach_gets_its_plan(client, office, db):
    for name in ("6320 (4 места)", "CB3869 (4 места)"):
        add_layout(client, office, name=name, seats=4)

    db.execute(f"UPDATE {SRC}.trip_buses SET name = 'СВ6320АО' WHERE id = 1")
    db.execute(f"UPDATE {SRC}.trip_buses SET name = 'Автобус 2' WHERE id = 2")
    first, second = client.get("/trips/1", headers=office).json()["buses"]
    assert (first["layout_name"], first["layout_auto"]) == ("6320 (4 места)", True)
    assert second["layout_id"] is None

    # The number must match the coach letters too
    db.execute(f"UPDATE {SRC}.trip_buses SET name = 'СА3869РА' WHERE id = 2")
    assert client.get("/buses/2", headers=office).json()["layout"]["generic"] is True
    db.execute(f"UPDATE {SRC}.trip_buses SET name = 'св 3869 се' WHERE id = 2")
    assert client.get("/buses/2", headers=office).json()["layout"]["name"] == "CB3869 (4 места)"

    # Seats work on the automatic plan, and a plan picked by hand wins
    assert client.put("/buses/1/seats/1", headers=office, json={"seat_number": 2}).status_code == 200
    other = add_layout(client, office, name="Other", seats=4)
    client.put("/buses/1/layout", headers=office, json={"layout_id": other})
    layout = client.get("/buses/1", headers=office).json()["layout"]
    assert (layout["name"], layout["auto"]) == ("Other", False)


def test_a_coach_without_a_plan_gets_one_from_the_seat_count(client, office, db):
    # Bus 2 has 54 seats in the Management data and no plan of ours
    db.execute(f"INSERT INTO {SRC}.bookings (id, name, phone, total_price_cents, trip_id, bus_id, status) "
               "VALUES (3, 'Bus Two Booker', '0888000003', 1000, 1, 2, 'active')")
    db.execute(f"INSERT INTO {SRC}.passengers (id, booking_id, full_name, egn) "
               "VALUES (4, 3, 'Test Person Four', '0000000004')")
    layout = client.get("/buses/2", headers=office).json()["layout"]
    assert (layout["id"], layout["generic"], layout["auto"], layout["seat_count"]) == (None, True, True, 54)
    assert client.put("/buses/2/seats/4", headers=office, json={"seat_number": 54}).status_code == 200
    assert client.put("/buses/2/seats/4", headers=office, json={"seat_number": 55}).status_code == 400

    # A hired coach with 57 seats: 13 rows of 4 and a back row of 5
    db.execute(f"UPDATE {SRC}.trip_buses SET seats = 57 WHERE id = 2")
    rows = client.get("/buses/2", headers=office).json()["layout"]["plan"]["rows"]
    assert rows[-1] == [53, 54, 55, 56, 57] and len(rows) == 15

    # A plan picked by hand wins; dropping it brings the automatic one back
    # and frees only the seats the automatic plan lacks
    small = add_layout(client, office, name="Small", seats=4)
    client.put("/buses/2/layout", headers=office, json={"layout_id": small})
    assert client.get("/trips/1", headers=office).json()["buses"][1]["layout_generic"] is False
    assert client.put("/buses/2/seats/4", headers=office, json={"seat_number": 3}).status_code == 200
    assert client.delete("/buses/2/layout", headers=office).json() == {"unseated": []}
    view = client.get("/buses/2", headers=office).json()
    assert view["layout"]["generic"] is True
    assert {p["id"]: p["seat"] for p in view["passengers"]}[4] == 3


def test_wrong_guide_tokens_lock_the_address_out(client):
    for _ in range(5):
        assert client.get("/guide/bus", headers={"X-Guide-Token": "guess"}).status_code == 401
    assert client.get("/guide/bus", headers={"X-Guide-Token": "guess"}).status_code == 429
