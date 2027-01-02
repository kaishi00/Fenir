# For a computer that is thrown away, from an administrator's account that is signed in at its screen. Installs Fenir's server
# for that account and tries that it stays, and then, as an update, for an ordinary one, whose commands own-account.ts checks.
# In parts, one after the other: if the computer itself goes away, which leaves no log, GitHub still shows in which.
param([Parameter(Mandatory)][ValidateSet('install', 'household', 'failed-update', 'another-account', 'remove', 'release')][string]$Part)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
function Install($owner) { powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\setup\server.ps1 -Owner $owner; if ($LASTEXITCODE) { throw 'The installation failed.' } }
function Get-Ours { Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { "$($_.ExecutablePath)" -like "$env:ProgramFiles\Fenir\*" } }
function Get-Runner { Get-Ours | Where-Object { $_.CommandLine -match '\\runner\\src\\main\.ts"? run ' } }
function Wait-Both {
  for ($i = 0; ; $i++) {
    $there = try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 http://127.0.0.1:8420/v1/house).StatusCode -eq 200 } catch { $false }
    if ($there -and (Get-Runner)) { return }
    if ($i -ge 100) { throw "The server or the runner isn't there." }
    Start-Sleep 1
  }
}

function Check { node scripts/stage4/own-account.ts @args; if ($LASTEXITCODE) { throw 'The check failed.' } }

$name = 'fenir-owner'
$told = Join-Path $env:TEMP 'fenir-told.txt'
if ($Part -in 'remove', 'release') {
  $sid = (Get-LocalUser $name).SID.Value
  $local = Join-Path (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid").ProfileImagePath '.fenir\local'
}
function Remove-It { powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\setup\remove.ps1 -Local $local @args; if ($LASTEXITCODE) { throw 'It could not be removed.' } }

if ($Part -eq 'install') {
  # GitHub's Windows computers with a new AMD processor freeze for good when a Linux machine with several processors starts in them
  # (github.com/actions/runner-images/issues/14938). None did with one, so here the household's gets one.
  $make = 'packages\server\src\vm-make.ts'
  $whole = [IO.File]::ReadAllText((Resolve-Path $make))
  $one = $whole.Replace('"guiApplications=false"', '"guiApplications=false", "processors=1"')
  if ($one -eq $whole) { throw "$make writes its settings in another way now." }
  try {
    [IO.File]::WriteAllText((Resolve-Path $make), $one)
    Install ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
  } finally { [IO.File]::WriteAllText((Resolve-Path $make), $whole) }
  Wait-Both
  Get-Ours | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Wait-Both
  'Both started by themselves, and again after they were ended.'
}

if ($Part -eq 'household') {
  # A new code each time the server starts. The household's machine is made here too.
  $env:HOUSEHOLD = '1'
  Check ([regex]::Match((Get-Content -Raw "$env:ProgramData\Fenir\server.log"), 'Set-up code: (\S+)').Groups[1].Value)
  $env:HOUSEHOLD = ''
}

if ($Part -eq 'failed-update') {
  # An update that fails halfway says so, and the version before it goes on.
  $main = 'packages\server\src\main.ts'
  $whole = [IO.File]::ReadAllText((Resolve-Path $main))
  try {
    [IO.File]::WriteAllText((Resolve-Path $main), 'process.exit(1)')
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\setup\server.ps1 -Owner ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value) -Node (node -p process.execPath) -Said $told
    if ($LASTEXITCODE -ne 4 -or "$(Get-Content $told)" -notmatch "couldn't make a secret") { throw "A failed update didn't say so: $(Get-Content $told)" }
  } finally { [IO.File]::WriteAllText((Resolve-Path $main), $whole) }
  Wait-Both
  'An update that failed left the version before it running.'
  # One whose server ends at once takes longer to fail, and has its own tasks by then.
  $was = (Get-ScheduledTask -TaskPath '\Fenir\' -TaskName Server).Actions[0].WorkingDirectory
  try {
    [IO.File]::WriteAllText((Resolve-Path $main), "$whole`nif (process.argv.includes('serve')) throw new Error('broken on purpose')")
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\setup\server.ps1 -Owner ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value) -Node (node -p process.execPath) -Said $told
    if ($LASTEXITCODE -ne 4 -or "$(Get-Content $told)" -notmatch 'The version before is back') { throw "It didn't go back: $(Get-Content $told)" }
  } finally { [IO.File]::WriteAllText((Resolve-Path $main), $whole) }
  Wait-Both
  if ((Get-ScheduledTask -TaskPath '\Fenir\' -TaskName Server).Actions[0].WorkingDirectory -ne $was) { throw "The version before isn't the one that runs." }
  if (-not (Invoke-RestMethod http://127.0.0.1:8420/v1/house).setUp) { throw 'What people had is gone.' }
  'An update that did not start went back.'
}

if ($Part -eq 'another-account') {
  $secure = ConvertTo-SecureString ([guid]::NewGuid().ToString() + 'aA1!') -AsPlainText -Force
  $credential = New-Object Management.Automation.PSCredential $name, $secure
  $sid = (New-LocalUser $name -Password $secure).SID.Value
  Add-LocalGroupMember -SID S-1-5-32-545 -Member $name
  # Its first program makes its folder.
  Start-Process cmd.exe '/c exit' -Credential $credential -LoadUserProfile -WorkingDirectory $env:SystemRoot -Wait
  # As the part that a person approves.
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\setup\server.ps1 -Owner $sid -Node (node -p process.execPath) -Said $told
  if ($LASTEXITCODE) { throw "$(Get-Content $told)" }
  if ("$(Get-Content $told)" -notmatch 'Fenir runs at') { throw 'It said nothing.' }
  if (Get-Runner) { throw 'The update left the old runner there.' }
  if (@(Get-ChildItem "$env:ProgramFiles\Fenir" | Where-Object Name -ne bin).Count -ne 2) { throw 'Only the version before should still be there.' }
  # Its task waits until it signs in, which nobody can do here. So what that would start is started for it.
  $does = (Get-ScheduledTask -TaskPath '\Fenir\' -TaskName Runner).Actions[0]
  Start-Process $does.Execute $does.Arguments -Credential $credential -LoadUserProfile -UseNewEnvironment -WorkingDirectory $does.WorkingDirectory
  Wait-Both
  $env:LEAVE = '1'
  Check again $name
}

# Removed, installed again with what people had, and removed for good.
if ($Part -eq 'remove') {
  Remove-It
  if ((Get-Ours) -or (Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object { $_.CommandLine -match 'Start-Sleep 987' })) { throw 'Something still runs.' }
  Remove-It # again, as after one that was cut off
}

if ($Part -eq 'release') {
  node scripts/stage4/try-update.ts key release\fenir-0.0.1-windows-x64
  # From a release this time, with no Node, pnpm or Git of this computer in reach.
  $path = $env:PATH
  $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File release\fenir-0.0.1-windows-x64\scripts\setup\server.ps1 -Owner $sid
  if ($LASTEXITCODE) { throw 'It could not be installed again.' }
  # Another person's update leaves the commands with the account it was installed for.
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File release\fenir-0.0.1-windows-x64\scripts\setup\server.ps1
  if ($LASTEXITCODE) { throw 'Another account could not update it.' }
  if ((Get-ScheduledTask -TaskPath '\Fenir\' -TaskName Runner).Actions[0].Arguments -notlike "*$local*") { throw "The update gave the owner's commands to another account." }
  $env:PATH = $path
  if (-not (Test-Path "$env:ProgramFiles\Fenir\*\release.json")) { throw "That wasn't the release." }
  if ((Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8420/).Content -notmatch '<title>') { throw "The web app isn't there." }
  if (-not (Invoke-RestMethod http://127.0.0.1:8420/v1/house).setUp) { throw 'What people had is gone.' }
  # The command `fenir`, as a new window finds it.
  $bin = Join-Path $env:ProgramFiles 'Fenir\bin'
  if ([Environment]::GetEnvironmentVariable('Path', 'Machine').Split(';') -notcontains $bin) { throw "New windows don't find the command fenir." }
  $env:PATH = "$env:PATH;$bin"
  function Ask { $ErrorActionPreference = 'Continue'; $said = "$(& cmd.exe /d /c fenir @args 2>&1)"; $script:ended = $LASTEXITCODE; $said }
  if ((Ask status) -notmatch 'Fenir 0\.0\.1 runs at' -or $ended) { throw 'fenir status says something else.' }
  if ((Ask code) -notmatch 'set up already' -or $ended) { throw 'fenir code says something else.' }
  if ((Ask password Nobody Here) -notmatch 'Nobody here is called Nobody Here' -or -not $ended) { throw 'fenir password found someone who is not there.' }
  $who = @(node -e "const { DatabaseSync } = require('node:sqlite'); console.log(new DatabaseSync(process.argv[1], { readOnly: true }).prepare('SELECT id FROM people LIMIT 1').get().id)" "$env:ProgramData\Fenir\server.db")[-1]
  $new = Ask password $who
  if ($new -notmatch 'can choose a new password.*/join#\S+' -or $ended) { throw "fenir password gave no link: $new" }
  # As the part that a person approves, which waits for Enter at its end.
  $typed = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$who`n"))
  $new = & { $ErrorActionPreference = 'Continue'; "$('' | & cmd.exe /d /c fenir password --approved $typed 2>&1)" }
  if ($new -notmatch 'can choose a new password.*/join#\S+' -or $LASTEXITCODE) { throw "The approved part of fenir password gave no link: $new" }
  if (-not (Ask nonsense) -or -not $ended) { throw 'fenir took what it does not know.' }
  node scripts/stage4/try-update.ts go release\fenir-0.0.1-windows-x64 $env:TEMP
  if ($LASTEXITCODE) { throw 'Updating by itself failed.' }
  for ($i = 0; "$(powercfg /requests)" -notmatch 'SYSTEM:\s*\[PROCESS\][^\[]*powershell\.exe'; $i++) {
    if ($i -ge 30) { powercfg /requests; Get-Content "$env:ProgramData\Fenir\server.log" -Tail 20; throw 'The computer may go to sleep.' }
    Start-Sleep 1
  }
  'While Fenir runs, the computer stays awake.'
  if ((Ask status) -notmatch 'Fenir 0\.0\.7 runs at' -or $ended) { throw 'The command fenir is still the one of the version before.' }
  Remove-It -Data
  if ([Environment]::GetEnvironmentVariable('Path', 'Machine').Split(';') -contains $bin) { throw 'The PATH still has the command fenir.' }
  if (Get-ScheduledTask -TaskPath '\Fenir\' -ErrorAction SilentlyContinue) { throw 'A task is still there.' }
  foreach ($left in "$env:ProgramFiles\Fenir", "$env:ProgramData\Fenir", "$env:ProgramData\fenir-runner.json", $local) { if (Test-Path $left) { throw "$left is still there." } }
  'Removed, installed again with what people had, and removed for good.'
}
exit 0 # or GitHub goes by the last program's code, which is 4 after an update that had to fail
