#!/usr/bin/env bash
set -euo pipefail

echo "============================================================"
echo "  AMOGE Commercial Operations Platform — Production Deploy  "
echo "============================================================"

if [ ! -f ".env" ]; then
  echo "[ERROR] .env file is missing. Copy .env.example and set production secrets." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

echo "[1/7] Starting PostgreSQL 16 (pgvector)..."
docker compose up -d postgres

echo "[2/7] Waiting for PostgreSQL healthcheck..."
until docker compose exec -T postgres pg_isready -U "${POSTGRES_USER:-amoge}" -d "${POSTGRES_DB:-amoge_ops}" >/dev/null 2>&1; do
  sleep 2
done

echo "[3/7] Enabling required PostgreSQL extensions (vector, pg_trgm)..."
docker compose exec -T postgres psql -U "${POSTGRES_USER:-amoge}" -d "${POSTGRES_DB:-amoge_ops}" \
  -c 'CREATE EXTENSION IF NOT EXISTS "vector"; CREATE EXTENSION IF NOT EXISTS "pg_trgm";'

echo "[4/7] Installing dependencies & Playwright Chromium..."
if [ -f "package-lock.json" ]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund
fi
npx playwright install chromium

echo "[5/7] Pushing database schema & running idempotent seed..."
npm run db:push
npm run db:seed

echo "[6/7] Typechecking and running business-rule test suite..."
npm run typecheck
npm test

echo "[7/7] Building Next.js production bundle..."
npm run build

echo "Build complete. Start with: npm run start (behind TLS reverse proxy e.g. Caddy/Nginx)."
