@echo off
chcp 65001 >nul
rem Dubbelklicka EN gång: Windows kör sedan uppdateringen automatiskt varje timme.
schtasks /Create /F /SC HOURLY /TN "FC27 Radar uppdatering" /TR "wscript.exe \"%~dp0uppdatera-dolt.vbs\""
echo.
echo Klart. Tillägget uppdaterar sig nu själv varje timme, dolt i bakgrunden.
echo Ta bort med: schtasks /Delete /TN "FC27 Radar uppdatering" /F
pause
