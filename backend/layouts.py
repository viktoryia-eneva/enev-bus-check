"""Seat plans of the coaches.

A plan is {"rows": [[cell, ...], ...]}, front of the coach first. Every row
has the same width (normally 5: two seats, the aisle, two seats). A cell is
either a seat number (1-99, as printed in the coach) or one of CELL_KINDS.
Example of a row next to the middle door: [27, 28, "aisle", "door", "door"].
"""
MAX_ROWS = 30
MAX_WIDTH = 7
CELL_KINDS = {"aisle", "door", "driver", "guide", "wc", "stairs", "empty"}


def coach_plan(right_front: int, right_back: int, left: int, back_row: int) -> dict:
    """A 2+2 coach with a middle door on the right, numbered row by row.

    The coach company describes a coach as: rows on the right before the
    middle door, rows on the right after it, rows on the left, and the seats
    of the back row (4, or 5 when the aisle has a seat too). The door takes
    the place of one row on the right, so left = right_front + 1 + right_back.
    """
    if left != right_front + 1 + right_back:
        raise ValueError("The left side must have one row more than the right side.")
    if back_row not in (4, 5):
        raise ValueError("The back row has 4 or 5 seats.")

    rows = [["driver", "empty", "aisle", "empty", "guide"]]
    seat = 1
    for row in range(left):
        if row == right_front:
            rows.append([seat, seat + 1, "aisle", "door", "door"])
            seat += 2
        else:
            rows.append([seat, seat + 1, "aisle", seat + 2, seat + 3])
            seat += 4
    if back_row == 5:
        rows.append([seat, seat + 1, seat + 2, seat + 3, seat + 4])
    else:
        rows.append([seat, seat + 1, "aisle", seat + 2, seat + 3])
    return {"rows": rows}


def simple_plan(seats: int) -> dict | None:
    """A plain plan for a coach we have no plan for (often a hired one),
    made from the seat count in the Management System: 2+2 rows numbered
    row by row, no middle door; one seat left over makes a back row of 5."""
    if not 1 <= seats <= 99:
        return None
    full, extra = divmod(seats, 4)
    back_five = extra == 1 and full >= 1
    if back_five:
        full -= 1
    rows = [["driver", "empty", "aisle", "empty", "guide"]]
    seat = 1
    for _ in range(full):
        rows.append([seat, seat + 1, "aisle", seat + 2, seat + 3])
        seat += 4
    if back_five:
        rows.append([seat, seat + 1, seat + 2, seat + 3, seat + 4])
    elif extra:
        cells = [seat + i for i in range(extra)] + ["empty"] * (4 - extra)
        rows.append([cells[0], cells[1], "aisle", cells[2], cells[3]])
    return {"rows": rows}


# The company's coaches, as described by the owner's family (2026-12).
# name: (right before the middle door, right after it, left, back row)
COACHES = {
    "6320": (6, 6, 13, 4),
    "M2726": (6, 5, 12, 5),
    "CB0839": (6, 6, 13, 5),
    "M5363": (6, 6, 13, 5),
    "CB3869": (7, 5, 13, 5),
}


def seat_numbers(plan: dict) -> list[int]:
    return [
        cell
        for row in plan.get("rows", [])
        for cell in row
        if isinstance(cell, int) and not isinstance(cell, bool)
    ]


def plan_problems(plan: dict, seat_count: int) -> list[str]:
    """Everything wrong with a plan; an empty list means it is fine."""
    rows = plan.get("rows") if isinstance(plan, dict) else None
    if not isinstance(rows, list) or not rows:
        return ["The plan needs a non-empty list of rows."]
    if len(rows) > MAX_ROWS:
        return [f"At most {MAX_ROWS} rows."]
    if set(plan) - {"rows"}:
        return ["The plan may only contain rows."]

    problems = []
    widths = {len(row) if isinstance(row, list) else -1 for row in rows}
    if len(widths) != 1 or not 1 <= widths.pop() <= MAX_WIDTH:
        problems.append(f"All rows need the same width, 1 to {MAX_WIDTH} cells.")

    for number, row in enumerate(rows, start=1):
        for cell in row if isinstance(row, list) else []:
            is_seat = isinstance(cell, int) and not isinstance(cell, bool)
            if is_seat and not 1 <= cell <= 99:
                problems.append(f"Row {number}: seat {cell} is outside 1-99.")
            elif not is_seat and cell not in CELL_KINDS:
                problems.append(f"Row {number}: unknown cell {cell!r}.")

    seats = seat_numbers(plan)
    doubles = sorted({s for s in seats if seats.count(s) > 1})
    if doubles:
        problems.append(f"Seat numbers used twice: {doubles}.")
    if len(seats) != seat_count:
        problems.append(f"The plan has {len(seats)} seats, not {seat_count}.")
    return problems
