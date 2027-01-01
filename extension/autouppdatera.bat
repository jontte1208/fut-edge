@echo off
chcp 65001 >nul
rem Dubbelklicka EN gång: Windows kör sedan uppdateringen automatiskt var 10:e minut.
schtasks /Create /F /SC MINUTE /MO 10 /TN "FC27 Radar uppdatering" /TR "wscript.exe \"%~dp0uppdatera-dolt.vbs\""
echo.
echo Done. The extension now updates itself every 10 minutes, hidden in the background.
echo Remove with: schtasks /Delete /TN "FC27 Radar uppdatering" /F
pause
