# Read by server.ps1 and remove.ps1, in the part that has the administrator's rights. The SID of the account that the runner
# works under once Fenir is installed, whoever runs them now. Otherwise another person's update would give the owner's bots that person's files.
function Get-Owner {
  $it = (Get-ScheduledTask -TaskPath '\Fenir\' -TaskName Runner -ErrorAction SilentlyContinue).Principal.UserId
  if (-not $it) { return }
  if ($it -notlike 'S-1-*') { try { $it = (New-Object Security.Principal.NTAccount $it).Translate([Security.Principal.SecurityIdentifier]).Value } catch { return } } # an account that is gone
  if (Get-Home $it) { $it }
}
function Get-Home($sid) { (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid" -ErrorAction SilentlyContinue).ProfileImagePath }
