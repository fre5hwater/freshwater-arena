@echo off
title FreshWater Arena - Stopping...
color 0E

echo.
echo  =============================================
echo   FRESHWATER ARENA - Shutting Down
echo  =============================================
echo.

cd /d "%~dp0"

echo  Stopping all services...
docker compose down

echo.
echo  [OK] All services stopped.
echo  Your data is preserved in Docker volumes.
echo.
echo  To restart: run START_ARENA.bat
echo.
pause
