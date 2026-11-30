"""Seat plans of the coaches.

A plan is {"rows": [[cell, ...], ...]}, front of the coach first. Every row
has the same width (normally 5: two seats, the aisle, two seats). A cell is
either a seat number (1-99, as printed in the coach) or one of CELL_KINDS.
Example of a row next to the middle door: [27, 28, "aisle", "door", "door"].
"""
MAX_ROWS = 30
MAX_WIDTH = 7
CELL_KINDS = {"aisle", "door", "driver", "guide", "wc", "stairs", "empty"}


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
