<#
.SYNOPSIS
  Stamp one version into every place that reports it. CI runs this from the release tag.
.EXAMPLE
  ./scripts/stamp-version.ps1 -Version 0.2.0
#>
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Version)
$ErrorActionPreference = "Stop"
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version must look like 1.2.3 (got '$Version')" }
$repo = Split-Path -Parent $PSScriptRoot
$utf8 = [Text.UTF8Encoding]::new($false)

function Edit([string]$rel, [string]$pattern, [string]$replacement) {
  $path = Join-Path $repo $rel
  $text = [IO.File]::ReadAllText($path)
  $new = [regex]::Replace($text, $pattern, $replacement, [Text.RegularExpressions.RegexOptions]::Multiline)
  if ($new -eq $text) { Write-Host "unchanged: $rel" }
  [IO.File]::WriteAllText($path, $new, $utf8)
}

Edit "source\libtoolbox\version_.d" 'appVersion = "[^"]+"' ('appVersion = "' + $Version + '"')
Edit "desktop\package.json" '"version": "[^"]+"' ('"version": "' + $Version + '"')
Edit "desktop\src-tauri\tauri.conf.json" '"version": "[^"]+"' ('"version": "' + $Version + '"')
Edit "desktop\src-tauri\Cargo.toml" '^version = "[^"]+"' ('version = "' + $Version + '"')
Edit "packaging\installer.kdl" '^(\s+)version "[^"]+"' ('${1}version "' + $Version + '"')
Edit "packaging\contract.kdl" '^(\s+)version "[^"]+"' ('${1}version "' + $Version + '"')
Write-Host "Stamped $Version"