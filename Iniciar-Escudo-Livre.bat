@echo off
chcp 65001 >nul
title Escudo Livre
cd /d "%~dp0"
powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath 'node' -ArgumentList 'app\server.js' -WorkingDirectory '%~dp0' -WindowStyle Hidden; for ($i=0; $i -lt 25; $i++) { try { $t = New-Object System.Net.Sockets.TcpClient; $r = $t.BeginConnect('127.0.0.1', 3845, $null, $null); if ($r.AsyncWaitHandle.WaitOne(250, $false) -and $t.Connected) { $t.Close(); break }; $t.Close() } catch {}; Start-Sleep -Milliseconds 250 }; Start-Process 'http://127.0.0.1:3845'"
exit /b
