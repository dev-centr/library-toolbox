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
  schema          = "devcentr.update-feed/v1"
  app             = "library-toolbox"
  version         = $Version
  channel         = "stable"
  publishedAt     = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  releaseNotesUrl = "https://github.com/dev-centr/library-toolbox/releases/tag/v$Version"
  notes           = "https://github.com/dev-centr/library-toolbox/releases/tag/v$Version"
  artifacts       = @(
    [ordered]@{
      os     = "windows"
      arch   = "x64"
      kind   = "nsis"
      name   = $name
      url    = "https://github.com/dev-centr/library-toolbox/releases/download/v$Version/$name"
      sha256 = $sha
    }
  )
}
$json = ($feed | ConvertTo-Json -Depth 5) -replace "`r`n", "`n"
$utf8NoBom = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText((Join-Path (Get-Location) $Out), $json + "`n", $utf8NoBom)
$sumsOut = Join-Path (Split-Path -Parent $Out) "SHA256SUMS.txt"
[IO.File]::WriteAllText((Join-Path (Get-Location) $sumsOut), "$sha  $name`n", $utf8NoBom)
Write-Host "Wrote $Out ($sha)"