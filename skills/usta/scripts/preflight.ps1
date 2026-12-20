<#
.SYNOPSIS
  Check that Codex CLI, Antigravity CLI and git are ready, and report model registry age.
  Prints at most ~12 lines. Read-only: changes nothing except creating %USERPROFILE%\.usta if missing.
#>
$ErrorActionPreference = 'Continue'

function Line($ok, $name, $detail) {
  $mark = if ($ok) { 'OK  ' } else { 'FAIL' }
  Write-Output ("{0} {1,-8} {2}" -f $mark, $name, $detail)
}

# codex
$codex = Get-Command codex -ErrorAction SilentlyContinue
if ($codex) {
  $v = (& codex --version 2>$null | Select-Object -First 1)
  $login = (& codex login status 2>&1 | Select-Object -First 1)
  Line $true 'codex' "$v | $login"
} else { Line $false 'codex' 'not on PATH (npm install -g @openai/codex)' }

# agy
$agy = Get-Command agy -ErrorAction SilentlyContinue
if (-not $agy) {
  $fallback = Join-Path $env:LOCALAPPDATA 'agy\bin\agy.exe'
  if (Test-Path $fallback) { $agy = Get-Item $fallback; Line $false 'agy-path' "found at $fallback but not on PATH" }
}
if ($agy) {
  $exe = if ($agy.Source) { $agy.Source } else { $agy.FullName }
  $v = (& $exe --version 2>$null | Select-Object -First 1)
  $models = (& $exe models 2>&1)
  $okModels = ($LASTEXITCODE -eq 0)
  $count = @($models | Where-Object { $_ -match '\S' }).Count
  Line $okModels 'agy' ("$v | models visible: $count" + $(if (-not $okModels) { ' (run agy once to sign in)' } else { '' }))
} else { Line $false 'agy' 'not installed (irm https://antigravity.google/cli/install.ps1 | iex)' }

# git
$git = Get-Command git -ErrorAction SilentlyContinue
Line ([bool]$git) 'git' $(if ($git) { (& git --version) } else { 'not on PATH (needed for diff checks and worktrees)' })

# project path length (node_modules + worktrees under a long root break MAX_PATH tools)
$cwd = (Get-Location).Path
$okPath = $cwd.Length -le 80
Line $okPath 'path' ("$($cwd.Length) chars" + $(if (-not $okPath) { ' -> too long for worktrees/node_modules; use a short root like C:\dev\<proj>' } else { '' }))

# registry
$dir = Join-Path $env:USERPROFILE '.usta'
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
$reg = Join-Path $dir 'models.md'
if (Test-Path $reg) {
  $age = [math]::Floor(((Get-Date) - (Get-Item $reg).LastWriteTime).TotalDays)
  Line ($age -le 7) 'models' "registry age $age day(s)$(if ($age -gt 7) { ' -> run model-radar' } else { '' })"
} else {
  Line $false 'models' "no registry at $reg -> run model-radar (it seeds from its bundled copy)"
}
