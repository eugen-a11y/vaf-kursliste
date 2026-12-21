@echo off
chcp 65001 >nul
title Kursliste-Server
cd /d "%~dp0"
where py >nul 2>nul
if %errorlevel%==0 (py server.py %*) else (python server.py %*)
pause
