# Removes what server.ps1 installed. Run it in an ordinary window of the owner's account, or another. It asks for an administrator's approval:
#   powershell -ExecutionPolicy Bypass -File scripts\setup\remove.ps1         keeps everyone's chats and files, for installing it again
#   powershell -ExecutionPolicy Bypass -File scripts\setup\remove.ps1 -Data   removes those too, for good
# The account that contained commands run as (windows.ps1) stays, since other programs can use it.
# -Local and -Said are for the part that has the administrator's rights: the owner's runner's folder, and the file in which the two parts tell each other how far they are.
param([switch]$Data, [string]$Local, [string]$Said)
$ErrorActionPreference = 'Stop'
if (-not $Local) { $Local = Join-Path $env:USERPROFILE '.fenir\local' }
$programs = Join-Path $env:ProgramFiles 'Fenir'
$kept = Join-Path $env:ProgramData 'Fenir'
. (Join-Path $PSScriptRoot 'owner.ps1')

function Remove-Fenir {
  $owner = Get-Owner
  $theirs = if ($owner) { Join-Path (Get-Home $owner) '.fenir\local' } else { $Local }
  $ours = Get-ScheduledTask -TaskPath '\Fenir\' -ErrorAction SilentlyContinue
  $ours | Disable-ScheduledTask | Out-Null
  $ours | Stop-ScheduledTask
  # Nothing starts anymore. The other part ends what runs with the owner's own rights.
  [IO.File]::WriteAllText($Said, 'stopped')
  for ($i = 0; "$(Get-Content $Said -ErrorAction SilentlyContinue)" -ne 'left' -and $i -lt 300; $i++) { Start-Sleep 1 }
  # Only programs that were started from Fenir's own folder.
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { "$($_.ExecutablePath)".StartsWith("$programs\", 'OrdinalIgnoreCase') } | ForEach-Object { Start-Process -Wait -WindowStyle Hidden "$env:SystemRoot\System32\taskkill.exe" "/PID $($_.ProcessId) /T /F" } # with all that it started
  $server = $ours | Where-Object TaskName -eq 'Server'
  if ($server -and (Test-Path (Join-Path $kept 'household.json'))) {
    # The household's Linux machine belongs to the server's identity, so only the server's own task can end or remove it.
    $wsl = Join-Path $env:SystemRoot 'System32\wsl.exe'
    $end = "$wsl --shutdown"
    if ($Data) { $end += " & $wsl --unregister fenir-household & del /q `"%USERPROFILE%\.wslconfig`"" }
    Set-ScheduledTask -TaskPath '\Fenir\' -TaskName Server -Action (New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\cmd.exe') -Argument "/d /c $end") | Out-Null
    try {
      $server | Enable-ScheduledTask | Out-Null
      $began = Get-Date
      $server | Start-ScheduledTask
      $disk = Join-Path $kept 'household\ext4.vhdx'
      for ($i = 0; ; $i++) {
        Start-Sleep 1
        $now = Get-ScheduledTask -TaskPath '\Fenir\' -TaskName Server
        if ($now.State -ne 'Running' -and ($now | Get-ScheduledTaskInfo).LastRunTime -ge $began.AddSeconds(-1) -and -not ($Data -and (Test-Path $disk))) { break }
        if ($i -ge 60) { throw "The household's Linux machine didn't end. Fenir is stopped, and you can run this again." }
      }
    } finally { $server | Disable-ScheduledTask | Out-Null } # its triggers would do that again
  }
  $ours | Unregister-ScheduledTask -Confirm:$false
  Get-NetFirewallRule -Group 'Fenir' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Set-InPath (Join-Path $programs 'bin') $false
  Clear-Command (Join-Path $programs 'bin\fenir.exe')
  $tasks = New-Object -ComObject Schedule.Service
  $tasks.Connect()
  try { $tasks.GetFolder('\').DeleteFolder('Fenir', 0) } catch { } # none was there
  $first = Join-Path $env:ProgramData 'fenir-runner.json'
  if ((Test-Path $first) -and "$((Get-Content -Raw $first | ConvertFrom-Json).runner)" -ieq $theirs) { Remove-Item -Force $first }
  foreach ($folder in @($programs) + $(if ($Data) { $kept })) { if (Test-Path $folder) { Remove-Item -Recurse -Force $folder } }
  if ($Data) { "Fenir is removed, with everyone's chats and files."; if ($theirs -ine $Local) { "What the commands of the owner's bots left is still in $theirs, which that account can delete." } }
  else { "Fenir is removed. Everyone's chats and files are still in $kept, and the files of the commands of the owner's bots in $theirs." }
}

# With the owner's own rights: ends the commands that still run, and takes back what contained ones were given in the owner's folders.
function Stop-Commands {
  $ours = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { "$($_.ExecutablePath)".StartsWith("$programs\", 'OrdinalIgnoreCase') -and $_.CommandLine -match '\\runner\\src\\main\.ts"? run ' }
  $ours | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  foreach ($app in Get-ChildItem $programs -Directory -ErrorAction SilentlyContinue) {
    $node = Join-Path $app.FullName 'node.exe'
    if (Test-Path $node) { & $node (Join-Path $app.FullName 'packages\runner\src\main.ts') leave --dir $Local; if ($LASTEXITCODE) { Write-Warning 'A command of your bots may still run.' } }
  }
}

if ($Said) {
  try { $lines = Remove-Fenir; $code = 0 } catch { $lines = $_.Exception.Message; $code = 1 }
  [IO.File]::WriteAllLines($Said, [string[]]@($lines))
  exit $code
}
$Said = [IO.Path]::GetTempFileName()
$more = if ($Data) { ' -Data' } else { '' }
try {
  $asked = Start-Process (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -Verb RunAs -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Local `"$Local`" -Said `"$Said`"$more"
  while (-not $asked.HasExited -and "$(Get-Content $Said -ErrorAction SilentlyContinue)" -ne 'stopped') { Start-Sleep -Milliseconds 200 }
  if (-not $asked.HasExited) {
    try { Stop-Commands } finally {
      [IO.File]::WriteAllText($Said, 'left')
      $asked.WaitForExit()
    }
  }
  $lines = Get-Content $Said
} finally { Remove-Item $Said }
if ($asked.ExitCode) { throw "$lines" }
# With the owner's own rights, and not through a link that leads elsewhere.
if ($Data -and (Test-Path $Local) -and -not ((Get-Item -Force $Local).Attributes -band [IO.FileAttributes]::ReparsePoint)) { Remove-Item -Recurse -Force $Local }
$lines
