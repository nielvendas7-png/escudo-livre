@echo off
chcp 65001 >nul
title Escudo Livre - Sentinela Visual (OCR Local)
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0pc-agent\sentinela-visual.ps1"
pause
