#!/bin/sh
set -e

# Wait for database if DATABASE_URL is set
if [ -n "$DATABASE_URL" ]; then
    echo "Checking database connection..."
    python - <<'EOF'
import os
import sys
import time
import dj_database_url
import psycopg

url = os.environ.get("DATABASE_URL")
if not url:
    sys.exit(0)

db_config = dj_database_url.parse(url)
host = db_config.get("HOST", "localhost")
port = db_config.get("PORT", 5432) or 5432
user = db_config.get("USER", "")
password = db_config.get("PASSWORD", "")
dbname = db_config.get("NAME", "")

print(f"Waiting for database at {host}:{port}...")
max_retries = 30
for attempt in range(1, max_retries + 1):
    try:
        conn = psycopg.connect(
            dbname=dbname,
            user=user,
            password=password,
            host=host,
            port=port,
            connect_timeout=3,
        )
        conn.close()
        print("Database connection established successfully!")
        sys.exit(0)
    except Exception as e:
        if attempt % 5 == 0 or attempt == 1:
            print(f"[{attempt}/{max_retries}] Waiting for database ({e})...")
        time.sleep(1)

print(f"Warning: Could not connect to database after {max_retries} attempts.")
sys.exit(1)
EOF
fi

# Run database migrations
echo "Applying database migrations..."
python manage.py migrate --noinput

# Collect static files
echo "Collecting static files..."
python manage.py collectstatic --noinput

# Seed demo data if AUTO_SEED_DEMO is enabled
if [ "$AUTO_SEED_DEMO" = "1" ] || [ "$AUTO_SEED_DEMO" = "true" ]; then
    echo "Seeding demo data..."
    python manage.py seed_demo --reset || echo "Demo seed command encountered an issue; continuing..."
fi

exec "$@"
