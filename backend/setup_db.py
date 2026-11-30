"""Set up a database for the bus check app: schema, tables, role, grants.

Usage:
    python setup_db.py [--dry-run]

Needs (environment or local-secrets.txt):
    BUS_CHECK_ADMIN_DATABASE_URL   the postgres (admin) address of the database
    BUS_CHECK_APP_DB_PASSWORD      password for the bus_check_app role
Optional: BUS_CHECK_APP_SCHEMA (bus_check), BUS_CHECK_SOURCE_SCHEMA (public).

Run it on the TEST project first. It never changes or reads Management
System data; it only adds the bus_check schema, the role and its grants.
It prints names and yes/no checks only - no client data, no passwords.
"""
import sys

import psycopg

import schema
from config import setting

ROLE = "bus_check_app"


def verify(connection, app: str, src: str) -> bool:
    ok = True

    for table in schema.APP_TABLES:
        found = connection.execute(
            "SELECT to_regclass(%s) IS NOT NULL", (f"{app}.{table}",)
        ).fetchone()[0]
        print(f"table {app}.{table:18} {'ok' if found else 'MISSING'}")
        ok &= found

    print()
    for table, allowed in schema.READ_COLUMNS.items():
        columns = [
            row[0]
            for row in connection.execute(
                """
                SELECT column_name FROM information_schema.columns
                WHERE table_schema = %s AND table_name = %s
                ORDER BY ordinal_position
                """,
                (src, table),
            )
        ]
        readable = [
            column
            for column in columns
            if connection.execute(
                "SELECT has_column_privilege(%s, %s, %s, 'SELECT')",
                (ROLE, f"{src}.{table}", column),
            ).fetchone()[0]
        ]
        right = sorted(readable) == sorted(allowed)
        hidden = len(columns) - len(readable)
        print(
            f"{ROLE} reads {src}.{table:11} {len(readable)} columns, "
            f"{hidden} hidden  {'ok' if right else 'WRONG'}"
        )
        ok &= right

    for column in ("egn",):
        can = connection.execute(
            "SELECT has_column_privilege(%s, %s, %s, 'SELECT')",
            (ROLE, f"{src}.passengers", column),
        ).fetchone()[0]
        print(f"{ROLE} can read EGN: {'YES - WRONG' if can else 'no  ok'}")
        ok &= not can

    for table in ("payments", "trip_expenses", "offers"):
        if connection.execute(
            "SELECT to_regclass(%s) IS NOT NULL", (f"{src}.{table}",)
        ).fetchone()[0]:
            can = connection.execute(
                "SELECT has_any_column_privilege(%s, %s, 'SELECT')",
                (ROLE, f"{src}.{table}"),
            ).fetchone()[0]
            print(f"{ROLE} can read {table}: {'YES - WRONG' if can else 'no  ok'}")
            ok &= not can

    return ok


def main():
    dry_run = "--dry-run" in sys.argv
    url = setting("BUS_CHECK_ADMIN_DATABASE_URL")
    password = setting("BUS_CHECK_APP_DB_PASSWORD")
    app = setting("BUS_CHECK_APP_SCHEMA", "bus_check")
    src = setting("BUS_CHECK_SOURCE_SCHEMA", "public")

    if not url:
        sys.exit("BUS_CHECK_ADMIN_DATABASE_URL is not set.")
    if len(password) < 24:
        sys.exit("BUS_CHECK_APP_DB_PASSWORD is missing or shorter than 24 characters.")

    with psycopg.connect(url) as connection:
        for table in schema.READ_COLUMNS:
            if not connection.execute(
                "SELECT to_regclass(%s) IS NOT NULL", (f"{src}.{table}",)
            ).fetchone()[0]:
                sys.exit(f"Stopped: {src}.{table} does not exist. Wrong database?")

        schema.setup(connection, app, src, ROLE, password)
        ok = verify(connection, app, src)

        if not ok:
            connection.rollback()
            sys.exit("\nStopped: a check failed. Nothing was saved.")
        if dry_run:
            connection.rollback()
            print("\nDry run: everything checked, nothing was saved.")
        else:
            connection.commit()
            print("\nDone: bus check schema, role and grants are in place.")


if __name__ == "__main__":
    main()
