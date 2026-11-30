"""Settings come from the environment, or from backend/local-secrets.txt
(KEY=value lines, git-ignored) when they are not set there."""
import os
from pathlib import Path

SECRETS_FILE = Path(__file__).resolve().parent / "local-secrets.txt"


def setting(key: str, default: str = "") -> str:
    value = os.environ.get(key, "")
    if not value and SECRETS_FILE.exists():
        for line in SECRETS_FILE.read_text(encoding="utf-8").splitlines():
            name, _, found = line.partition("=")
            if name.strip() == key:
                value = found.strip()
    return value or default
