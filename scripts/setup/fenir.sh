#!/bin/sh
# The command `fenir` on Linux and a Mac, which server.sh puts in /usr/local/bin. All that it says is in words().
set -eu
app=/opt/fenir at=http://127.0.0.1:8420 newest=https://github.com/kaishi00/fenir/releases/latest/download/install.sh

words() {
  case $1 in
    help) cat <<'HELP'
fenir status          whether Fenir runs, and its version
fenir code            where to open it to set it up, with the code for that
fenir password        lets someone who forgot theirs choose a new password
fenir allow-http      lets browsers in your home in without HTTPS again
fenir update          gets the newest version
fenir admin           for a bot that may administer Fenir: what it can do
fenir remove          removes Fenir and keeps everyone's chats and files
fenir remove --data   removes those too, for good
HELP
      ;;
    runs) echo "Fenir $2 runs at $at" ;;
    silent) echo "Fenir $2 is installed, but doesn't answer at $at" ;;
    log) echo "What it said last: $2" ;;
    unset) echo "Nobody has set it up yet. For the code: fenir code" ;;
    set) echo "Fenir is set up already, so it has no code. New people join with an invitation from its owner." ;;
    nocode) echo "The code wasn't found. Restart the computer, then try again." ;;
    source) echo "from its source" ;;
    sure) printf %s "This deletes everyone's chats, memories and files on this computer for good. Type yes to go on: " ;;
    kept) echo "Nothing was removed." ;;
    get) echo "The newest version couldn't be downloaded. Nothing was changed." ;;
  esac
}
version() { sed -n 's/.*"version":"\([^"]*\)".*/\1/p' "$app/release.json" 2>/dev/null | grep . || words source; }
house() { "$app/node" --input-type=module -e 'const r = await fetch(process.argv[1] + "/v1/house", { signal: AbortSignal.timeout(5000) }); console.log((await r.json()).setUp ? "set" : "unset")' "$at" 2>/dev/null; }

# What only the server's own account can do, since everyone's data is closed to all others.
as_server() {
  if [ "$(uname -s)" = Linux ]; then account=fenir data=/var/lib/fenir; else account=_fenir data="/Library/Application Support/Fenir"; fi
  exec sudo -H -u "$account" env SSH_CONNECTION="${SSH_CONNECTION:-}" LANG="${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" sh -c 'cd /; app=$1 data=$2; shift 2; exec "$app/node" "$app/packages/server/src/main.ts" "$@" --dir "$data"' sh "$app" "$data" "$@"
}

case ${1:-help}:${2:-} in
  status:)
    if is=$(house); then words runs "$(version)"; if [ "$is" = unset ]; then words unset; fi
    else
      words silent "$(version)" >&2
      if [ "$(uname -s)" = Linux ]; then words log "sudo journalctl -u fenir -n 20" >&2; else words log "sudo tail -n 20 '/Library/Application Support/Fenir/server.log'" >&2; fi
      exit 1
    fi ;;
  code:)
    is=$(house) || { words silent "$(version)" >&2; exit 1; }
    if [ "$is" = set ]; then words set; exit 0; fi
    # The last start's is the one that counts. Only an administrator can read it.
    if [ "$(uname -s)" = Linux ]; then said=$(sudo journalctl -o cat -u fenir); else said=$(sudo cat "/Library/Application Support/Fenir/server.log"); fi
    code=$(printf '%s\n' "$said" | sed -n 's/.*Set-up code: //p' | tail -n 1)
    [ -n "$code" ] || { words nocode >&2; exit 1; }
    FENIR_CODE=$code exec "$app/node" "$app/packages/server/src/opens.ts" ;;
  password:*) shift; as_server reset-password "$@" ;;
  allow-http:)
    as_server allow-http ;;
  update:)
    script=$(curl -fsSL "$newest") || { words get >&2; exit 1; }
    exec sh -c "$script" ;;
  admin:*) shift; exec "$app/node" "$app/packages/server/src/admin-cli.ts" "$@" ;;
  remove:) exec sudo sh "$app/scripts/setup/remove.sh" ;;
  remove:--data)
    words sure
    read -r yes || yes=
    if [ "$yes" != yes ]; then words kept; exit 1; fi
    exec sudo sh "$app/scripts/setup/remove.sh" --data ;;
  help: | --help: | -h:) words help ;;
  *) words help >&2; exit 1 ;;
esac
