@echo off
title FreshWater Arena - Starting...
color 0A

echo.
echo  =============================================
echo   FRESHWATER ARENA - Multi-Agent AI Competition
echo   100%% Free - Unlimited - Local
echo  =============================================
echo.

:: Check Docker is running
docker info >nul 2>&1
if errorlevel 1 (
    color 0C
    echo  [ERROR] Docker Desktop is not running!
    echo  Please start Docker Desktop and try again.
    echo.
    pause
    exit /b 1
)

echo  [OK] Docker Desktop is running
echo.

:: Navigate to project directory
cd /d "%~dp0"

:: Build and start all services
echo  [1/3] Building containers...
docker compose build --quiet 2>nul
if errorlevel 1 (
    echo  [INFO] First build - this may take a few minutes...
    docker compose build
)

echo  [2/3] Starting services...
docker compose up -d

:: Wait for services to stabilize
echo  [3/3] Waiting for services to start...
timeout /t 10 /nobreak >nul

:: Auto-pull model if needed
echo.
echo  Checking if LLM model is available...
for /f "tokens=*" %%i in ('docker exec arena-ollama ollama list 2^>nul ^| findstr /i "tinyllama"') do set MODEL_FOUND=1
if not defined MODEL_FOUND (
    echo  [INFO] Downloading tinyllama model (first time only, ~637MB)...
    docker exec arena-ollama ollama pull tinyllama:latest
) else (
    echo  [OK] Model already available
)

:: Show status
echo.
echo  =============================================
echo   ALL SYSTEMS ONLINE
echo  =============================================
echo.
echo   Dashboard:    http://localhost:3100
echo   API:          http://localhost:5600/api/health
echo   SearXNG:      http://localhost:8082
echo   n8n:          http://localhost:5680
echo.
echo   To stop: run STOP_ARENA.bat or close this window
echo  =============================================
echo.

:: Keep window open and show logs
docker compose logs -f backend
pause
