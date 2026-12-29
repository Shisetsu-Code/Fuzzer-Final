@echo off
cd /d "%~dp0"
node dashboard/launch.mjs
if errorlevel 1 pause
