@echo off
cd /d "%~dp0.."
title Local Location Bridge (WinRT)
echo Starting Windows WinRT precise location bridge...
echo Close this window to stop the bridge.
node scripts\local-location-bridge.mjs
pause
