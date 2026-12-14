@echo off
title VoiceStudio Desktop
cd /d "%~dp0"
echo ========================================================
echo   Iniciando VoiceStudio Desktop (Electron + NVIDIA CUDA)
echo ========================================================
set "PATH=%USERPROFILE%\.bun\bin;%USERPROFILE%\.local\bin;%PATH%"
bun run dev
pause
