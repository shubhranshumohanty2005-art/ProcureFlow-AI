@echo off
setlocal enabledelayedexpansion
title ProcureFlow AI - Local Launcher
cd /d "%~dp0"

echo ================================================================
echo   ProcureFlow AI - Local Development Launcher
echo   (Never touches remote database or deploys to production)
echo ================================================================
echo.

REM --- Ensure .env and .dev.vars exist (NEVER overwrite existing files) ---
if not exist ".env" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env" >nul
    echo [INFO] Created .env from .env.example
  ) else (
    echo [ERROR] Missing .env.example file.
    goto :fail
  )
) else (
  echo [INFO] Keeping existing .env
)

if not exist ".dev.vars" (
  if exist ".dev.vars.example" (
    copy /Y ".dev.vars.example" ".dev.vars" >nul
    echo [INFO] Created .dev.vars from .dev.vars.example
  ) else (
    echo [ERROR] Missing .dev.vars.example file.
    goto :fail
  )
) else (
  echo [INFO] Keeping existing .dev.vars
)

REM --- Docker mode: run.bat docker ---
if /I "%~1"=="docker" (
  echo.
  echo [INFO] Starting ProcureFlow AI with Docker Compose...
  where docker >nul 2>&1
  if errorlevel 1 (
    echo [ERROR] Docker is not installed or not in PATH.
    echo         Install Docker Desktop: https://www.docker.com/products/docker-desktop/
    goto :fail
  )
  docker compose up --build
  if errorlevel 1 (
    echo [ERROR] Docker Compose failed to start. Make sure Docker Desktop is running.
    goto :fail
  )
  goto :end
)

REM --- Check Node.js and npm ---
where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo         Please install Node.js LTS from https://nodejs.org/
  goto :fail
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm is not installed or not in PATH.
  echo         Please reinstall Node.js LTS from https://nodejs.org/
  goto :fail
)

for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
for /f "delims=" %%v in ('npm -v') do set "NPM_VER=%%v"
echo [INFO] Detected Node %NODE_VER%, npm %NPM_VER%

REM --- Install dependencies if node_modules is missing ---
if not exist "node_modules" (
  echo.
  echo [INFO] node_modules not found. Installing dependencies...
  if exist "package-lock.json" (
    call npm ci --no-audit --no-fund
  ) else (
    call npm install --no-audit --no-fund
  )
  if errorlevel 1 (
    echo [ERROR] Failed to install npm dependencies.
    goto :fail
  )
) else (
  echo [INFO] node_modules already present.
)

REM --- Apply local D1 migrations (LOCAL ONLY) ---
echo.
echo [INFO] Applying local D1 database migrations...
call npx wrangler d1 migrations apply procureflow-db --local --persist-to .wrangler/state
if errorlevel 1 (
  echo [ERROR] Local D1 migration failed.
  goto :fail
)

REM --- Seed demo data ONLY if local database is empty ---
echo.
echo [INFO] Checking whether local database needs demo seed data...
node scripts\seed-if-empty.mjs
if errorlevel 1 (
  echo [ERROR] Failed while checking or seeding the local database.
  goto :fail
)

REM --- Start background browser opener that waits until server is healthy ---
echo.
echo [INFO] Starting ProcureFlow AI on http://localhost:5173 ...
echo [INFO] The browser will open automatically once the server is ready.
echo [INFO] Press Ctrl+C in this window to stop the server.
echo.
start "" /B powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 90;$i++){try{$r=Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:5173/api/health' -TimeoutSec 2;if($r.StatusCode -eq 200){Start-Process 'http://localhost:5173';break}}catch{};Start-Sleep -Seconds 1}"

call npm run dev -- --port 5173
if errorlevel 1 (
  echo [ERROR] Local dev server exited with an error.
  goto :fail
)

goto :end

:fail
echo.
echo [FAILED] ProcureFlow AI could not start. Review the error above.
pause
exit /b 1

:end
echo.
echo [INFO] ProcureFlow AI stopped.
pause
exit /b 0
