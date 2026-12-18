<#
.SYNOPSIS
  Stage the installer payload (dist/payload) from release builds of the engine and the desktop app.

.DESCRIPTION
  1. dub build --build=release --compiler=ldc2          -> libtoolbox.exe (engine and CLI)
  2. cargo tauri build --no-bundle (in desktop/)        -> LibraryToolbox.exe (Tauri app, no installer)
  3. Copies both, plus LICENSE, into dist/payload/ as installer.kdl expects.
  Then: ibex build . [--plugin=nsis|portable-zip]

  -SkipEngine / -SkipDesktop reuse an earlier build of that half.
#>
[CmdletBinding()]
param(
  [switch]$SkipEngine,
  [switch]$SkipDesktop
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$payload = Join-Path $repo "dist\payload"
if (Test-Path $payload) { Remove-Item -Recurse -Force $payload }
New-Item -ItemType Directory -Force -Path (Join-Path $payload "engine") | Out-Null

Push-Location $repo
try {
  if (-not $SkipEngine) {
    & dub build --build=release --compiler=ldc2
    if ($LASTEXITCODE -ne 0) { throw "dub build failed" }
  }
  if (-not $SkipDesktop) {
    Push-Location (Join-Path $repo "desktop")
    try {
      & pnpm.cmd install --no-frozen-lockfile
      if ($LASTEXITCODE -ne 0) { throw "pnpm install failed" }
      & cargo tauri build --no-bundle
      if ($LASTEXITCODE -ne 0) { throw "cargo tauri build failed" }
    } finally { Pop-Location }
  }
} finally { Pop-Location }

# Cargo writes to CARGO_TARGET_DIR when it is set (for example, to keep build output off a full drive).
$target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $repo "desktop\src-tauri\target" }
$app = Join-Path $target "release\library-toolbox-desktop.exe"
$engine = Join-Path $repo "library.exe"
foreach ($f in @($app, $engine)) { if (-not (Test-Path $f)) { throw "Missing build output: $f" } }
Copy-Item -Force $app (Join-Path $payload "LibraryToolbox.exe")
Copy-Item -Force $engine (Join-Path $payload "engine\library.exe")
Copy-Item -Force (Join-Path $repo "LICENSE") (Join-Path $payload "LICENSE")
Write-Host "Payload staged at $payload"