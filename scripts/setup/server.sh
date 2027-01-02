#!/bin/sh
# Installs Fenir's server on Linux or a Mac under an account of its own, and beside it the runner that works for
# its owner, under the account that ran sudo the first time. So what the owner's bots run can't read the household's data.
# Both start with the computer. On Linux a third account runs the commands of everyone else in the household,
# always contained, and only while someone needs it. On a Mac a small Linux machine does. Run it again to update, from any
# administrator's account: the owner's stays the one it was. remove.sh removes it, and then another can install it for itself.
# In a release (scripts/release), which has all it needs:
#   sudo sh scripts/setup/server.sh
# In the source, after `pnpm install`:
#   sudo sh scripts/setup/server.sh "$(command -v node)"
set -eu

fail() { echo "$1" >&2; exit 1; }
from=$(cd "$(dirname "$0")/../.." && pwd) app=/opt/fenir at=http://127.0.0.1:8420
node=${1:-} owner=${SUDO_USER:-} system=$(uname -s)
if [ -z "$node" ] && [ -f "$from/release.json" ]; then node=$from/node; fi
[ "$(id -u)" -eq 0 ] || fail "Run this with sudo."
[ -n "$node" ] || fail 'Usage: sudo sh scripts/setup/server.sh "$(command -v node)"'
. "$from/scripts/setup/owner.sh"
if [ -z "$owner" ] && [ "$system" = Linux ] && [ "$(id -u "${SUDO_USER:-root}")" -eq 0 ]; then
  # There is only root, whose files a bot's commands never get. Nobody can sign in to this one, and it has no rights of its own.
  owner=fenir-owner
  ! id -u "$owner" >/dev/null 2>&1 || fail "This computer has an account $owner that isn't Fenir's. Rename or remove it, then run this again."
  useradd --create-home --home-dir "/home/$owner" --user-group --shell /bin/bash "$owner"
  which_owner >"$ours"
  echo "Your bots' commands work here under an account of their own, $owner, and not as root."
fi
[ -n "$owner" ] && [ "$(id -u "$owner")" -ne 0 ] || fail "Run this with sudo from the account that Fenir's owner uses here, not from root."
command -v sudo >/dev/null || fail "This needs sudo. Install it, then run this again."
home=$(sudo -H -u "$owner" sh -c 'echo "$HOME"')
case $node in /*) ;; *) node=$PWD/$node ;; esac
cd / # the other accounts may not open the folder that this was started in
[ -d "$from/node_modules" ] || fail "Run pnpm install first."
if [ "$system" = Linux ]; then
  [ -d /run/systemd/system ] || fail "This needs systemd, which starts Fenir with the computer."
  # With what Node itself needs, so before it is used. On the way back it is there already, and the way back needs no connection.
  [ -n "${FENIR_BACK:-}" ] || sh "$from/scripts/setup/linux.sh"
fi
"$node" -e 'const [a, b, c] = process.versions.node.split(".").map(Number); process.exit(a > 26 || (a === 26 && (b > 15 || (b === 15 && c >= 1))) ? 0 : 1)' || fail "Fenir needs Node 26.15.1 or later."

if [ "$system" = Linux ]; then
  account=fenir data=/var/lib/fenir
  getent passwd fenir >/dev/null || useradd --system --user-group --home-dir "$data" --shell /usr/sbin/nologin fenir
  others=/var/lib/fenir-home
  getent passwd fenir-home >/dev/null || useradd --system --user-group --home-dir "$others" --shell /usr/sbin/nologin fenir-home
  install -d -o fenir-home -g fenir-home -m 700 "$others"
elif [ "$system" = Darwin ]; then
  account=_fenir data="/Library/Application Support/Fenir"
  if ! dscl . -read /Users/_fenir >/dev/null 2>&1; then
    # A free number among those for services, which the sign-in window leaves out.
    number=300
    while dscl . -list /Users UniqueID | grep -q " $number\$" || dscl . -list /Groups PrimaryGroupID | grep -q " $number\$"; do number=$((number + 1)); done
    dscl . -create /Groups/_fenir PrimaryGroupID "$number"
    dscl . -create /Users/_fenir UniqueID "$number"
    dscl . -create /Users/_fenir PrimaryGroupID "$number"
    dscl . -create /Users/_fenir UserShell /usr/bin/false
    dscl . -create /Users/_fenir NFSHomeDirectory "$data"
    dscl . -create /Users/_fenir RealName "Fenir's server"
    dscl . -create /Users/_fenir IsHidden 1
  fi
else fail "This is for Linux and Mac."
fi

install -d -o "$account" -g "$account" -m 700 "$data"

# Nobody but root changes the program, which both accounts run.
rm -rf "$app.new"
mkdir -p "$app.new"
cp -R -P "$from/packages" "$from/node_modules" "$from/package.json" "$app.new/"
if [ -f "$from/release.json" ]; then cp "$from/release.json" "$from/LICENSE" "$from/LICENSE.node" "$app.new/"; fi
mkdir "$app.new/scripts"
cp -R "$from/scripts/setup" "$app.new/scripts/"
cp "$from/pnpm-lock.yaml" "$from/pnpm-workspace.yaml" "$app.new/"
install -m 755 "$node" "$app.new/node"
if [ -f "$from/release.json" ]; then "$node" "$app.new/scripts/setup/links.ts" "$app.new"; fi
chown -R -h 0:0 "$app.new"
chmod -R u=rwX,go=rX "$app.new"
"$app.new/node" --version >/dev/null 2>&1 || fail "This Node doesn't work outside its own folder. Install the one from nodejs.org and use that."

# The browser of bots, for everyone here. Chats and commands work without it, so an installation doesn't fail for it.
browsers=/opt/fenir-browsers
if [ "$system" = Linux ] && [ -n "${FENIR_BACK:-}" ]; then
  if [ -f "$from/browser-ready" ]; then touch "$app.new/browser-ready"; fi
elif [ "$system" = Linux ]; then
  echo "Getting the browser that bots use, which can take a minute."
  # get <the program's folder> [more]
  get() { in=$1; shift; PLAYWRIGHT_BROWSERS_PATH=$browsers "$in/node" "$(ls -d "$in/packages/browser/node_modules/playwright-core/cli.js" "$in/node_modules/playwright-core/cli.js" 2>/dev/null | head -n 1)" install --no-shell "$@" chromium >/dev/null; }
  # The one before stays until the new Fenir runs, since bots may be using it. What Chromium needs is known on Debian and Ubuntu only.
  export PLAYWRIGHT_SKIP_BROWSER_GC=1
  got=1
  if command -v apt-get >/dev/null; then get "$app.new" --with-deps; else get "$app.new"; fi || got=
  # Says that this version's browser is there, which install.sh asks for.
  if [ -n "$got" ]; then touch "$app.new/browser-ready"; else echo "The browser couldn't be downloaded, so bots can't use one yet. Everything else works. Run this again to get it." >&2; fi
  if [ -d "$browsers" ]; then chmod -R u=rwX,go=rX "$browsers"; fi
fi

end_job() {
  launchctl bootout "system/dev.fenir.$1" 2>/dev/null || true
  while launchctl print "system/dev.fenir.$1" >/dev/null 2>&1; do sleep 1; done
}
# What the runner has started goes on meanwhile, and the new one finds it.
stop() {
  if [ "$system" = Linux ]; then systemctl stop fenir-household.path fenir-household fenir-runner fenir 2>/dev/null || true
  else
    for name in runner server; do end_job "$name"; done
  fi
}
start_again() {
  if [ "$system" = Linux ]; then systemctl start fenir fenir-runner fenir-household.path
  else for name in server runner; do launchctl bootstrap system "/Library/LaunchDaemons/dev.fenir.$name.plist"; done
  fi
}
server_pid() {
  if [ "$system" = Linux ]; then systemctl show -p MainPID --value fenir 2>/dev/null
  else launchctl print system/dev.fenir.server 2>/dev/null | sed -n 's/^[[:space:]]*pid = //p' | head -n 1
  fi
}
# Ends with 0 if it answers, 2 if it answers with an error and 1 if it doesn't. Says what its databases look like now.
look_at_it() {
  "$app/node" --input-type=module -e 'import fs from "node:fs"
const [at, data] = process.argv.slice(1), is = await fetch(`${at}/v1/house`, { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? 0 : 2), () => 1)
console.log(fs.globSync("{server.db*,spaces/*/space.db*}", { cwd: data }).sort().map((f) => { const s = fs.statSync(`${data}/${f}`, { throwIfNoEntry: false }); return `${f} ${s?.size} ${s?.mtimeMs}` }).join("\n"))
process.exit(is)' "$at" "$data"
}
# Whether it starts. It has a minute, and longer while the same program goes on, as when it changes large databases before it answers.
# One that doesn't start ends and is started again, or answers with an error, or saves nothing for five minutes.
answers() {
  began=$(date +%s) since=$began moved=$began pid='' did=''
  while true; do
    code=0
    is=$(look_at_it) || code=$?
    if [ "$code" = 0 ]; then return 0; fi
    now=$(date +%s)
    if [ "$is" != "$did" ]; then did=$is moved=$now; fi
    is=$(server_pid || true)
    if [ "$is" != "$pid" ]; then pid=$is since=$now; fi
    if [ $((now - began)) -ge 60 ] && { [ "$code" = 2 ] || [ "${pid:-0}" = 0 ] || [ $((now - since)) -lt 20 ]; }; then return 1; fi
    if [ $((now - moved)) -ge 300 ]; then return 1; fi
    sleep 1
  done
}
change=packages/server/src/newer/change.ts copy=
# put_back <the copy>
put_back() {
  stop
  sudo -H -u "$account" "$app.before/node" "$app.before/$change" back "$data" "$1" || fail "Everyone's data couldn't be put back. The copy is in $data/copies/$1, and the version before in $app.before."
}
# An update that was cut off, as by a power cut, before it was seen that the new version runs. If it doesn't, there is the one before again.
if [ -z "${FENIR_BACK:-}" ] && [ -f "$app.before/trying" ]; then
  tried=$data/copies/$(cat "$app.before/trying")
  start_again || true
  # `ran`: it started since, so nothing that came then is taken back. Without the copy there is no way back.
  if [ -f "$tried/ran" ] || [ ! -f "$tried/copy.json" ] || answers; then rm -f "$app.before/trying"
  else
    echo "An update was cut off and its version doesn't start, so the one before is put back first, with everyone's data as it was." >&2
    put_back "$(cat "$app.before/trying")"
    rm "$app.before/trying"
    rm -rf "$app"
    mv "$app.before" "$app"
    start_again || true # it may have to wait with the update
  fi
fi
# Before anything is ended, and below once more.
if [ -n "${FENIR_IDLE:-}" ] && [ -z "${FENIR_BACK:-}" ] && [ -f "$app/$change" ] && [ -f "$data/server.db" ] && ! sudo -H -u "$account" "$app/node" "$app/$change" may "$data"; then
  rm -rf "$app.new"
  echo "Something is at work or comes soon, or the hours for it are over, so Fenir wasn't updated." >&2
  exit 3
fi
stop
"$app.new/node" -e 'require("node:net").connect(8420, "127.0.0.1").on("connect", () => process.exit(1)).on("error", () => process.exit(0))' || fail "Another program already answers at $at. End it, then run this again."

# An update that doesn't start goes back to the version before, with everyone's data as that one left it. FENIR_BACK is for that way back.
# It ends with 4 then. With FENIR_IDLE it ends with 3, and nothing changed, if it may not start now.
if [ -z "${FENIR_BACK:-}" ] && [ -f "$app/$change" ] && [ -f "$data/server.db" ]; then
  code=0
  copy=$(sudo -H -u "$account" "$app/node" "$app/$change" before "$data" ${FENIR_IDLE:+idle}) || code=$?
  if [ "$code" -ne 0 ]; then
    rm -rf "$app.new"
    start_again
    if [ "$code" -eq 3 ]; then echo "Something has begun, so Fenir wasn't updated." >&2; exit 3; fi
    fail "Everyone's data couldn't be copied, so Fenir wasn't updated."
  fi
fi
go_back() {
  trap - EXIT
  trap '' HUP INT TERM
  echo "The new version didn't start, so the one before comes back, with everyone's data as it was." >&2
  put_back "$copy"
  FENIR_BACK=1 sh "$app.before/scripts/setup/server.sh" "$app.before/node" >&2 || fail "The version before didn't start either. It is in $app.before."
  rm -rf "$app.before"
  exit 4
}
if [ -n "$copy" ]; then
  rm -rf "$app.before"
  echo "$copy" > "$app/trying"
  mv "$app" "$app.before"
  trap go_back EXIT
  trap 'exit 1' HUP INT TERM # as when the connection to this computer ends
else rm -rf "$app"
fi
mv "$app.new" "$app"
chmod 755 "$app/scripts/setup/fenir.sh"
command=/usr/local/bin/fenir
if [ -L "$command" ] || [ ! -e "$command" ]; then mkdir -p /usr/local/bin; ln -sfn "$app/scripts/setup/fenir.sh" "$command"; else echo "$command is something else already, so it was left alone." >&2; fi

# The runner's secret, new each time. It goes from one account to the other without being in a file or a command line that others can read.
# hand_over <account> <folder in its home> <whose commands> <more that the runner has to know>
hand_over() {
  secret=$(sudo -H -u "$account" sh -c 'umask 077; cd /; exec "$1/node" "$1/packages/server/src/main.ts" local-runner "$3" --dir "$2"' sh "$app" "$data" "$3")
  printf '{"address":"%s","secret":"%s","server":"%s"%s}' "$at" "$secret" "$data" "$4" |
    sudo -H -u "$1" sh -c 'umask 077; mkdir -p "$HOME/$1"; cd "$HOME/$1"; cat > identity.json.new; mv identity.json.new identity.json' sh "$2"
  if sudo -H -u "$1" ls "$data" >/dev/null 2>&1; then fail "$1 can read $data, so Fenir isn't started."; fi
}
hand_over "$owner" .fenir/local local ""
if [ "$system" = Linux ]; then hand_over fenir-home runner household ',"containedOnly":true,"idleMs":600000'
# Everyone else's commands need Linux, so on a Mac they are in a small machine of their own. The server makes it when the first of them needs it.
else sudo -H -u "$account" "$app/node" "$app/packages/server/src/vm-make.ts" "$data" plan; fi

web=
if [ -f "$app/packages/web/dist/index.html" ]; then web=$app/packages/web/dist; fi
# From a login shell, so that commands find what the owner finds.
run="exec $app/node $app/packages/runner/src/main.ts run --dir \"\$HOME/.fenir/local\""
if [ "$system" = Linux ]; then
  cat > /etc/systemd/system/fenir.service <<UNIT
[Unit]
Description=Fenir's server
After=network-online.target
Wants=network-online.target

[Service]
User=$account
Group=$account
UMask=0077
# As root: ends an update that was cut off between its two renames.
ExecStartPre=+/bin/sh -c '[ -e $app ] || mv $app.before $app'
ExecStart=$app/node $app/packages/server/src/main.ts serve --dir $data${web:+ --web $web}
Restart=always
RestartSec=2
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
InaccessiblePaths="-$home"
PrivateTmp=yes
ReadWritePaths=$data

[Install]
WantedBy=multi-user.target
UNIT
  # Only the runner itself is ended with it, not the commands.
  cat > /etc/systemd/system/fenir-runner.service <<UNIT
[Unit]
Description=Runs commands for Fenir's owner
After=fenir.service
StartLimitIntervalSec=0

[Service]
User=$owner
Environment=PLAYWRIGHT_BROWSERS_PATH=$browsers
ExecStart=/bin/bash -lc '$(printf %s "$run" | sed 's/\$/$$/g')'
Restart=always
RestartSec=2
KillMode=process

[Install]
WantedBy=multi-user.target
UNIT
  # The server asks for this one with a file. Whatever the household runs stays within these limits together, and
  # inside them each person has a share, which the runner sets where systemd is new enough (254).
  cat > /etc/systemd/system/fenir-household.path <<UNIT
[Unit]
Description=Starts what runs commands for the rest of the household

[Path]
PathExists=$data/household-wanted

[Install]
WantedBy=multi-user.target
UNIT
  cat > /etc/systemd/system/fenir-household.service <<UNIT
[Unit]
Description=Runs commands for the rest of Fenir's household
StartLimitIntervalSec=0

[Service]
User=fenir-home
Group=fenir-home
UMask=0077
Environment=PLAYWRIGHT_BROWSERS_PATH=$browsers
ExecStart=$app/node $app/packages/runner/src/main.ts run --dir $others/runner
Restart=on-failure
RestartSec=2
KillMode=process
OOMPolicy=continue
MemoryMax=50%
Delegate=memory pids
DelegateSubgroup=runner
TasksMax=2048
CPUWeight=50
ProtectSystem=strict
ProtectHome=yes
InaccessiblePaths="-$home"
PrivateTmp=yes
ReadWritePaths=$others
UNIT
  # Installs what the server asks for, if Fenir signed it. An update makes these anew, and the one that runs goes on.
  cat > /etc/systemd/system/fenir-update.path <<UNIT
[Unit]
Description=Starts an update of Fenir

[Path]
PathExists=$data/update/wanted.json

[Install]
WantedBy=multi-user.target
UNIT
  cat > /etc/systemd/system/fenir-update.service <<UNIT
[Unit]
Description=Updates Fenir
StartLimitIntervalSec=0

[Service]
Type=oneshot
Environment=SUDO_USER=$owner
ExecStart=$app/node $app/packages/server/src/newer/apply.ts $data
UNIT
  # What Tailscale needs an administrator for, once the owner wants Fenir reached over it. Only these names count.
  cat > /etc/systemd/system/fenir-away.path <<UNIT
[Unit]
Description=Starts what Fenir needs an administrator for to be reached

[Path]
PathExistsGlob=$data/jobs/away-*.wanted

[Install]
WantedBy=multi-user.target
UNIT
  cat > /etc/systemd/system/fenir-away.service <<UNIT
[Unit]
Description=Lets Fenir be reached

[Service]
Type=oneshot
PrivateTmp=yes
ExecStart=$app/node $app/packages/server/src/away/jobs.ts $data 8420
UNIT
  systemctl daemon-reload
  systemctl enable --now fenir fenir-runner fenir-household.path fenir-update.path fenir-away.path
  log() { journalctl -o cat "_SYSTEMD_INVOCATION_ID=$(systemctl show -P InvocationID fenir)"; }
else
  # job <name> <account> <file for what it says> <program and arguments, as XML> [when it runs, as XML]
  job() {
    cat > "/Library/LaunchDaemons/dev.fenir.$1.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>dev.fenir.$1</string>
<key>UserName</key><string>$2</string>
<key>ProgramArguments</key><array>$4</array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key>${5:-<true/>}
<key>EnvironmentVariables</key><dict><key>SUDO_USER</key><string>$owner</string></dict>
<key>ThrottleInterval</key><integer>2</integer>
<key>AbandonProcessGroup</key><true/>
<key>Umask</key><integer>63</integer>
<key>StandardOutPath</key><string>$3</string>
<key>StandardErrorPath</key><string>$3</string>
</dict></plist>
PLIST
    chmod 644 "/Library/LaunchDaemons/dev.fenir.$1.plist"
    # An update doesn't end the job that it is.
    if [ "$1" != update ] || [ -z "${FENIR_UPDATE:-}" ]; then launchctl bootstrap system "/Library/LaunchDaemons/dev.fenir.$1.plist"; fi
  }
  said="$data/server.log"
  install -o "$account" -g "$account" -m 600 /dev/null "$said"
  s() { printf '<string>%s</string>' "$@"; }
  if [ -n "$web" ]; then set -- --web "$web"; else set --; fi
  job server "$account" "$said" "$(s "$app/node" "$app/packages/server/src/main.ts" serve --dir "$data" "$@")"
  job runner "$owner" /dev/null "$(s /bin/zsh -lc "$run")"
  # Installs what the server asks for, if Fenir signed it. At each start it also ends an update that was cut off between its two renames.
  if [ -z "${FENIR_UPDATE:-}" ]; then end_job update; fi
  job update root /dev/null "$(s /bin/sh -c "[ -e $app ] || mv $app.before $app; exec $app/node $app/packages/server/src/newer/apply.ts \"\$1\"" sh "$data")" \
    "<dict><key>PathState</key><dict><key>$data/update/wanted.json</key><true/></dict></dict>"
  log() { cat "$said"; }
fi

answers || { log | tail -n 20 >&2; fail "Fenir didn't start."; }
trap - EXIT HUP INT TERM
rm -f "$app.before/trying"
if [ -n "${got:-}" ]; then
  unset PLAYWRIGHT_SKIP_BROWSER_GC
  get "$app" || true # it is there, so this only takes the older ones away
fi
# One that the person looks after by another program stays as it is, and a failure here doesn't keep Fenir from running.
sh "$app/scripts/setup/firewall.sh" open "$app/node" || echo "This computer's firewall couldn't be changed, so other devices may not reach Fenir." >&2
echo "Fenir runs at $at"
code=$(log | sed -n 's/.*Set-up code: //p' | tail -n 1)
if [ -n "$code" ]; then
  if [ -n "$web" ]; then echo; FENIR_CODE=$code "$app/node" "$app/packages/server/src/opens.ts" || echo "Set-up code: $code"; else echo "Set-up code: $code"; fi
fi
