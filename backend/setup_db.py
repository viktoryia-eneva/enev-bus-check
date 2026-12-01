"""Set up a database for the bus check app: schema, tables, role, grants.

Usage:
    python setup_db.py [--dry-run]           the TEST project
    python setup_db.py --real [--dry-run]    the REAL project

Needs (environment or local-secrets.txt):
    TEST: BUS_CHECK_ADMIN_DATABASE_URL, BUS_CHECK_APP_DB_PASSWORD
    REAL: BUS_CHECK_REAL_ADMIN_URL (the postgres address of the real project);
          BUS_CHECK_REAL_APP_DB_PASSWORD is made the first time if missing.
Optional: BUS_CHECK_APP_SCHEMA (bus_check), BUS_CHECK_SOURCE_SCHEMA (public).

With --real it also adds the company's coach plans and writes the address
the app must use (BUS_CHECK_REAL_DATABASE_URL, user bus_check_app) to
local-secrets.txt, for Render. Nothing secret is printed.

Run it on the TEST project first. It never changes or reads Management
System data; it only adds the bus_check schema, the role and its grants.
It prints names and yes/no checks only - no client data, no passwords.
"""
import secrets
import sys
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

import psycopg
from psycopg.types.json import Jsonb

import schema
from config import setting
from layouts import COACHES, coach_plan, seat_numbers

ROLE = "bus_check_app"
SECRETS = Path(__file__).with_name("local-secrets.txt")
REAL_REF = "xzuiykxsipenqlkzzgjt"  # the real Supabase project


def keep_secret(key: str, value: str) -> None:
    with SECRETS.open("a", encoding="utf-8") as file:
        file.write(f"\n{key}={value}\n")


def app_url(admin_url: str, password: str) -> str:
    """The same address, but as bus_check_app with its own password."""
    parts = urlsplit(admin_url)
    user = parts.username or ""
    app_user = ROLE + user[len("postgres"):] if user.startswith("postgres") else ROLE
    host = parts.hostname + (f":{parts.port}" if parts.port else "")
    return urlunsplit(parts._replace(netloc=f"{app_user}:{quote(password, safe='')}@{host}"))


def seed_layouts(connection, app: str) -> None:
    """The company's coach plans; a plan already there is left alone."""
    for name, shape in COACHES.items():
        plan = coach_plan(*shape)
        seats = len(seat_numbers(plan))
        added = connection.execute(
            f"INSERT INTO {app}.bus_layouts (name, seat_count, plan) VALUES (%s, %s, %s) "
            f"ON CONFLICT (name) DO NOTHING RETURNING id",
            (f"{name} ({seats} места)", seats, Jsonb(plan)),
        ).fetchone()
        print(f"plan {name:8} {'added' if added else 'already there'}")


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
    real = "--real" in sys.argv
    app = setting("BUS_CHECK_APP_SCHEMA", "bus_check")
    src = setting("BUS_CHECK_SOURCE_SCHEMA", "public")

    if real:
        url = setting("BUS_CHECK_REAL_ADMIN_URL")
        if not url:
            sys.exit("BUS_CHECK_REAL_ADMIN_URL is not set in local-secrets.txt.")
        if REAL_REF not in url:
            sys.exit("Stopped: BUS_CHECK_REAL_ADMIN_URL is not the real project.")
        password = setting("BUS_CHECK_REAL_APP_DB_PASSWORD")
        if not password:
            password = secrets.token_urlsafe(30)
            keep_secret("BUS_CHECK_REAL_APP_DB_PASSWORD", password)
            print("A password for bus_check_app was made and kept in local-secrets.txt")
    else:
        url = setting("BUS_CHECK_ADMIN_DATABASE_URL")
        password = setting("BUS_CHECK_APP_DB_PASSWORD")
        if not url:
            sys.exit("BUS_CHECK_ADMIN_DATABASE_URL is not set.")
        if REAL_REF in url:
            sys.exit("Stopped: this is the real project. Use --real for it.")
    if len(password) < 24:
        sys.exit("The bus_check_app password is missing or shorter than 24 characters.")

    print(f"Database: {'REAL' if real else 'TEST'} project{' (dry run)' if dry_run else ''}\n")

    with psycopg.connect(url) as connection:
        for table in schema.READ_COLUMNS:
            if not connection.execute(
                "SELECT to_regclass(%s) IS NOT NULL", (f"{src}.{table}",)
            ).fetchone()[0]:
                sys.exit(f"Stopped: {src}.{table} does not exist. Wrong database?")

        schema.setup(connection, app, src, ROLE, password)
        ok = verify(connection, app, src)
        if ok and real:
            print()
            seed_layouts(connection, app)

        if not ok:
            connection.rollback()
            sys.exit("\nStopped: a check failed. Nothing was saved.")
        if dry_run:
            connection.rollback()
            print("\nDry run: everything checked, nothing was saved.")
        else:
            connection.commit()
            print("\nDone: bus check schema, role and grants are in place.")
            if real and not setting("BUS_CHECK_REAL_DATABASE_URL"):
                keep_secret("BUS_CHECK_REAL_DATABASE_URL", app_url(url, password))
                print("The app's address (BUS_CHECK_REAL_DATABASE_URL) is now in local-secrets.txt.")


if __name__ == "__main__":
    main()
