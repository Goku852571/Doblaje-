@echo off
title VoiceStudio Web
cd /d "%~dp0"
echo ========================================================
echo   Iniciando VoiceStudio Servidor Web (Localhost)
echo ========================================================
set "PATH=%USERPROFILE%\.bun\bin;%USERPROFILE%\.local\bin;%PATH%"
echo Abriendo navegador en http://127.0.0.1:3900/ ...
start http://127.0.0.1:3900/
bun run dev:web
pause
