<#
.SYNOPSIS
  Write latest.json (the desktop update feed) for a built installer.
.EXAMPLE
  ./scripts/make-feed.ps1 -Version 0.1.0 -Installer dist/LibraryToolbox-windows-x64-setup.exe
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Version,
  [Parameter(Mandatory)][string]$Installer,
  [string]$Out = "dist/latest.json"
)
$ErrorActionPreference = "Stop"
$sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $Installer).Hash.ToLowerInvariant()
$name = Split-Path -Leaf $Installer
$feed = [ordered]@{
  version   = $Version
  channel   = "stable"
  notes     = "https://github.com/dev-centr/library-toolbox/releases/tag/v$Version"
  mandatory = $false
  artifacts = @(
    [ordered]@{
      os     = "windows"
      arch   = "x64"
      kind   = "ibex-nsis"
      url    = "https://github.com/dev-centr/library-toolbox/releases/download/v$Version/$name"
      sha256 = $sha
    }
  )
}
$json = ($feed | ConvertTo-Json -Depth 5) -replace "`r`n", "`n"
[IO.File]::WriteAllText((Join-Path (Get-Location) $Out), $json + "`n", [Text.UTF8Encoding]::new($false))
Write-Host "Wrote $Out ($sha)"