"""Start the API on the demo data (see demo_db.py), for building the app.

    .venv\\Scripts\\python run_demo.py

The demo password is BUS_CHECK_DEMO_PASSWORD in local-secrets.txt; it is
created there the first time. It only opens the demo data.
"""
import os
import secrets
from pathlib import Path

import uvicorn

from config import setting

SECRETS = Path(__file__).with_name("local-secrets.txt")


def demo_password() -> str:
    password = setting("BUS_CHECK_DEMO_PASSWORD")
    if not password:
        password = secrets.token_urlsafe(9)
        with SECRETS.open("a", encoding="utf-8") as file:
            file.write(f"\nBUS_CHECK_DEMO_PASSWORD={password}\n")
        print("A demo password was added to local-secrets.txt")
    return password


if __name__ == "__main__":
    url = setting("BUS_CHECK_TEST_ADMIN_URL")
    if not url:
        raise SystemExit("BUS_CHECK_TEST_ADMIN_URL is not set (TEST project only)")

    os.environ.update({
        "BUS_CHECK_DATABASE_URL": url,
        "BUS_CHECK_DB_ROLE": "bus_check_demo",
        "BUS_CHECK_APP_SCHEMA": "buscheck_demo",
        "BUS_CHECK_SOURCE_SCHEMA": "buscheck_demo_src",
        "BUS_CHECK_SECRET_KEY": secrets.token_urlsafe(48),
        "BUS_CHECK_FRONTEND_URL": "http://localhost:5174",
    })
    import auth  # after the settings above

    os.environ["BUS_CHECK_PASSWORD_HASH"] = auth.hash_password(demo_password())
    uvicorn.run("main:app", host="127.0.0.1", port=8002)
