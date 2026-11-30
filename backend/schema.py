"""The bus check tables and the limited database role the app runs as.

Management System tables (SOURCE schema, normally "public") are only read,
and only the columns in READ_COLUMNS. This app's own data lives in the APP
schema (normally "bus_check"). Everything here is idempotent: running it
again changes nothing that is already in place.
"""
import re

from psycopg import sql

NAME = re.compile(r"[a-z_][a-z0-9_]*\Z")

# The ONLY Management System data the app may see. No EGN, no money.
READ_COLUMNS = {
    "trips": ("id", "destination", "departure_date", "departure_time", "meeting_point"),
    "trip_buses": ("id", "trip_id", "name", "seats"),
    "bookings": ("id", "trip_id", "bus_id", "status", "phone"),
    "passengers": ("id", "booking_id", "full_name"),
}

APP_TABLES = ("seat_assignments", "checks", "check_marks", "finished_trips")

POLICY = "bus_check_app_access"


def check_names(*names: str) -> None:
    for name in names:
        if not NAME.match(name):
            raise ValueError(f"Not a safe SQL name: {name!r}")


def table_statements(app: str, src: str) -> list[str]:
    return [
        f"CREATE SCHEMA IF NOT EXISTS {app}",
        f"REVOKE ALL ON SCHEMA {app} FROM PUBLIC",
        # Where each passenger sits; one seat per passenger and per bus
        f"""
        CREATE TABLE IF NOT EXISTS {app}.seat_assignments (
            bus_id integer NOT NULL
                REFERENCES {src}.trip_buses(id) ON DELETE CASCADE,
            passenger_id integer NOT NULL
                REFERENCES {src}.passengers(id) ON DELETE CASCADE,
            seat_number smallint NOT NULL
                CHECK (seat_number BETWEEN 1 AND 99),
            assigned_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (bus_id, passenger_id),
            UNIQUE (bus_id, seat_number)
        )
        """,
        f"""
        CREATE INDEX IF NOT EXISTS seat_assignments_passenger_idx
            ON {app}.seat_assignments (passenger_id)
        """,
        # One headcount, e.g. "Departure Sofia" or "Stop Nis".
        # UUID ids so the phone can create one while offline.
        f"""
        CREATE TABLE IF NOT EXISTS {app}.checks (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            bus_id integer NOT NULL
                REFERENCES {src}.trip_buses(id) ON DELETE CASCADE,
            label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
            started_at timestamptz NOT NULL DEFAULT now()
        )
        """,
        f"""
        CREATE INDEX IF NOT EXISTS checks_bus_idx
            ON {app}.checks (bus_id, started_at)
        """,
        f"""
        CREATE TABLE IF NOT EXISTS {app}.check_marks (
            check_id uuid NOT NULL
                REFERENCES {app}.checks(id) ON DELETE CASCADE,
            passenger_id integer NOT NULL
                REFERENCES {src}.passengers(id) ON DELETE CASCADE,
            status text NOT NULL CHECK (status IN ('present', 'absent')),
            marked_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (check_id, passenger_id)
        )
        """,
        f"""
        CREATE INDEX IF NOT EXISTS check_marks_passenger_idx
            ON {app}.check_marks (passenger_id)
        """,
        # Trips closed by hand with "Finish"; deleting the row reopens it
        f"""
        CREATE TABLE IF NOT EXISTS {app}.finished_trips (
            trip_id integer PRIMARY KEY
                REFERENCES {src}.trips(id) ON DELETE CASCADE,
            finished_at timestamptz NOT NULL DEFAULT now()
        )
        """,
    ]


def ensure_role(connection, role: str, password: str | None) -> None:
    """Create the role, or update its password. Without a password the role
    cannot log in (used by the tests, which switch to it with SET ROLE)."""
    check_names(role)
    exists = connection.execute(
        "SELECT 1 FROM pg_roles WHERE rolname = %s", (role,)
    ).fetchone()

    # A new role gets no special powers by default; Supabase does not let us
    # name SUPERUSER-type attributes, so we check them after instead
    if password:
        statement = sql.SQL("{} ROLE {} LOGIN PASSWORD {}").format(
            sql.SQL("ALTER" if exists else "CREATE"),
            sql.Identifier(role),
            sql.Literal(password),
        )
    else:
        statement = sql.SQL("{} ROLE {} NOLOGIN").format(
            sql.SQL("ALTER" if exists else "CREATE"),
            sql.Identifier(role),
        )
    connection.execute(statement)

    powers = connection.execute(
        """
        SELECT rolsuper OR rolcreaterole OR rolcreatedb
               OR rolreplication OR rolbypassrls
        FROM pg_roles WHERE rolname = %s
        """,
        (role,),
    ).fetchone()[0]
    if powers:
        raise RuntimeError(f"Role {role} has special powers it must not have.")


def grant_access(connection, app: str, src: str, role: str) -> None:
    check_names(app, src, role)

    connection.execute(f"GRANT USAGE ON SCHEMA {src}, {app} TO {role}")

    # Start from nothing on the Management tables, then allow listed columns
    for table, columns in READ_COLUMNS.items():
        connection.execute(f"REVOKE ALL ON {src}.{table} FROM {role}")
        connection.execute(
            f"GRANT SELECT ({', '.join(columns)}) ON {src}.{table} TO {role}"
        )

    for table in APP_TABLES:
        connection.execute(
            f"GRANT SELECT, INSERT, UPDATE, DELETE ON {app}.{table} TO {role}"
        )
        # Row-level security on our tables: only this role gets rows
        connection.execute(f"ALTER TABLE {app}.{table} ENABLE ROW LEVEL SECURITY")
        add_policy(connection, app, table, role, "ALL")

    # If the Management tables have row-level security switched on (Supabase
    # may do that), the role would see no rows without a read policy
    for table in READ_COLUMNS:
        rls_on = connection.execute(
            """
            SELECT c.relrowsecurity
            FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = %s AND c.relname = %s
            """,
            (src, table),
        ).fetchone()[0]
        if rls_on:
            add_policy(connection, src, table, role, "SELECT")


def add_policy(connection, schema: str, table: str, role: str, command: str) -> None:
    exists = connection.execute(
        """
        SELECT 1 FROM pg_policies
        WHERE schemaname = %s AND tablename = %s AND policyname = %s
        """,
        (schema, table, POLICY),
    ).fetchone()
    if exists:
        return

    check_clause = " WITH CHECK (true)" if command == "ALL" else ""
    connection.execute(
        f"CREATE POLICY {POLICY} ON {schema}.{table} "
        f"FOR {command} TO {role} USING (true){check_clause}"
    )


def setup(connection, app: str, src: str, role: str, password: str | None) -> None:
    """Everything the app needs, in the caller's transaction."""
    check_names(app, src, role)
    for statement in table_statements(app, src):
        connection.execute(statement)
    ensure_role(connection, role, password)
    grant_access(connection, app, src, role)
