#!/bin/sh
# Removes what server.sh installed on Linux or a Mac, run with sudo from an administrator's account:
#   sudo sh scripts/setup/remove.sh          keeps everyone's chats and files, for installing it again
#   sudo sh scripts/setup/remove.sh --data   removes those too, for good
# What the box for commands needs (linux.sh) stays, since other programs can use it.
set -eu
fail() { echo "$1" >&2; exit 1; }
owner=${SUDO_USER:-} system=$(uname -s) app=/opt/fenir data_too=
case ${1:-} in "") ;; --data) data_too=1 ;; *) fail "Usage: sudo sh scripts/setup/remove.sh [--data]" ;; esac
[ "$(id -u)" -eq 0 ] || fail "Run this with sudo."
. "$(dirname "$0")/owner.sh"
[ -n "$owner" ] && [ "$(id -u "$owner")" -ne 0 ] || fail "Run this with sudo from the account that Fenir's owner uses here, not from root."
cd / # the other accounts may not open the folder that this was started in

if [ "$system" = Linux ]; then
  account=fenir data=/var/lib/fenir others=/var/lib/fenir-home
  for unit in fenir-away.path fenir-away.service fenir-update.path fenir-update.service fenir-household.path fenir-household.service fenir-runner.service fenir.service; do
    systemctl disable --now "$unit" 2>/dev/null || true
  done
  # Tailscale stays, since other programs can use it. It only doesn't pass Fenir on any more. Nothing in the server's folder
  # is touched for that, since the server could have put a link there that leads elsewhere.
  if [ -f "$app/packages/server/src/away/jobs.ts" ]; then "$app/node" "$app/packages/server/src/away/jobs.ts" --stop 8420 || fail "Tailscale may still pass port 8420 on. Fenir is stopped, and not removed yet. Run this again."; fi
elif [ "$system" = Darwin ]; then
  account=_fenir data="/Library/Application Support/Fenir" others=
  for name in update runner server; do
    launchctl bootout "system/dev.fenir.$name" 2>/dev/null || true
    while launchctl print "system/dev.fenir.$name" >/dev/null 2>&1; do sleep 1; done
  done
else fail "This is for Linux and Mac."
fi

# Commands go on when a runner ends, so the owner's are ended here, with all that they started.
if [ -x "$app/node" ]; then
  sudo -H -u "$owner" sh -c 'exec "$0" "$1" leave --dir "$HOME/.fenir/local"' "$app/node" "$app/packages/runner/src/main.ts" || echo "A command of your bots may still run." >&2
fi
# The household's machine on a Mac ends in its own time, so that no file in it is cut off.
lima="$data/lima/bin/limactl"
if [ "$system" = Darwin ] && [ -x "$lima" ]; then sudo -u "$account" /usr/bin/env HOME="$data" LIMA_HOME="$data/vm" "$lima" stop fenir-household >/dev/null 2>&1 || true; fi
gone() {
  for signal in TERM KILL; do
    pkill -"$signal" "$@" || return 0
    for _ in 1 2 3 4 5; do pgrep "$@" >/dev/null || return 0; sleep 1; done
  done
}
if [ -f "$app/scripts/setup/firewall.sh" ]; then sh "$app/scripts/setup/firewall.sh" close "$app/node" || echo "This computer's firewall may still let the home network reach port 8420." >&2; fi
gone -f "^$app/node "
for user in "$account" ${others:+fenir-home}; do if id -u "$user" >/dev/null 2>&1; then gone -U "$user"; fi; done
rm -rf "$app" "$app.new" "$app.before" "$app-update" "$app-away" /opt/fenir-browsers
if [ "$(readlink /usr/local/bin/fenir || true)" = "$app/scripts/setup/fenir.sh" ]; then rm /usr/local/bin/fenir; fi
# Last, since these files say whose account it worked for, which another try after a cut needs.
forget() {
  if [ "$system" = Linux ]; then
    for unit in fenir-away.path fenir-away.service fenir-update.path fenir-update.service fenir-household.path fenir-household.service fenir.service fenir-runner.service; do rm -f "/etc/systemd/system/$unit"; done
    systemctl daemon-reload
  else rm -f /Library/LaunchDaemons/dev.fenir.update.plist /Library/LaunchDaemons/dev.fenir.server.plist /Library/LaunchDaemons/dev.fenir.runner.plist
  fi
}

if [ -z "$data_too" ]; then
  forget
  echo "Fenir is removed. Everyone's chats and files are still in $data${others:+ and $others}, and the files of the commands of the owner's bots in .fenir in the home folder of $owner."
  exit 0
fi
rm -rf "$data" ${others:+"$others"}
# A command can leave folders that even their owner may not open.
sudo -H -u "$owner" sh -c '[ ! -d "$HOME/.fenir/local" ] || chmod -R u+rwX "$HOME/.fenir/local" || true; rm -rf "$HOME/.fenir/local"; rmdir "$HOME/.fenir" 2>/dev/null || true'
if [ "$system" = Linux ]; then
  for user in fenir fenir-home; do if getent passwd "$user" >/dev/null; then userdel "$user"; fi; done
else
  if dscl . -read /Users/_fenir >/dev/null 2>&1; then dscl . -delete /Users/_fenir; fi
  if dscl . -read /Groups/_fenir >/dev/null 2>&1; then dscl . -delete /Groups/_fenir; fi
fi
forget
# The one that server.sh made where there was only root. Nobody signs in to it, and all in it came from bots.
if [ -n "$made" ] && [ "$owner" = "$made" ]; then gone -U fenir-owner; userdel -r fenir-owner 2>/dev/null || ! id -u fenir-owner >/dev/null 2>&1 || fail "The account fenir-owner couldn't be removed. Run this again."; rm -f "$ours"
elif [ "$owner" = fenir-owner ]; then echo "The account fenir-owner was changed since Fenir made it, so it and its home folder stay."; fi
echo "Fenir is removed, with everyone's chats and files."
