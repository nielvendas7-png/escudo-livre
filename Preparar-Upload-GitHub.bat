@echo off
chcp 65001 >nul
setlocal
title Escudo Livre - Preparar Pasta Limpa para Upload no GitHub

set "SRC=%~dp0"
if "%SRC:~-1%"=="\" set "SRC=%SRC:~0,-1%"
for %%I in ("%SRC%\..") do set "PARENT=%%~fI"
set "DEST=%PARENT%\escudo-livre-github"

echo.
echo ================================================================
echo   ESCUDO LIVRE - PREPARANDO PASTA LIMPA PARA O GITHUB / RENDER
echo ================================================================
echo.
echo Origem : %SRC%
echo Destino: %DEST%
echo.

if exist "%DEST%" rmdir /s /q "%DEST%"
mkdir "%DEST%"

robocopy "%SRC%" "%DEST%" /E /XD "node_modules" "%SRC%\app\data" ".git" ".gradle" "build" /XF "*.log" "blocklist-mega.txt" "Preparar-Upload-GitHub.bat" /NFL /NDL /NJH /NJS /NP >nul

echo [OK] Pasta limpa criada com sucesso (sem node_modules e sem dados privados)!
echo.
echo Proximo passo:
echo   1. No GitHub (github.com), crie o repositorio "escudo-livre".
echo   2. Clique em "uploading an existing file".
echo   3. Selecione TUDO dentro da pasta que vai abrir agora (Ctrl+A) e arraste para o GitHub.
echo   4. Clique em "Commit changes".
echo.

explorer "%DEST%"
endlocal
