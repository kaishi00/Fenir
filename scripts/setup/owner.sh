# shellcheck shell=sh disable=SC2034
# Read by server.sh and remove.sh. Once Fenir is installed, its owner's account is the one that the runner works under,
# whoever runs sudo now. Otherwise another administrator's update would give the owner's bots that person's files.
runs_as=$(sed -n -e 's/^User=//p' -e 's/.*<key>UserName<\/key><string>\(.*\)<\/string>.*/\1/p' /etc/systemd/system/fenir-runner.service /Library/LaunchDaemons/dev.fenir.runner.plist 2>/dev/null || true)
# Where there is only root, as on many rented servers, server.sh made an account for the owner's bots. Another one of that name isn't ours.
made=$(getent passwd fenir-owner 2>/dev/null | grep '^[^:]*:[^:]*:[^:]*:[^:]*:Made by Fenir[:,]' | cut -d: -f1 || true)
if [ -z "$owner" ] || [ "$owner" = root ]; then owner=$made; fi
if [ -n "$runs_as" ] && id -u "$runs_as" >/dev/null 2>&1; then owner=$runs_as; fi
