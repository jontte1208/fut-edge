# FC27 Trading Radar - hämtar senaste versionen från GitHub-repot till den här mappen.
# Chrome laddar om tillägget av sig självt inom en minut. Token (om du har en) och inställningar påverkas inte.
$ErrorActionPreference = "Stop"
$log = Join-Path $PSScriptRoot "uppdatera.log"
Start-Transcript -Path $log -Force | Out-Null
try {
$dir = $PSScriptRoot
$tokFile = Join-Path $dir "token.local.js"
$token = $null
if (Test-Path $tokFile) {
  $m = Select-String -Path $tokFile -Pattern 'github_pat_[A-Za-z0-9_]+'
  if ($m) { $token = $m.Matches[0].Value }
}
$ProgressPreference = "SilentlyContinue"
$old = (Get-Content (Join-Path $dir "manifest.json") -Raw | ConvertFrom-Json).version
# Kolla versionen först (liten fil) – ladda bara ner allt om det finns en ny.
try {
  $remote = (Invoke-WebRequest -Uri "https://raw.githubusercontent.com/jontte1208/fut-edge/main/extension/manifest.json" -UseBasicParsing -Headers @{ "Cache-Control" = "no-cache" }).Content | ConvertFrom-Json
  if ($remote.version -eq $old) { Write-Host "Already the latest version ($old)."; return }
} catch { Write-Host "Could not read the version, downloading anyway." }
$tmp = Join-Path $env:TEMP "fc27-radar-update"
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory $tmp | Out-Null
$zip = Join-Path $tmp "repo.zip"
$headers = @{ "User-Agent" = "fc27-radar-updater" }
if ($token) { $headers.Authorization = "Bearer $token" }
# Repot är publikt: fungerar även utan token.
Invoke-WebRequest -Uri "https://api.github.com/repos/jontte1208/fut-edge/zipball/main" -Headers $headers -OutFile $zip -UseBasicParsing
Expand-Archive -Path $zip -DestinationPath $tmp -Force
$src = Join-Path (Get-ChildItem $tmp -Directory | Select-Object -First 1).FullName "extension"
$new = (Get-Content (Join-Path $src "manifest.json") -Raw | ConvertFrom-Json).version
Copy-Item -Path (Join-Path $src "*") -Destination $dir -Recurse -Force
Remove-Item $tmp -Recurse -Force
if ($old -eq $new) { Write-Host "Already the latest version ($new)." } else { Write-Host "Updated $old -> $new. Chrome reloads the extension within a minute." }
} catch {
  Write-Host "ERROR: $($_.Exception.Message)"
} finally {
  # Den automatiska uppdateringen körs i bakgrunden utan fönster (via uppdatera-dolt.vbs), var 10:e minut.
  try {
    $vbs = Join-Path $PSScriptRoot "uppdatera-dolt.vbs"
    $q = schtasks /Query /TN "FC27 Radar uppdatering" /XML 2>$null | Out-String
    if ($q -and (Test-Path $vbs) -and (($q -notmatch "uppdatera-dolt.vbs") -or ($q -match "<Interval>PT1H</Interval>"))) {
      schtasks /Create /F /SC MINUTE /MO 10 /TN "FC27 Radar uppdatering" /TR "wscript.exe `"$vbs`"" | Out-Null
      Write-Host "Automatic updates now run hidden in the background every 10 minutes."
    }
  } catch { }
  Stop-Transcript | Out-Null
}
