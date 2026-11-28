#!/bin/sh
set -e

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
