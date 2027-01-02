# Installs Fenir's server on Windows under an identity of its own, and beside it the runner that works for its
# owner, under the account that it is first run from. So what the owner's bots run can't read the household's data. The server starts
# with the computer, and the runner when the owner signs in. Run it in an ordinary window of that account, in a
# release (scripts/release) or in the source after `pnpm install`, and from any account to update. remove.ps1 removes it, and then another can install it for itself. It asks for an administrator's approval:
#   powershell -ExecutionPolicy Bypass -File scripts\setup\server.ps1
# -Who, -Node and -Said are for the part that has the administrator's rights: the SID of who runs it, Node, and where it says how it went.
# -Owner is the SID of the account to install it for, also if that was another one before.
# With -Idle it ends with 3, and nothing changed, if something is at work. It ends with 4 if it went back to the version before.
param([string]$Owner, [string]$Who, [string]$Node, [string]$Said, [switch]$Idle)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$from = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$data = Join-Path $env:ProgramData 'Fenir'
$programs = Join-Path $env:ProgramFiles 'Fenir'
$at = 'http://127.0.0.1:8420'
. (Join-Path $PSScriptRoot 'owner.ps1')

function Get-Ours { Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { "$($_.ExecutablePath)".StartsWith("$programs\", 'OrdinalIgnoreCase') } }
# What the runner has started goes on meanwhile, and the new one finds it. So only these two are ended, and not their tasks.
function Stop-Fenir {
  Get-ScheduledTask -TaskPath '\Fenir\' -ErrorAction SilentlyContinue | Disable-ScheduledTask | Out-Null
  foreach ($p in Get-Ours) { if ($p.CommandLine -match '\\(server\\src\\main\.ts"? serve|runner\\src\\main\.ts"? run) ') { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } }
  for ($i = 0; ; $i++) {
    $other = New-Object Net.Sockets.TcpClient
    try { $other.Connect('127.0.0.1', 8420) } catch { break } finally { $other.Dispose() }
    if ($i -ge 10) { throw "Another program already answers at $at. End it, then run this again." }
    Start-Sleep 1
  }
}
# The version before an update: its folder, its tasks and the copy of everyone's data that it made. Also in a file until the new one runs, for when that is cut off.
$before = $null
$trying = Join-Path $programs 'trying.json'
# Whether it starts. It has a minute, and longer while the same program goes on, as when it changes large databases before it answers.
# One that doesn't start ends, or answers with an error, or saves nothing for five minutes.
function Test-Answers {
  $began = $since = $moved = Get-Date
  $was = $did = ''
  while ($true) {
    $wrong = $false
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "$at/v1/house" | Out-Null; return $true } catch { $wrong = $null -ne $_.Exception.Response; Start-Sleep 1 }
    $now = Get-Date
    $is = "$((Get-Ours | Where-Object { $_.CommandLine -match '\\server\\src\\main\.ts"? serve ' }).ProcessId)"
    if ($is -ne $was) { $was = $is; $since = $now }
    # Opened, since a folder can show an old size of a file that is in use.
    $does = (Get-ChildItem (Join-Path $data 'server.db*'), (Join-Path $data 'spaces\*\space.db*') -ErrorAction SilentlyContinue | ForEach-Object {
      try { $file = [IO.File]::Open($_.FullName, 'Open', 'Read', 'ReadWrite, Delete'); try { "$($_.Name) $($file.Length)" } finally { $file.Dispose() } } catch { }
      "$([IO.File]::GetLastWriteTimeUtc($_.FullName).Ticks)"
    }) -join ' '
    if ($does -ne $did) { $did = $does; $moved = $now }
    if (($now - $began).TotalSeconds -ge 60 -and ($wrong -or -not $is -or ($now - $since).TotalSeconds -lt 20)) { return $false }
    if (($now - $moved).TotalMinutes -ge 5) { return $false }
  }
}
function Restore-Before {
  Stop-Fenir
  & (Join-Path $before.app 'node.exe') $before.change back $data $before.copy | Out-Null
  if ($LASTEXITCODE) { throw "$why`nEveryone's data couldn't be put back. The copy is in $data\copies\$($before.copy), and the version before in $($before.app)." }
  foreach ($task in $before.tasks) { Register-ScheduledTask -TaskPath '\Fenir\' -TaskName $task.name -Force -Xml $task.xml | Out-Null }
  if (Test-Path (Join-Path $data 'household.json')) { & (Join-Path $before.app 'node.exe') (Join-Path $before.app 'packages\server\src\vm-make.ts') $data plan | Out-Null }
  Remove-Item -Force $trying -ErrorAction SilentlyContinue
}
# An update that was cut off, as by a power cut, before it was seen that the new version runs. If it doesn't, there is the one before again.
function Repair-CutOff {
  if (-not (Test-Path $trying)) { return }
  Get-ScheduledTask -TaskPath '\Fenir\' -ErrorAction SilentlyContinue | Enable-ScheduledTask | Start-ScheduledTask -ErrorAction SilentlyContinue
  $was = Get-Content -Raw $trying | ConvertFrom-Json
  $tried = Join-Path $data "copies\$($was.copy)"
  # `ran`: it started since, so nothing that came then is taken back. Without the copy there is no way back.
  if ((Test-Path (Join-Path $tried 'ran')) -or -not (Test-Path (Join-Path $tried 'copy.json')) -or (Test-Answers)) { Remove-Item -Force $trying; return }
  $why = "An update was cut off and its version doesn't start."
  $script:before = $was
  Restore-Before
  $script:before = $null
}
$busy = $false
$wentBack = $false

function Install-Fenir {
  if (-not $Owner) { $script:Owner = Get-Owner; if (-not $Owner) { $script:Owner = $Who } }
  $theirs = Get-Home $Owner
  if (-not $theirs) { throw 'This account has no folder of its own on this computer. Sign in with it once.' }
  # Windows makes this identity from the task's name. Only the server's task has it, and no other program of the system.
  $identity = [regex]::Match((& schtasks.exe /showsid /tn '\Fenir\Server' | Out-String), 'S-1-5-87-[\d-]+').Value
  if (-not $identity) { throw "Windows gave the server's task no identity of its own." }

  # Only administrators change the program, which both accounts run. An older one can still be in use by a command, so each has its own folder.
  $app = Join-Path $programs (Get-Date -Format 'yyyyMMdd-HHmmss')
  New-Item -ItemType Directory -Force $app | Out-Null
  & $Node (Join-Path $PSScriptRoot 'copy.mjs') $from $app packages node_modules package.json scripts pnpm-lock.yaml pnpm-workspace.yaml @(if (Test-Path (Join-Path $from 'release.json')) { 'release.json', 'LICENSE', 'LICENSE.node' })
  if ($LASTEXITCODE) { throw "The program couldn't be copied." }
  Copy-Item $Node (Join-Path $app 'node.exe')
  $run = Join-Path $app 'node.exe'

  if (Test-Path $data) {
    # Anyone can make a folder there.
    $whose = (Get-Acl $data).GetOwner([Security.Principal.SecurityIdentifier]).Value
    if ($whose -notin 'S-1-5-32-544', 'S-1-5-18') { throw "$data belongs to someone else. Move it away, then run this again." }
  } else { New-Item -ItemType Directory $data | Out-Null }
  $rights = New-Object Security.AccessControl.DirectorySecurity
  $rights.SetSecurityDescriptorSddlForm("O:BAG:BAD:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;$identity)")
  Set-Acl $data $rights

  $local = Join-Path $theirs '.fenir\local'
  # What runs as the owner could make one of these lead elsewhere, where only an administrator may write. Looked at before anything is stopped, and again before it is written.
  function Assert-NoLinks {
    foreach ($part in (Split-Path $local), $local, (Join-Path $local 'identity.json')) {
      if ((Get-Item -Force $part -ErrorAction SilentlyContinue).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "$part is a link to another place. Remove it, then run this again." }
    }
  }
  Assert-NoLinks

  Repair-CutOff
  $tasks = @(Get-ScheduledTask -TaskPath '\Fenir\' -ErrorAction SilentlyContinue | ForEach-Object { @{ name = $_.TaskName; xml = (Export-ScheduledTask -TaskPath '\Fenir\' -TaskName $_.TaskName) } })
  $old = "$((Get-ScheduledTask -TaskPath '\Fenir\' -TaskName Server -ErrorAction SilentlyContinue).Actions.WorkingDirectory)"
  # The installed version copies everyone's data, since it knows its shape. An update that doesn't start goes back to both.
  $change = if ($old) { Join-Path $old 'packages\server\src\newer\change.ts' }
  # Before anything is ended, and below once more.
  if ($Idle -and $change -and (Test-Path $change) -and (Test-Path (Join-Path $data 'server.db'))) {
    & (Join-Path $old 'node.exe') $change may $data
    if ($LASTEXITCODE) { Remove-Item -Recurse -Force $app; $script:busy = $true; throw "Something is at work or comes soon, or the hours for it are over, so Fenir wasn't updated." }
  }
  Stop-Fenir
  if ($change -and (Test-Path $change) -and (Test-Path (Join-Path $data 'server.db'))) {
    $copy = & (Join-Path $old 'node.exe') $change before $data @(if ($Idle) { 'idle' })
    if ($LASTEXITCODE -eq 3) { Remove-Item -Recurse -Force $app; $script:busy = $true; throw "Something has begun, so Fenir wasn't updated." }
    if ($LASTEXITCODE -or -not $copy) { throw "Everyone's data couldn't be copied, so Fenir wasn't updated." }
    $script:before = @{ app = $old; change = $change; copy = "$copy"; tasks = $tasks }
    [IO.File]::WriteAllText($trying, (ConvertTo-Json -Compress -Depth 4 $before))
  }

  # The old secret counts until there is a new one, so it is tried first whether that can be written.
  Assert-NoLinks
  New-Item -ItemType Directory -Force $local | Out-Null
  [IO.File]::Open((Join-Path $local 'identity.json'), 'OpenOrCreate', 'Write').Close()
  # The runner's secret, new each time. Only the owner, the system and administrators can read the owner's folder.
  $secret = & $run (Join-Path $app 'packages\server\src\main.ts') local-runner local --dir $data
  if ($LASTEXITCODE -or -not $secret) { throw "The server couldn't make a secret for the runner." }
  Assert-NoLinks
  [IO.File]::WriteAllText((Join-Path $local 'identity.json'), (ConvertTo-Json -Compress @{ address = $at; secret = "$secret"; server = $data }))

  # Everyone else's commands need Linux, so they are in a small machine of their own. The server makes it when the first of them needs it.
  $wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
  $linux = (Test-Path $wsl) -and $(try { & $wsl --version 2>&1 | Out-Null; $LASTEXITCODE -eq 0 } catch { $false }) -and (Get-CimInstance Win32_OptionalFeature -Filter "Name = 'VirtualMachinePlatform'").InstallState -eq 1 -and (Get-CimInstance Win32_ComputerSystem).HypervisorPresent
  # One that was made before is planned again, since the plan names this version's folder.
  if ($linux -or (Test-Path (Join-Path $data 'household.json'))) {
    & $run (Join-Path $app 'packages\server\src\vm-make.ts') $data plan
    if ($LASTEXITCODE) { throw "The household's machine couldn't be planned." }
  }

  # Which runner contains commands here (packages/runner/src/containment.ts). If it was Fenir's own for another owner, it is this one's turn.
  $first = Join-Path $env:ProgramData 'fenir-runner.json'
  if (Test-Path $first) {
    $was = Get-Content -Raw $first | ConvertFrom-Json
    if ($was.user -ne $Owner -and "$($was.runner)".EndsWith('\.fenir\local', 'OrdinalIgnoreCase')) { Remove-Item -Force $first }
  }

  $log = Join-Path $data 'server.log'
  $last = Join-Path $data 'server.before.log' # what the one before it said last
  $web = Join-Path $app 'packages\web\dist'
  $shows = if (Test-Path (Join-Path $web 'index.html')) { " --web `"$web`"" } else { '' }
  # A task isn't started again when its program ends, so both are asked for every minute, which does nothing while they run.
  # Of the usual priority, since a task has a lower one by itself.
  function Add-Task($name, $who, $when, $program, $arguments, $folder) {
    $x = { param($text) [Security.SecurityElement]::Escape($text) }
    Register-ScheduledTask -TaskPath '\Fenir\' -TaskName $name -Force -Xml @"
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers>
    $when
    <TimeTrigger><Repetition><Interval>PT1M</Interval></Repetition><StartBoundary>2026-01-01T00:00:00</StartBoundary></TimeTrigger>
  </Triggers>
  <Principals><Principal id="it">$who<RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd></IdleSettings>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="it"><Exec><Command>$(& $x $program)</Command><Arguments>$(& $x $arguments)</Arguments><WorkingDirectory>$(& $x $folder)</WorkingDirectory></Exec></Actions>
</Task>
"@ | Out-Null
    # The runner's can't start while its owner isn't signed in. It does when they are.
    Start-ScheduledTask -TaskPath '\Fenir\' -TaskName $name -ErrorAction $(if ($name -eq 'Server') { 'Stop' } else { 'SilentlyContinue' })
  }
  $system = Join-Path $env:SystemRoot 'System32'
  Add-Task 'Server' '<UserId>S-1-5-19</UserId><ProcessTokenSidType>Unrestricted</ProcessTokenSidType>' '<BootTrigger />' "$system\cmd.exe" `
    "/d /s /c `"move /y `"$log`" `"$last`" >nul 2>&1 & `"$run`" `"$app\packages\server\src\main.ts`" serve --dir `"$data`"$shows > `"$log`" 2>&1`"" $app
  # Without a window.
  Add-Task 'Runner' "<UserId>$Owner</UserId><LogonType>InteractiveToken</LogonType>" "<LogonTrigger><UserId>$Owner</UserId></LogonTrigger>" "$system\conhost.exe" `
    "--headless `"$run`" `"$app\packages\runner\src\main.ts`" run --dir `"$local`"" $theirs
  # Installs what the server asks for, if Fenir signed it. An update makes this anew too, and the one that runs goes on.
  Add-Task 'Update' '<UserId>S-1-5-18</UserId>' '<BootTrigger />' "$system\cmd.exe" `
    "/d /s /c `"if exist `"$data\update\wanted.json`" `"$run`" `"$app\packages\server\src\newer\apply.ts`" `"$data`" $Owner`"" $app

  # Nobody sees Windows' own question about a program without a window. On every kind of network, since many homes are marked as public ones,
  # and only from the same one. The server looks at who comes, too (packages/server/src/at-home.ts).
  try {
    Get-NetFirewallRule -Group 'Fenir' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    foreach ($rule in @('TCP', '8420', 'Fenir for browsers at home'), @('UDP', '8420-8429', "Fenir's app at home"), @('UDP', '5353', 'Finding Fenir at home')) {
      New-NetFirewallRule -DisplayName $rule[2] -Group 'Fenir' -Direction Inbound -Action Allow -Protocol $rule[0] -LocalPort $rule[1] -RemoteAddress LocalSubnet -Profile Any | Out-Null
    }
  } catch { "This computer's firewall couldn't be changed, so other devices may not reach Fenir: $($_.Exception.Message)" }

  if (-not (Test-Answers)) { throw "Fenir didn't start.`n$((Get-Content $log -Tail 20 -ErrorAction SilentlyContinue) -join "`n")" }
  Remove-Item -Force $trying -ErrorAction SilentlyContinue
  # Only now, so that it is never one of a version that doesn't run.
  $bin = Join-Path $programs 'bin'
  try {
    New-Item -ItemType Directory -Force $bin | Out-Null
    $compiler = 'Framework64', 'FrameworkArm64', 'Framework' | ForEach-Object { Join-Path $env:SystemRoot "Microsoft.NET\$_\v4.0.30319\csc.exe" } | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $compiler) { throw "Windows' own compiler isn't there." }
    $code = Join-Path $bin 'fenir.cs'
    [IO.File]::WriteAllText($code, [IO.File]::ReadAllText((Join-Path $app 'scripts\setup\fenir.cs')).Replace('@APP@', (Split-Path -Leaf $app)))
    Clear-Command (Join-Path $bin 'fenir.exe')
    $wrong = & $compiler /nologo /target:exe "/out:$(Join-Path $bin 'fenir.exe')" $code
    if ($LASTEXITCODE) { throw "$wrong" }
    Remove-Item $code
    Set-InPath $bin $true
  } catch { "Fenir runs, but the command fenir couldn't be made: $($_.Exception.Message)" }
  $used = Get-Ours | ForEach-Object { Split-Path $_.ExecutablePath }
  Get-ChildItem $programs -Directory | Where-Object { $_.Name -notin 'update', 'bin' -and $_.FullName -ne $app -and $_.FullName -notin $used -and $_.FullName -ne $before.app } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  "Fenir runs at $at"
  if (-not $linux) { 'Only you can run commands here so far. For the others in your household, run "wsl --install --no-distribution" as an administrator, restart, then run this again.' }
  Get-Content $log | Where-Object { $_ -match 'Set-up code: ' } | Select-Object -Last 1
}

# If something goes wrong, the version before starts again, with everyone's data as it left it. The runner's newest secret stays good.
function Install-OrGoBack {
  try { Install-Fenir } catch {
    $why = $_
    if ($before) { Restore-Before }
    Get-ScheduledTask -TaskPath '\Fenir\' -ErrorAction SilentlyContinue | Enable-ScheduledTask | Start-ScheduledTask -ErrorAction SilentlyContinue
    if ($before) { $script:wentBack = $true; throw "$why`nThe version before is back, with everyone's data as it was." }
    throw
  }
}

if ($Said) {
  try { $lines = Install-OrGoBack; $code = 0 } catch { $lines = $_.Exception.Message; $code = if ($busy) { 3 } elseif ($wentBack) { 4 } else { 1 } }
  [IO.File]::WriteAllLines($Said, [string[]]@($lines))
  exit $code
}

$me = [Security.Principal.WindowsIdentity]::GetCurrent()
$admin = ([Security.Principal.WindowsPrincipal]$me).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$release = Test-Path (Join-Path $from 'release.json')
if (-not $Node) { $Node = if ($release) { Join-Path $from 'node.exe' } else { & node -p process.execPath } }
if (-not (Test-Path (Join-Path $from 'node_modules'))) { throw 'Run "pnpm install" in the Fenir folder first.' }
& $Node -e "const [a, b, c] = process.versions.node.split('.').map(Number); process.exit(a > 26 || (a === 26 && (b > 15 || (b === 15 && c >= 1))) ? 0 : 1)"
if ($LASTEXITCODE) { throw 'Fenir needs Node 26.15.1 or later.' }
if ($release) { & $Node (Join-Path $PSScriptRoot 'links.ts') $from; if ($LASTEXITCODE) { throw "The release couldn't be prepared." } }
& $Node (Join-Path $from 'packages\runner\src\main.ts') check | Out-Null
if ($LASTEXITCODE) { & (Join-Path $PSScriptRoot 'windows.ps1') -Node $Node }

if (-not $Who) { $Who = $me.User.Value }
if ($admin) { $lines = Install-OrGoBack } else {
  $Said = [IO.Path]::GetTempFileName()
  try { $asked = Start-Process (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -Verb RunAs -Wait -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" $(if ($Owner) { "-Owner $Owner" } else { "-Who $Who" }) -Node `"$Node`" -Said `"$Said`""
    $lines = Get-Content $Said } finally { Remove-Item $Said }
  if ($asked.ExitCode) { throw "$lines" }
}
$code = [regex]::Match("$lines", 'Set-up code: (\S+)').Groups[1].Value
if (-not $code -or -not (Test-Path (Join-Path $from 'packages\web\dist\index.html'))) { $lines } else {
  $lines | Where-Object { $_ -notmatch 'Set-up code: ' }
  ''
  # Not as an argument, which other accounts may read.
  $env:FENIR_CODE = $code
  try { & $Node (Join-Path $from 'packages\server\src\opens.ts') } finally { Remove-Item Env:FENIR_CODE }
  # Without it there is still the code.
  if ($LASTEXITCODE) { $lines | Where-Object { $_ -match 'Set-up code: ' } }
}
# Then the runner refuses them by itself, too.
$open = if ($admin) { (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System').EnableLUA -eq 0 } else { try { [IO.Directory]::GetFiles($data) | Out-Null; $true } catch { $false } }
if ($open) { Write-Warning "All your programs have an administrator's rights here, so what your bots run could read everyone's data. Fenir runs it contained only, until User Account Control is turned on." }
