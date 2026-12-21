# FC27 Trading Radar - hämtar senaste versionen från ditt GitHub-repo till den här mappen.
# Chrome laddar om tillägget av sig självt inom en minut. Din token och dina inställningar påverkas inte.
$ErrorActionPreference = "Stop"
$log = Join-Path $PSScriptRoot "uppdatera.log"
Start-Transcript -Path $log -Force | Out-Null
try {
$dir = $PSScriptRoot
$m = Select-String -Path (Join-Path $dir "token.local.js") -Pattern 'github_pat_[A-Za-z0-9_]+'
if (-not $m) { throw "Hittar ingen token i token.local.js" }
$token = $m.Matches[0].Value
$tmp = Join-Path $env:TEMP "fc27-radar-update"
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory $tmp | Out-Null
$zip = Join-Path $tmp "repo.zip"
$headers = @{ Authorization = "Bearer $token"; "User-Agent" = "fc27-radar-updater"; Accept = "application/vnd.github+json" }
Invoke-WebRequest -Uri "https://api.github.com/repos/jontte1208/fut-edge/zipball/main" -Headers $headers -OutFile $zip -UseBasicParsing
Expand-Archive -Path $zip -DestinationPath $tmp -Force
$src = Join-Path (Get-ChildItem $tmp -Directory | Select-Object -First 1).FullName "extension"
$old = (Get-Content (Join-Path $dir "manifest.json") -Raw | ConvertFrom-Json).version
$new = (Get-Content (Join-Path $src "manifest.json") -Raw | ConvertFrom-Json).version
Copy-Item -Path (Join-Path $src "*") -Destination $dir -Recurse -Force
Remove-Item $tmp -Recurse -Force
if ($old -eq $new) { Write-Host "Redan senaste versionen ($new)." } else { Write-Host "Uppdaterat $old -> $new. Chrome laddar om tillägget inom en minut." }
} catch {
  Write-Host "FEL: $($_.Exception.Message)"
} finally {
  Stop-Transcript | Out-Null
}
