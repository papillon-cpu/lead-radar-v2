@echo off
REM Ставит Spru Bridge в автозагрузку Windows и запускает.
setlocal
set SCRIPT=%~dp0lab_client.py
if not exist "%SCRIPT%" (
  echo Не найден lab_client.py рядом с этим файлом.
  pause & exit /b 1
)
where python >nul 2>nul
if errorlevel 1 (
  where py >nul 2>nul
  if errorlevel 1 (
    echo Нужен Python 3.10+ — https://www.python.org/downloads/ (галочка Add Python to PATH)
    pause & exit /b 1
  )
  set PY=py
) else (
  set PY=python
)
set STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup
if not exist "%STARTUP%" mkdir "%STARTUP%"
copy /Y "%~dp0start_bridge.bat" "%STARTUP%\spru-bridge.bat" >nul
echo Установлено: клиент будет стартовать при входе в Windows.
start "" /min "%PY%" "%SCRIPT%"
echo Запущено в фоне. Лог: %~dp0lab_client.log
pause
