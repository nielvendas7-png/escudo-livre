@echo off
chcp 65001 >nul
title Escudo Livre - Remover Blindagem (Guardiao)
cd /d "%~dp0"

net session >nul 2>&1
if %errorlevel% neq 0 (
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pc-agent\escudo-windows.ps1" -Acao remover
timeout /t 3 /nobreak >nul
exit /b
