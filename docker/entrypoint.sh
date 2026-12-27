#!/bin/sh
# Fills the public site URL (used for link-preview images) into the HTML pages,
# then starts PocketBase. SITE_URL comes from the container environment.
set -e
url="${SITE_URL%/}"
escaped=$(printf '%s' "$url" | sed 's/[&|\\]/\\&/g')
for f in /pb/templates/*.html; do
  sed "s|__SITE_URL__|$escaped|g" "$f" > "/pb/pb_public/$(basename "$f")"
done
exec /pb/pocketbase serve --http=0.0.0.0:8090 --dir=/pb/pb_data \
  --migrationsDir=/pb/pb_migrations --publicDir=/pb/pb_public "$@"
