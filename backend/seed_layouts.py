"""Add the company's coach seat plans (layouts.COACHES) to the database.

Run by hand: .venv\\Scripts\\python seed_layouts.py [--dry-run]
Uses BUS_CHECK_DATABASE_URL (the limited app role). A plan whose name is
already there is left alone, so a plan that buses already use never changes.
"""
import sys

from psycopg.types.json import Jsonb

from database import APP, close_pool, get_connection
from layouts import COACHES, coach_plan, plan_problems, seat_numbers


def coach_layouts():
    for name, shape in COACHES.items():
        plan = coach_plan(*shape)
        seats = len(seat_numbers(plan))
        problems = plan_problems(plan, seats)
        if problems:
            raise ValueError(f"{name}: {problems}")
        yield f"{name} ({seats} места)", seats, plan


def main(dry_run: bool) -> None:
    with get_connection() as connection:
        for name, seats, plan in coach_layouts():
            added = connection.execute(
                f"""
                INSERT INTO {APP}.bus_layouts (name, seat_count, plan)
                VALUES (%s, %s, %s)
                ON CONFLICT (name) DO NOTHING
                RETURNING id
                """,
                (name, seats, Jsonb(plan)),
            ).fetchone()
            print(f"{'added' if added else 'already there'}: {name}")
        if dry_run:
            connection.rollback()
            print("Dry run: nothing saved.")


if __name__ == "__main__":
    try:
        main("--dry-run" in sys.argv)
    finally:
        close_pool()
