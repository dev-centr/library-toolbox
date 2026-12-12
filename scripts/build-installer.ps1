<#
.SYNOPSIS
  Build the Windows installer with Ibex from the staged payload.

.DESCRIPTION
  Runs scripts/build-payload.ps1 (unless -SkipPayload), copies packaging/installer.kdl and
  packaging/contract.kdl into dist/payload/ (Ibex uses the folder that holds installer.kdl as the
  payload root), runs `ibex build dist/payload --plugin=<Plugin>`, and moves the result into dist/.

  -Plugin nsis          the release installer (needs makensis on PATH)
  -Plugin portable-zip  local check without NSIS
#>
[CmdletBinding()]
param(
  [ValidateSet("nsis", "portable-zip")][string]$Plugin = "nsis",
  [switch]$SkipPayload,
  [switch]$SkipEngine,
  [switch]$SkipDesktop
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$payload = Join-Path $repo "dist\payload"

if (-not $SkipPayload) {
  $args2 = @{}
  if ($SkipEngine) { $args2.SkipEngine = $true }
  if ($SkipDesktop) { $args2.SkipDesktop = $true }
  & (Join-Path $PSScriptRoot "build-payload.ps1") @args2
}
if (-not (Test-Path (Join-Path $payload "LibraryToolbox.exe"))) { throw "No staged payload at $payload; run scripts/build-payload.ps1" }

Copy-Item -Force (Join-Path $repo "packaging\installer.kdl") $payload
Copy-Item -Force (Join-Path $repo "packaging\contract.kdl") $payload
Remove-Item -Recurse -Force (Join-Path $payload "dist") -ErrorAction SilentlyContinue

& ibex build $payload --plugin=$Plugin
if ($LASTEXITCODE -ne 0) { throw "ibex build failed" }

$out = Join-Path $payload "dist"
Get-ChildItem $out -File | Where-Object { $_.Name -like "*setup*.exe" -or $_.Extension -eq ".zip" } | ForEach-Object {
  Copy-Item -Force $_.FullName (Join-Path $repo "dist\$($_.Name)")
  Write-Host "Built dist\$($_.Name)"
}