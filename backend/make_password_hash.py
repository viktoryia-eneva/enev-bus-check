"""Turn the office password into the hash that Render needs.

    .venv\\Scripts\\python make_password_hash.py

You type the password twice (it is not shown). Copy the line it prints into
Render as BUS_CHECK_PASSWORD_HASH. The password itself is never stored
anywhere: not in a file, not in Render, not in git.
"""
from getpass import getpass

from auth import hash_password

MIN_LENGTH = 12

if __name__ == "__main__":
    first = getpass("New office password: ")
    if len(first) < MIN_LENGTH:
        raise SystemExit(f"Use at least {MIN_LENGTH} characters.")
    if getpass("Once more: ") != first:
        raise SystemExit("The two passwords are different. Nothing was made.")
    print()
    print("BUS_CHECK_PASSWORD_HASH (copy all of the next line):")
    print(hash_password(first))
