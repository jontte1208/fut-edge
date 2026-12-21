@echo off
rem Dubbelklicka för att uppdatera FC27 Trading Radar.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uppdatera.ps1"
if "%1"=="" pause
