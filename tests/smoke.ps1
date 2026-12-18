<#
.SYNOPSIS
  End-to-end smoke test of the engine and CLI with a private state dir and port.
.DESCRIPTION
  Runs headless (no console windows). Needs a built library.exe in the repo root:
  dub build --build=release --compiler=ldc2
#>
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $repo $(if ($IsLinux -or $IsMacOS) { "library" } else { "library.exe" })
if (-not (Test-Path $exe)) { throw "Build first: dub build --build=release --compiler=ldc2 ($exe is missing)" }

$state = Join-Path ([IO.Path]::GetTempPath()) ("libtoolbox-smoke-" + [guid]::NewGuid().ToString("N"))
$env:LIBTOOLBOX_STATE_DIR = $state
$env:LIBTOOLBOX_HTTP_PORT = "17391"
$failed = 0
function Check([string]$name, [bool]$ok) {
  if ($ok) { Write-Host "ok   $name" } else { Write-Host "FAIL $name"; $script:failed++ }
}
function Run([string[]]$a) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { (& $exe @a 2>&1 | Out-String) } finally { $ErrorActionPreference = $prev }
}

try {
  $out = Run @("--version")
  Check "version" ($out -match "Library Toolbox \d+\.\d+\.\d+")

  $out = Run @("list")
  Check "list starts the engine and lists the seed" (($out -match "scrollama") -and ($out -match "pretext"))

  $out = Run @("list", "--collection", "scrollytelling", "-q", "react")
  Check "list filters by shelf and word" (($out -match "react-scrollama") -and ($out -notmatch "pretext"))

  $out = Run @("show", "scrollama")
  Check "show prints install commands" ($out -match "pnpm add scrollama")
  Check "show prints related libraries" ($out -match "react-scrollama")

  $out = Run @("save", "pretext")
  Check "save" ($out -match "Saved to My toolbox")
  $out = Run @("list", "--saved")
  Check "list --saved" (($out -match "pretext") -and ($out -notmatch "scrollama"))
  Check "saved.json written" (Test-Path (Join-Path $state "saved.json"))

  $out = Run @("show", "no-such-library")
  Check "unknown id is a clear error" ($out -match "no library with id")

  $out = Run @("engine", "status")
  Check "engine status" ($out -match "is running")

  # HTTP guard: a wrong Host header is refused, a POST without the client header is refused.
  $h = (Invoke-WebRequest -Uri "http://127.0.0.1:17391/v1/engine" -UseBasicParsing).StatusCode
  Check "GET /v1/engine" ($h -eq 200)
  $b = (Invoke-WebRequest -Uri "http://127.0.0.1:17391/v1/bootstrap" -UseBasicParsing).Content | ConvertFrom-Json
  Check "GET /v1/bootstrap returns ecosystems and libraries" (($b.ecosystems.Count -ge 1) -and ($b.libraries.Count -ge 2))
  $code = 0
  try { Invoke-WebRequest -Uri "http://127.0.0.1:17391/v1/sync" -Method Post -Body "{}" -ContentType "application/json" -UseBasicParsing | Out-Null } catch { $code = [int]$_.Exception.Response.StatusCode }
  Check "POST without client header is 403" ($code -eq 403)

  $out = Run @("engine", "stop")
  Start-Sleep -Milliseconds 1200
  $out = Run @("engine", "status")
  Check "engine stopped" ($out -match "not running")
}
finally {
  try { & $exe engine stop 2>&1 | Out-Null } catch { }
  Remove-Item -Recurse -Force $state -ErrorAction SilentlyContinue
}
if ($failed) { Write-Host "$failed check(s) failed"; exit 1 }
Write-Host "smoke passed"