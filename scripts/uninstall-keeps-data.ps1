# v0.45.0: the user's data survives uninstalling ToolBox (v0.52.0:
# the old Coffre's copies, set aside in %APPDATA%\ToolBox\coffre-ancien-<date>). Run by the Windows CI after
# `npm run dist:win`: silent install (per user), a marker file in the data
# folder, silent uninstall, then the marker must still be there.
# v0.54.0 (ADR 0076): « Ranger dans ToolBox » is gone. The entries an earlier
# version left (right click, HKCU, and « Envoyer vers ») are put there first,
# as on Thomas's PC: the install must remove them, nothing else.
# Usage: pwsh scripts/uninstall-keeps-data.ps1 dist/ToolBox-Setup-<version>.exe
param([Parameter(Mandatory = $true)][string]$Installer)
$ErrorActionPreference = 'Stop'

$installDir = Join-Path $env:LOCALAPPDATA 'Programs\ToolBox'
$dataDir = Join-Path $env:APPDATA 'ToolBox'
$marker = Join-Path $dataDir 'Test-desinstallation\marqueur-desinstallation.txt'
$content = "garde-moi $(Get-Date -Format o)"

function Wait-Until([scriptblock]$Condition, [string]$What) {
  for ($i = 0; $i -lt 120; $i++) {
    if (& $Condition) { return }
    Start-Sleep -Milliseconds 500
  }
  throw "Délai dépassé : $What"
}

$menuKeys = @(
  'HKCU:\Software\Classes\*\shell\ToolBox.Ranger',
  'HKCU:\Software\Classes\Directory\shell\ToolBox.Ranger'
)
$sendTo = Join-Path $env:APPDATA 'Microsoft\Windows\SendTo\Ranger dans ToolBox.lnk'
# What v0.47 to v0.53 installed (the same names).
foreach ($key in $menuKeys) {
  New-Item -Path "$key\command" -Force | Out-Null
  Set-ItemProperty -LiteralPath "$key\command" -Name '(default)' -Value '"C:\ancien\ToolBox.exe" --ranger "%1"'
}
New-Item -ItemType Directory -Force -Path (Split-Path $sendTo) | Out-Null
Set-Content -Path $sendTo -Value 'ancien raccourci' -Encoding utf8
# A neighbour that must stay untouched.
$neighbour = 'HKCU:\Software\Classes\*\shell\Voisin.Test'
New-Item -Path $neighbour -Force | Out-Null

Write-Host "Installation silencieuse : $Installer"
Start-Process -FilePath $Installer -ArgumentList '/S' -Wait
Wait-Until { Test-Path (Join-Path $installDir 'ToolBox.exe') } 'ToolBox.exe installé'

foreach ($key in $menuKeys) {
  if (Test-Path -LiteralPath $key) { throw "ÉCHEC : ancien clic droit resté après installation ($key)" }
}
if (Test-Path -LiteralPath $sendTo) { throw "ÉCHEC : ancien « Envoyer vers » resté après installation ($sendTo)" }
if (-not (Test-Path -LiteralPath $neighbour)) { throw "ÉCHEC : une clé voisine a été retirée ($neighbour)" }
Remove-Item -LiteralPath $neighbour -Force
Write-Host "OK : l'installation retire l'ancien « Ranger dans ToolBox » (clic droit et « Envoyer vers »), rien d'autre."

New-Item -ItemType Directory -Force -Path (Split-Path $marker) | Out-Null
Set-Content -Path $marker -Value $content -Encoding utf8
Write-Host "Marqueur écrit : $marker"

$uninstaller = Join-Path $installDir 'Uninstall ToolBox.exe'
if (-not (Test-Path $uninstaller)) { throw "Désinstalleur introuvable : $uninstaller" }
Write-Host "Désinstallation silencieuse : $uninstaller"
Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait
# The uninstaller copies itself and goes on in the background: wait for the app to be gone.
Wait-Until { -not (Test-Path (Join-Path $installDir 'ToolBox.exe')) } 'ToolBox.exe désinstallé'
Start-Sleep -Seconds 2

if (-not (Test-Path $marker)) { throw "ÉCHEC : la désinstallation a effacé les données ($marker)" }
$read = (Get-Content -Path $marker -Raw -Encoding utf8).Trim()
if ($read -ne $content) { throw "ÉCHEC : le marqueur a changé ($read)" }
Write-Host "OK : après désinstallation, le dossier de données et ses fichiers sont intacts ($dataDir)."

Remove-Item -Recurse -Force $marker
