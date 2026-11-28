@echo off
REM ==========================================================
REM  SPRU BRIDGE - автозапуск: клиент будет стартовать
REM  при каждом входе в Windows. Запусти это ОДИН РАЗ.
REM ==========================================================
title Spru Bridge - установка автозапуска
setlocal
set HERE=%~dp0
set STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup

if not exist "%STARTUP%" mkdir "%STARTUP%"

REM 1) ярлык на рабочий стол
powershell -NoProfile -Command ^
  "$s=New-Object -ComObject WScript.Shell; ^
   $l=$s.CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Spru Bridge.lnk'); ^
   $l.TargetPath='%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe'; ^
   $l.Arguments='-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"%HERE%bridge_client.ps1\"'; ^
   $l.WorkingDirectory='%HERE%'; ^
   $l.IconLocation='%SystemRoot%\System32\shell32.dll,13'; ^
   $l.Save()" >nul 2>&1

REM 2) автозапуск в Windows
copy /Y "%HERE%ЗАПУСТИ БРИДЖ.bat" "%STARTUP%\spru-bridge.bat" >nul 2>&1

REM 3) запуск прямо сейчас (в фоне)
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%HERE%bridge_client.ps1"

echo.
echo  ============================================
echo   Готово.
echo   - Клиент запущен в фоне прямо сейчас.
echo   - Ярлык "Spru Bridge" на рабочем столе.
echo   - Автозапуск при входе в Windows включён.
echo.
echo   Проверить: открой bridge_client.log рядом с этим
echo   файлом - там каждые 10 секунд идут строки.
echo  ============================================
echo.
pause
