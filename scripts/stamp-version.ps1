<#
.SYNOPSIS
  Copy the version in the root VERSION file into every manifest that has to carry it.
.DESCRIPTION
  VERSION is the one version source. The D engine reads it at build time (import("VERSION")).
  package.json, tauri.conf.json, Cargo.toml, installer.kdl, and contract.kdl need a literal copy,
  which this script writes. To bump: run it with -Version (writes VERSION, then stamps), and add a
  changelog entry. Release CI runs it with no arguments and fails if anything changed.
.EXAMPLE
  ./scripts/stamp-version.ps1 -Version 0.2.0
.EXAMPLE
  ./scripts/stamp-version.ps1
#>
[CmdletBinding()]
param([string]$Version)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$utf8 = [Text.UTF8Encoding]::new($false)
$versionFile = Join-Path $repo "VERSION"
if ($Version) {
  if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version must look like 1.2.3 (got '$Version')" }
  [IO.File]::WriteAllText($versionFile, "$Version`n", $utf8)
}
$Version = [IO.File]::ReadAllText($versionFile).Trim()
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "VERSION must look like 1.2.3 (got '$Version')" }

function Edit([string]$rel, [string]$pattern, [string]$replacement) {
  $path = Join-Path $repo $rel
  $text = [IO.File]::ReadAllText($path)
  $new = [regex]::Replace($text, $pattern, $replacement, [Text.RegularExpressions.RegexOptions]::Multiline)
  if ($new -eq $text) { Write-Host "unchanged: $rel" }
  [IO.File]::WriteAllText($path, $new, $utf8)
}

Edit "desktop\package.json" '"version": "[^"]+"' ('"version": "' + $Version + '"')
Edit "desktop\src-tauri\tauri.conf.json" '"version": "[^"]+"' ('"version": "' + $Version + '"')
Edit "desktop\src-tauri\Cargo.toml" '^version = "[^"]+"' ('version = "' + $Version + '"')
Edit "packaging\installer.kdl" '^(\s+)version "[^"]+"' ('${1}version "' + $Version + '"')
Edit "packaging\contract.kdl" '^(\s+)version "[^"]+"' ('${1}version "' + $Version + '"')
Write-Host "Stamped $Version"