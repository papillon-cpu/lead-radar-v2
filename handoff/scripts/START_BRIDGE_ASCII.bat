@echo off
REM ==========================================================
REM  SPRU BRIDGE - ЗАПУСТИ ЭТОТ ФАЙЛ, ОКНО НЕ ЗАКРЫВАЙ
REM  Работает без VPN. Нужен только Windows и PowerShell.
REM ==========================================================
title Spru Bridge - не закрывай это окно
cd /d "%~dp0"
echo.
echo   ============================================
echo    SPRU BRIDGE - канал к ноутбуку
echo   Жди, пока агент Spru подключится.
echo   Окно можно свернуть, но НЕ закрывай.
echo   Остановить: Ctrl+C
echo   ============================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bridge_client.ps1"
echo.
echo Клиент остановлен. Закрой окно.
pause
