@echo off
cd /d "%~dp0"
node scripts/local.mjs --stop --pause
if errorlevel 1 pause
