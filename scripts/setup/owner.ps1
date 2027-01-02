# Read by server.ps1 and remove.ps1, for the part that has the administrator's rights.
# The SID of the account that the runner
# works under once Fenir is installed, whoever runs them now. Otherwise another person's update would give the owner's bots that person's files.
function Get-Owner {
  $it = (Get-ScheduledTask -TaskPath '\Fenir\' -TaskName Runner -ErrorAction SilentlyContinue).Principal.UserId
  if (-not $it) { return }
  if ($it -notlike 'S-1-*') { try { $it = (New-Object Security.Principal.NTAccount $it).Translate([Security.Principal.SecurityIdentifier]).Value } catch { return } } # an account that is gone
  if (Get-Home $it) { $it }
}
# Whether new windows find the command `fenir`. What is in the PATH stays as it is written there, such as %SystemRoot%.
function Set-InPath($folder, [bool]$in) {
  $key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Control\Session Manager\Environment', $true)
  try {
    $was = "$($key.GetValue('Path', '', 'DoNotExpandEnvironmentNames'))"
    $now = (@($was.Split(';') | Where-Object { $_ -and $_ -ne $folder }) + @(if ($in) { $folder })) -join ';'
    if ($was.Split(';') -contains $folder -eq $in) { return }
    $key.SetValue('Path', $now, 'ExpandString')
  } finally { $key.Dispose() }
  # Windows tells its programs of a change only this way. There is none of that name.
  [Environment]::SetEnvironmentVariable('FENIR_NONE', $null, 'Machine')
}
# The one that runs right now, as in `fenir remove`, can't be deleted, but moved away, and Windows deletes it when it starts the next time.
function Clear-Command($it) {
  if (-not (Test-Path $it)) { return }
  try { Remove-Item -Force $it } catch {
    $away = Join-Path $env:SystemRoot "Temp\fenir-$([guid]::NewGuid()).exe"
    Move-Item -Force $it $away
    try { (Add-Type -PassThru -Name Later -Namespace Fenir -MemberDefinition '[DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool MoveFileEx(string from, IntPtr to, int how);')::MoveFileEx($away, [IntPtr]::Zero, 4) | Out-Null } catch { } # then it stays there, and harms nobody
  }
}
function Get-Home($sid) { (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid" -ErrorAction SilentlyContinue).ProfileImagePath }
