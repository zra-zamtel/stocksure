#!/usr/bin/env python3
"""Populate an external PostgreSQL database (e.g., Firebase Cloud SQL / Data Connect)
with StockSure mock data from JSON.

Examples:
    python scripts/populate_postgres.py --database-url "postgresql://user:pass@host:5432/db?sslmode=require"
    DATABASE_URL="postgresql://..." python scripts/populate_postgres.py --reset
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from urllib.parse import urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = REPO_ROOT / "backend"
DEFAULT_JSON = BACKEND_DIR / "data" / "mock_data.json"


def _load_env_database_url(env_path: Path) -> str:
    """Read DATABASE_URL from backend/.env if present and not already exported."""
    if not env_path.exists():
        return ""
    for line in env_path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        if key.strip() == "DATABASE_URL":
            return value.strip().strip('"').strip("'")
    return ""


def _mask_url(url: str) -> str:
    parsed = urlparse(url)
    host = parsed.hostname or "unknown-host"
    port = f":{parsed.port}" if parsed.port else ""
    db = parsed.path or ""
    return f"{parsed.scheme}://***@{host}{port}{db}"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run Django migrations (optional) and populate an external PostgreSQL database from JSON."
    )
    parser.add_argument(
        "--database-url",
        default="",
        help="PostgreSQL connection string. Defaults to DATABASE_URL env var or backend/.env.",
    )
    parser.add_argument(
        "--json",
        default=str(DEFAULT_JSON),
        help=f"Path to mock data JSON file (default: {DEFAULT_JSON}).",
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Delete existing mock shops/users from the JSON before inserting.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate JSON and database writes inside a rolled-back transaction.",
    )
    parser.add_argument(
        "--skip-migrate",
        action="store_true",
        help="Skip running Django migrations before populating.",
    )
    parser.add_argument(
        "--skip-base",
        action="store_true",
        help="Skip seeding default ZRA tax rules, app configs, and TaxMate answers.",
    )
    parser.add_argument(
        "--disable-server-side-cursors",
        action="store_true",
        help="Enable DB_DISABLE_SERVER_SIDE_CURSORS=1 (required by some transaction poolers).",
    )
    parser.add_argument(
        "--allow-non-postgres",
        action="store_true",
        help="Allow non-PostgreSQL DATABASE_URL values (e.g. for local testing).",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()

    db_url = (
        args.database_url
        or os.environ.get("DATABASE_URL", "")
        or _load_env_database_url(BACKEND_DIR / ".env")
    ).strip()

    if not db_url:
        print(
            "Error: No DATABASE_URL provided. Pass --database-url \"postgresql://...\" or set DATABASE_URL.",
            file=sys.stderr,
        )
        return 1

    if not args.allow_non_postgres and not db_url.startswith(("postgres://", "postgresql://")):
        print(
            f"Error: Expected a PostgreSQL URL (postgres:// or postgresql://), got scheme '{urlparse(db_url).scheme}'.\n"
            "Pass --allow-non-postgres if this was intentional.",
            file=sys.stderr,
        )
        return 1

    os.environ["DATABASE_URL"] = db_url
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
    # Allow CLI execution without requiring HTTP-server settings in the shell.
    os.environ.setdefault("DJANGO_SECRET_KEY", "cli-seed-ephemeral-secret-not-for-http-serving")
    os.environ.setdefault("DJANGO_ALLOWED_HOSTS", "localhost")
    os.environ.setdefault("ZAMTEL_WEBHOOK_SECRET", "cli-seed-ephemeral-zamtel-secret")
    os.environ.setdefault("DB_CONN_MAX_AGE", "0")
    if args.disable_server_side_cursors:
        os.environ["DB_DISABLE_SERVER_SIDE_CURSORS"] = "1"

    try:
        import django
        import dj_database_url  # noqa: F401
        import psycopg  # noqa: F401
    except ImportError as exc:
        print(
            f"Error: Missing Python dependency ({exc}).\n"
            "Activate your backend virtualenv or install dependencies first:\n"
            "  python3 -m venv backend/.venv && source backend/.venv/bin/activate\n"
            "  pip install -r backend/requirements.txt",
            file=sys.stderr,
        )
        return 1

    sys.path.insert(0, str(BACKEND_DIR))
    django.setup()

    from django.core.management import call_command

    print(f"Target database: {_mask_url(db_url)}")
    print(f"Mock JSON file : {args.json}")

    if not args.skip_migrate:
        print("Applying Django migrations...")
        call_command("migrate", interactive=False, verbosity=1)

    seed_kwargs = {
        "json": str(Path(args.json).resolve()),
        "reset": args.reset,
        "dry_run": args.dry_run,
        "skip_base": args.skip_base,
    }
    call_command("seed_json", **seed_kwargs)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
