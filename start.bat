@echo off
setlocal enabledelayedexpansion

title AMOGE Commercial Operations Platform
echo ============================================================
echo   AMOGE Commercial Operations Platform — Windows Launcher
echo ============================================================
echo.

if not exist ".env" (
  if exist ".env.example" (
    copy ".env.example" ".env" >nul
    echo [INFO] Created .env from .env.example. Please review secrets before production use.
  ) else (
    echo [ERROR] Missing .env and .env.example!
    pause
    exit /b 1
  )
)

where docker >nul 2>&1
if %ERRORLEVEL%==0 (
  echo [INFO] Starting PostgreSQL 16 (pgvector) via Docker Compose...
  docker compose up -d postgres
  if errorlevel 1 (
    echo [WARN] Could not start Docker postgres container. Ensure PostgreSQL is running locally.
  ) else (
    echo [INFO] Enabling PostgreSQL extensions (vector, pg_trgm)...
    docker compose exec -T postgres psql -U amoge -d amoge_ops -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm;" >nul 2>&1
  )
) else (
  echo [WARN] Docker not detected. Ensure PostgreSQL 16 with pgvector and pg_trgm is running on DATABASE_URL.
)

if not exist "node_modules" (
  echo [INFO] Installing npm dependencies...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
  call npx playwright install chromium
)

echo [INFO] Pushing Drizzle schema to PostgreSQL...
call npm run db:push
echo [INFO] Running idempotent seed (company profile, signatories, T^&C, H.S. catalog, admin)...
call npm run db:seed

for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /R /C:"IPv4 Address"') do (
  set "LAN_IP=%%a"
  goto :show_urls
)
:show_urls
if defined LAN_IP set "LAN_IP=%LAN_IP: =%"
echo [INFO] Starting Next.js dev server on all interfaces (0.0.0.0:3000)...
echo [INFO] Local URL:   http://localhost:3000
if defined LAN_IP echo [INFO] Network URL: http://%LAN_IP%:3000
call npm run dev
endlocal
