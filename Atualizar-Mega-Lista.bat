@echo off
chcp 65001 >nul
title Escudo Livre - Atualizar Mega-Lista de Cassinos
cd /d "%~dp0"
echo Baixando listas atualizadas de cassinos e casas de apostas...
node scripts\update-blocklists.js
node scripts\sync-shared.js
echo.
echo Concluido! Se o Filtro DNS estiver ativo, execute Ativar-Blindagem-Completa.bat para recarregar.
pause
