"""The company's coach plans (no database needed)."""
import pytest

from layouts import COACHES, coach_plan, plan_problems, seat_numbers

EXPECTED_SEATS = {"6320": 54, "M2726": 51, "CB0839": 55, "M5363": 55, "CB3869": 55}


@pytest.mark.parametrize("name", COACHES)
def test_every_coach_plan_is_valid_and_numbered_1_to_n(name):
    plan = coach_plan(*COACHES[name])
    seats = seat_numbers(plan)
    assert len(seats) == EXPECTED_SEATS[name]
    assert seats == list(range(1, len(seats) + 1))
    assert plan_problems(plan, len(seats)) == []


def test_6320_matches_the_printed_scheme():
    rows = coach_plan(*COACHES["6320"])["rows"]
    assert rows[0] == ["driver", "empty", "aisle", "empty", "guide"]
    assert rows[1] == [1, 2, "aisle", 3, 4]
    assert rows[7] == [25, 26, "aisle", "door", "door"]
    assert rows[8] == [27, 28, "aisle", 29, 30]
    assert rows[-1] == [51, 52, "aisle", 53, 54]


def test_door_row_and_back_bench_of_cb3869():
    rows = coach_plan(*COACHES["CB3869"])["rows"]
    assert rows[8] == [29, 30, "aisle", "door", "door"]
    assert rows[-1] == [51, 52, 53, 54, 55]


def test_inconsistent_description_is_refused():
    with pytest.raises(ValueError):
        coach_plan(6, 6, 12, 5)
    with pytest.raises(ValueError):
        coach_plan(6, 6, 13, 3)
