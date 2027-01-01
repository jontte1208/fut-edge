@echo off
chcp 65001 >nul
rem Dubbelklicka EN gång: Windows kör sedan uppdateringen automatiskt varje timme.
schtasks /Create /F /SC HOURLY /TN "FC27 Radar uppdatering" /TR "wscript.exe \"%~dp0uppdatera-dolt.vbs\""
echo.
echo Done. The extension now updates itself every hour, hidden in the background.
echo Remove with: schtasks /Delete /TN "FC27 Radar uppdatering" /F
pause
