@echo off
REM Spru Bridge — запуск клиента (без VPN)
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  py lab_client.py
) else (
  python lab_client.py
)
pause
