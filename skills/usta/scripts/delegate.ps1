<#
.SYNOPSIS
  Run one delegated task with Codex CLI or Antigravity CLI (agy) and collect a compact result.
.DESCRIPTION
  Expects <RunDir>\task.md (the brief). Writes report.md, stdout.log, stderr.log,
  git-before.txt, git-after.txt, diff-stat.txt and meta.json into RunDir, then prints a short summary.
  Works on Windows PowerShell 5.1 and PowerShell 7.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File delegate.ps1 -Agent codex -RunDir .usta\runs\001-api -Access write -Effort high
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('codex', 'agy')][string]$Agent,
  [Parameter(Mandatory = $true)][string]$RunDir,
  [ValidateSet('read', 'write')][string]$Access = 'read',
  [string]$Model = '',
  [ValidateSet('', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra')][string]$Effort = '',
  [int]$TimeoutMin = 30,
  [string]$WorkDir = (Get-Location).Path,
  # agy only: regex (RE2) for shell commands the agent may run headless. Headless agy cannot ask,
  # so any command not matched is silently denied. Plain prefix rules do not match; regex rules do.
  [string]$AllowCommands = '^(node|npm|npm\.cmd|npx|npx\.cmd|pnpm|pnpm\.cmd|python|py|pytest|uv|cargo|go|dotnet|flutter|dart|gradle|gradlew|\.\\gradlew\.bat|git (status|diff|log|show))( .*)?$'
)

# 'Continue' so warnings that native tools (npm, git) print to stderr never abort the run.
$ErrorActionPreference = 'Continue'

function Quote([string]$s) {
  # Quote one argument for the Windows command line (CommandLineToArgvW rules).
  if ($s -eq '') { return '""' }
  if ($s -notmatch '[\s"]') { return $s }
  $escaped = $s -replace '(\\*)"', '$1$1\"'
  $escaped = $escaped -replace '(\\+)$', '$1$1'
  return '"' + $escaped + '"'
}

function Write-Utf8([string]$path, [string]$text) {
  [System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
}

$WorkDir = (Resolve-Path $WorkDir).Path
if (-not [System.IO.Path]::IsPathRooted($RunDir)) { $RunDir = Join-Path $WorkDir $RunDir }
if (-not (Test-Path $RunDir)) { throw "RunDir not found: $RunDir" }
$RunDir = (Resolve-Path $RunDir).Path
$taskFile = Join-Path $RunDir 'task.md'
if (-not (Test-Path $taskFile)) { throw "Brief not found: $taskFile" }

$report = Join-Path $RunDir 'report.md'
$outLog = Join-Path $RunDir 'stdout.log'
$errLog = Join-Path $RunDir 'stderr.log'
$prompt = "Read the task brief at '$taskFile' and complete it exactly as specified. Stay inside the allowed scope. Your final message must be the report in the format the brief defines."

# Git refuses a repository owned by another Windows account ("dubious ownership"; the Codex
# sandbox account can own .git). Trust only this repository, only for this process tree.
$top = $WorkDir
while ($top -and -not (Test-Path (Join-Path $top '.git'))) { $top = Split-Path $top -Parent }
if ($top -and -not $env:GIT_CONFIG_COUNT) {
  $env:GIT_CONFIG_COUNT = '1'
  $env:GIT_CONFIG_KEY_0 = 'safe.directory'
  $env:GIT_CONFIG_VALUE_0 = $top -replace '\\', '/'
}

# --- git snapshot before ---
$isGit = $false
try {
  Push-Location $WorkDir
  $null = git rev-parse --is-inside-work-tree 2>$null
  if ($LASTEXITCODE -eq 0) { $isGit = $true }
  if ($isGit) { Write-Utf8 (Join-Path $RunDir 'git-before.txt') ((git status --porcelain) -join "`n") }
} catch { $isGit = $false } finally { Pop-Location }

# --- build command ---
$argList = New-Object System.Collections.Generic.List[string]
if ($Agent -eq 'codex') {
  $exe = $null
  try {
    $npmRoot = (npm root -g 2>$null)
    $codexJs = Join-Path $npmRoot '@openai\codex\bin\codex.js'
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if ($node -and (Test-Path $codexJs)) { $exe = $node; $argList.Add($codexJs) }
  } catch { }
  if (-not $exe) {
    $cmd = Get-Command codex.exe, codex.cmd, codex -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $cmd) { throw 'codex not found on PATH' }
    if ($cmd.Source -like '*.cmd') { $exe = $env:ComSpec; $argList.Add('/d'); $argList.Add('/c'); $argList.Add($cmd.Source) }
    else { $exe = $cmd.Source }
  }
  $sandbox = if ($Access -eq 'write') { 'workspace-write' } else { 'read-only' }
  foreach ($a in @('exec', '--skip-git-repo-check', '--sandbox', $sandbox)) { $argList.Add($a) }
  if ($Model) { $argList.Add('-m'); $argList.Add($Model) }
  if ($Effort) { $argList.Add('-c'); $argList.Add("model_reasoning_effort=$Effort") }
  $argList.Add('-o'); $argList.Add($report)
  $argList.Add($prompt)
} else {
  $cmd = Get-Command agy.exe, agy -ErrorAction SilentlyContinue | Select-Object -First 1
  $exe = if ($cmd) { $cmd.Source } else { Join-Path $env:LOCALAPPDATA 'agy\bin\agy.exe' }
  if (-not (Test-Path $exe)) { throw 'agy not found (PATH or %LOCALAPPDATA%\agy\bin)' }
  $mode = if ($Access -eq 'write') { 'accept-edits' } else { 'plan' }
  if ($mode -eq 'plan') { $prompt += ' Shell commands are refused in this mode: use only your file viewing and search tools, and answer in this one turn.' }
  else { $prompt += ' Your shell is PowerShell: call npm.cmd / npx.cmd / pnpm.cmd (script shims are blocked). Only commands matching this regex are allowed, others are denied without asking: ' + $AllowCommands }
  # Headless agy cannot prompt, so grant what the brief needs up front, for this run only (--settings is never saved).
  # read_file takes a directory prefix; the brief usually lives outside the worktree.
  $grants = @("read_file($WorkDir)", "read_file($RunDir)")
  if ($mode -ne 'plan' -and $AllowCommands) { $grants += "command(regex:$AllowCommands)" }
  $settingsFile = Join-Path $RunDir 'agy-settings.json'
  Write-Utf8 $settingsFile (@{ permissions = @{ allow = $grants } } | ConvertTo-Json -Depth 4)
  foreach ($a in @('-p', $prompt, '--mode', $mode, '--output-format', 'json', '--settings', $settingsFile)) { $argList.Add($a) }
  if ($Model) { $argList.Add('--model'); $argList.Add($Model) }
  if ($Effort) { $argList.Add('--effort'); $argList.Add($Effort) }
}
$argString = ($argList | ForEach-Object { Quote $_ }) -join ' '

# --- run with timeout ---
$start = Get-Date
$p = Start-Process -FilePath $exe -ArgumentList $argString -WorkingDirectory $WorkDir `
  -RedirectStandardOutput $outLog -RedirectStandardError $errLog -NoNewWindow -PassThru
$null = $p.Handle  # makes ExitCode available on PS 5.1
$timedOut = -not $p.WaitForExit($TimeoutMin * 60 * 1000)
if ($timedOut) { & taskkill /T /F /PID $p.Id 2>$null | Out-Null }
$exitCode = if ($timedOut) { -1 } else { $p.ExitCode }
$minutes = [math]::Round(((Get-Date) - $start).TotalMinutes, 1)

# --- normalise report ---
if ($Agent -eq 'agy') {
  $raw = if (Test-Path $outLog) { Get-Content $outLog -Raw -Encoding UTF8 } else { '' }
  $text = $raw
  try {
    $j = $raw | ConvertFrom-Json
    if ($j.response) { $text = [string]$j.response }
    elseif (-not $j.error) {
      # agy can exit 0 with an empty answer, e.g. when plan mode refuses a shell command.
      $denied = @($j.denied_actions | ForEach-Object { $_.display_name }) -join ', '
      $text = "STATUS: BLOCKED`nAGY returned an empty answer. Denied actions: $(if ($denied) { $denied } else { 'none' })."
    }
    elseif ($j.error) { $text = "STATUS: BLOCKED`nAGY ERROR: $($j.error)" }
  } catch { }
  Write-Utf8 $report $text
}
if (-not (Test-Path $report) -or ((Get-Item $report).Length -eq 0)) {
  Write-Utf8 $report "STATUS: BLOCKED`nNo final report produced. See stdout.log / stderr.log."
}

# --- git snapshot after ---
$changed = @()
if ($isGit) {
  Push-Location $WorkDir
  try {
    $after = git status --porcelain
    Write-Utf8 (Join-Path $RunDir 'git-after.txt') ($after -join "`n")
    $before = @(); $bf = Join-Path $RunDir 'git-before.txt'
    if (Test-Path $bf) { $before = Get-Content $bf -Encoding UTF8 }
    $changed = @($after | Where-Object { $before -notcontains $_ })
    $stat = (git diff --stat) -join "`n"
    Write-Utf8 (Join-Path $RunDir 'diff-stat.txt') ($stat + "`n--- new/changed vs. before run ---`n" + ($changed -join "`n"))
  } finally { Pop-Location }
}

$meta = [ordered]@{ agent = $Agent; model = $Model; effort = $Effort; access = $Access; exit = $exitCode; timedOut = $timedOut; minutes = $minutes; changed = $changed.Count; when = $start.ToString('s') }
Write-Utf8 (Join-Path $RunDir 'meta.json') ($meta | ConvertTo-Json)

# --- compact summary for the orchestrator ---
$statusLine = (Select-String -Path $report -Pattern '^\s*STATUS:' -Encoding UTF8 | Select-Object -First 1).Line
if (-not $statusLine) { $statusLine = 'STATUS: (not stated)' }
Write-Output "[$Agent] exit=$exitCode timedOut=$timedOut minutes=$minutes access=$Access model=$(if($Model){$Model}else{'default'}) effort=$(if($Effort){$Effort}else{'default'})"
Write-Output $statusLine.Trim()
if (-not $isGit) { Write-Output 'WARNING: git snapshot failed, scope was NOT checked. Review changed files by hand.' }
Write-Output "changed entries: $($changed.Count)"
$changed | Select-Object -First 10 | ForEach-Object { Write-Output "  $_" }
if ($changed.Count -gt 10) { Write-Output "  ... see diff-stat.txt" }
if ($exitCode -ne 0) {
  Write-Output '--- stderr (last 5 lines) ---'
  if (Test-Path $errLog) { Get-Content $errLog -Tail 5 -Encoding UTF8 }
}
Write-Output "run dir: $RunDir"
if ($exitCode -eq 0 -and $statusLine -match 'BLOCKED') { exit 2 }  # never report an empty or blocked run as success
exit $(if ($exitCode -lt 0) { 124 } else { $exitCode })
