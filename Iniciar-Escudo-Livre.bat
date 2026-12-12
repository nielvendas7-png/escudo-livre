@echo off
chcp 65001 >nul
title Escudo Livre
cd /d "%~dp0"
powershell -NoProfile -WindowStyle Hidden -Command "$root = '%~dp0'.TrimEnd('\'); $nodeExe = Join-Path $root 'runtime\node.exe'; if (-not (Test-Path $nodeExe)) { $nodeExe = 'node' }; Start-Process -FilePath $nodeExe -ArgumentList 'app\server.js' -WorkingDirectory $root -WindowStyle Hidden; for ($i=0; $i -lt 25; $i++) { try { $t = New-Object System.Net.Sockets.TcpClient; $r = $t.BeginConnect('127.0.0.1', 3845, $null, $null); if ($r.AsyncWaitHandle.WaitOne(250, $false) -and $t.Connected) { $t.Close(); break }; $t.Close() } catch {}; Start-Sleep -Milliseconds 250 }; $appExe = @(\"$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe\", \"$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe\", \"$env:ProgramFiles\Google\Chrome\Application\chrome.exe\", \"$env:ProgramFiles (x86)\Google\Chrome\Application\chrome.exe\", \"$env:LocalAppData\Google\Chrome\Application\chrome.exe\") | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($appExe) { Start-Process -FilePath $appExe -ArgumentList '--app=http://127.0.0.1:3845' } else { Start-Process 'http://127.0.0.1:3845' }"
exit /b
