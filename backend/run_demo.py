"""Start the API on the demo data (see demo_db.py), for building the app.

    .venv\\Scripts\\python run_demo.py

The demo password (BUS_CHECK_DEMO_PASSWORD) and the demo signing key
(BUS_CHECK_DEMO_SECRET_KEY) are created in local-secrets.txt the first
time. They only open the demo data.
"""
import os
import secrets
from pathlib import Path

import uvicorn

from config import setting

SECRETS = Path(__file__).with_name("local-secrets.txt")


def demo_secret(key: str, length: int) -> str:
    """A demo-only secret, made once and kept in local-secrets.txt, so a
    restart neither changes the password nor logs anybody out."""
    value = setting(key)
    if not value:
        value = secrets.token_urlsafe(length)
        with SECRETS.open("a", encoding="utf-8") as file:
            file.write(f"\n{key}={value}\n")
        print(f"{key} was added to local-secrets.txt")
    return value


if __name__ == "__main__":
    url = setting("BUS_CHECK_TEST_ADMIN_URL")
    if not url:
        raise SystemExit("BUS_CHECK_TEST_ADMIN_URL is not set (TEST project only)")

    os.environ.update({
        "BUS_CHECK_DATABASE_URL": url,
        "BUS_CHECK_DB_ROLE": "bus_check_demo",
        "BUS_CHECK_APP_SCHEMA": "buscheck_demo",
        "BUS_CHECK_SOURCE_SCHEMA": "buscheck_demo_src",
        "BUS_CHECK_SECRET_KEY": demo_secret("BUS_CHECK_DEMO_SECRET_KEY", 48),
        "BUS_CHECK_FRONTEND_URL": "http://localhost:5174",
    })
    import auth  # after the settings above

    os.environ["BUS_CHECK_PASSWORD_HASH"] = auth.hash_password(demo_secret("BUS_CHECK_DEMO_PASSWORD", 9))
    uvicorn.run("main:app", host="127.0.0.1", port=8002)
