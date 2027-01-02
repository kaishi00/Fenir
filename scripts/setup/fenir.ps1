# The command `fenir` on Windows, which fenir.exe (fenir.cs) starts. All that it says is in $words.
# What opens everyone's data asks for an administrator's approval, and then goes on in a window of its own.
$ErrorActionPreference = 'Stop'
$app = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$data = Join-Path $env:ProgramData 'Fenir'
$at = 'http://127.0.0.1:8420'
$node = Join-Path $app 'node.exe'
$server = Join-Path $app 'packages\server\src'
$words = @{
  help = @'
fenir status          whether Fenir runs, and its version
fenir code            where to open it to set it up, with the code for that
fenir password        lets someone who forgot theirs choose a new password
fenir allow-http      lets browsers in your home in without HTTPS again
fenir admin           for a bot that may administer Fenir: what it can do
fenir remove          removes Fenir and keeps everyone's chats and files
fenir remove --data   removes those too, for good
New versions are in Fenir's settings, under Updates.
'@
  runs = "Fenir {0} runs at $at"
  silent = "Fenir {0} is installed, but doesn't answer at $at"
  log = "What it said last is in $data\server.log, which an administrator can read."
  unset = 'Nobody has set it up yet. For the code: fenir code'
  set = 'Fenir is set up already, so it has no code. New people join with an invitation from its owner.'
  nocode = "The code wasn't found. Restart the computer, then try again."
  source = 'from its source'
  sure = "This deletes everyone's chats, memories and files on this computer for good. Type yes to go on"
  kept = 'Nothing was removed.'
  asked = "Windows didn't get an administrator's approval, so nothing was done."
  close = 'Press Enter to close this window'
}
# For a mistake or a refusal, so no lines of PowerShell's own.
function Stop-With($why) { [Console]::Error.WriteLine($why); exit 1 }
function Get-Version { $release = Join-Path $app 'release.json'; if (Test-Path $release) { (Get-Content -Raw $release | ConvertFrom-Json).version } else { $words.source } }
function Get-House { try { Invoke-RestMethod -TimeoutSec 5 "$at/v1/house" } catch { } }

# From fenir.exe, or from here as the part that was approved, which keeps its window until what it says was read. What was typed
# comes word by word as letters and digits only, so that none of it becomes something else on the way.
$how, $typed = $args
$typed = @($typed | Where-Object { $null -ne $_ })
if ($how -cnotin 'typed', 'approved' -or ($typed -notlike '+*')) { Stop-With $words.help }
$approved = $how -ceq 'approved'
$asked, $rest = @($typed | ForEach-Object { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($_.Substring(1))) })
$rest = @($rest | Where-Object { $null -ne $_ })
function Invoke-AsAdministrator([scriptblock]$do) {
  $me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  if ($me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $global:LASTEXITCODE = 0
    try { & $do } catch { [Console]::Error.WriteLine($_.Exception.Message); $global:LASTEXITCODE = 1 }
    $code = $LASTEXITCODE
    if ($approved) { Read-Host $words.close | Out-Null }
    exit $code
  }
  try { $part = Start-Process (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -Verb RunAs -Wait -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" approved $($typed -join ' ')" } catch { Stop-With $words.asked }
  exit $part.ExitCode
}

switch -CaseSensitive ("$asked") {
  'status' {
    $house = Get-House
    if (-not $house) { Stop-With "$($words.silent -f (Get-Version))`n$($words.log)" }
    $words.runs -f (Get-Version)
    if (-not $house.setUp) { $words.unset }
  }
  'code' {
    $house = Get-House
    if (-not $house) { Stop-With ($words.silent -f (Get-Version)) }
    if ($house.setUp) { $words.set; break }
    Invoke-AsAdministrator {
      # Of its last start, which is all that is in there.
      $all = [regex]::Matches((Get-Content -Raw (Join-Path $data 'server.log')), 'Set-up code: (\S+)')
      if (-not $all.Count) { throw $words.nocode }
      $env:FENIR_CODE = $all[$all.Count - 1].Groups[1].Value
      & $node (Join-Path $server 'opens.ts')
    }
  }
  # An empty name is no name that was left out.
  'password' { if ($rest.Count -and -not "$($rest -join ' ')".Trim()) { Stop-With $words.help }; Invoke-AsAdministrator { # This PowerShell passes a quote on only with a sign before it.
    $who = @($rest | ForEach-Object { $_ -replace '(\\*)"', '$1$1\"' })
    & $node (Join-Path $server 'main.ts') reset-password --dir $data -- @who } }
  'allow-http' { Invoke-AsAdministrator { & $node (Join-Path $server 'main.ts') allow-http --dir $data } }
  'admin' { & $node (Join-Path $server 'admin-cli.ts') @rest; exit $LASTEXITCODE }
  'remove' {
    $all = @{}
    if ($rest.Count) {
      if ("$rest" -cne '--data') { Stop-With $words.help }
      if ((Read-Host $words.sure) -cne 'yes') { Stop-With $words.kept }
      $all.Data = $true
    }
    # It asks for the approval itself, since part of it is done with the owner's own rights.
    try { & (Join-Path $PSScriptRoot 'remove.ps1') @all } catch { Stop-With $_.Exception.Message }
  }
  { $_ -in '', 'help', '--help', '-h', '/?' } { $words.help }
  default { Stop-With $words.help }
}
