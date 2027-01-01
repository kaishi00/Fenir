#!/bin/sh
# Installs Fenir on Linux or a Mac, or updates it:
#   curl -fsSL https://github.com/kaishi00/fenir/releases/latest/download/install.sh | sh
# It downloads one file, checks that it is the one this script was made with, and asks for your password once to
# install it. list.ts fills in the version and the sums. All that it says is in words().
set -eu

words() {
  case $1 in
    root) echo "Run this from your own account instead of root. It asks for your password when it needs it. If there is only root here, make an account with: adduser <name> && usermod -aG sudo <name>" ;;
    system) echo "Fenir has no download for this computer ($2). It runs on Linux and Mac, with an Intel, AMD or 64-bit Arm processor. For Windows there is a download of its own." ;;
    systemd) echo "Fenir needs systemd on Linux, which starts it with the computer." ;;
    needs) echo "This needs $2. Install it, then run this again." ;;
    newest) echo "Fenir $2 is already installed. To install it once more, add: -s -- --again" ;;
    update) echo "Fenir $2 is installed, and this updates it to $3. Everyone's chats and files stay. Answers and tasks that are being worked on right now are interrupted." ;;
    go) printf %s "Press Enter to go on, or Ctrl+C to leave it as it is. " ;;
    install) echo "This installs Fenir $2. It downloads $3 MB, puts the program in /opt/fenir and starts it with the computer." ;;
    changed) echo "The download isn't the file that belongs to Fenir $2, so nothing was installed. Try again, and if it happens again, tell us: https://github.com/kaishi00/fenir/issues" ;;
    password) echo "Your password is needed to install it." ;;
    far) echo "To open it from another computer, run this there, and then open http://127.0.0.1:8420 in its browser: ssh -L 8420:127.0.0.1:8420 $2" ;;
    later) echo "Later: fenir status, fenir update, fenir remove" ;;
  esac
}
fail() { words "$@" >&2; exit 1; }

# Whether what is installed runs and has the browser for bots, so that another try can mend one that didn't get that far.
whole() {
  curl -fsS -m 5 -o /dev/null http://127.0.0.1:8420/v1/house 2>/dev/null || return 1
  [ "$(uname -s)" != Linux ] || ls /opt/fenir-browsers/chromium-*/INSTALLATION_COMPLETE >/dev/null 2>&1
}

# All in a function, so that a script that was cut off on its way does nothing.
main() {
  version=@VERSION@ from=${FENIR_FROM:-https://github.com/kaishi00/fenir/releases/download/v@VERSION@} again=${1:-}
  [ "$(id -u)" -ne 0 ] || fail root
  case "$(uname -s) $(uname -m)" in
    "Linux x86_64") system=linux-x64 ;;
    "Linux aarch64" | "Linux arm64") system=linux-arm64 ;;
    "Darwin arm64") system=mac-arm64 ;;
    "Darwin x86_64") system=mac-x64 ;;
    *) fail system "$(uname -sm)" ;;
  esac
  sum='' size=''
  # @FILES@
  [ -n "$sum" ] || fail system "$system"
  if [ "${system%%-*}" = linux ] && [ ! -d /run/systemd/system ]; then fail systemd; fi
  for tool in curl tar sudo; do command -v "$tool" >/dev/null || fail needs "$tool"; done

  has=$(sed -n 's/.*"version":"\([^"]*\)".*/\1/p' /opt/fenir/release.json 2>/dev/null || true)
  if [ "$has" = "$version" ] && [ "$again" != --again ] && whole; then words newest "$version"; exit 0; fi
  if [ -e /opt/fenir ]; then
    words update "${has:-(from its source)}" "$version"
    # This script itself comes in where answers usually do.
    if (: </dev/tty) 2>/dev/null; then words go; read -r _ </dev/tty; fi
  else words install "$version" "$size"
  fi

  # A bare Linux may not have what opens the download.
  if [ "${system%%-*}" = linux ] && ! command -v xz >/dev/null; then
    words password
    if command -v apt-get >/dev/null; then
      sudo apt-get update -q || true # an old list can still do
      sudo apt-get install -qy xz-utils
    elif command -v dnf >/dev/null; then sudo dnf install -y xz
    else fail needs xz
    fi
  fi

  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  trap 'exit 1' HUP INT TERM
  curl -fL --progress-bar --retry 3 -o "$work/fenir.tar.xz" "$from/fenir-$version-$system.tar.xz"
  if command -v sha256sum >/dev/null; then got=$(sha256sum "$work/fenir.tar.xz"); else got=$(shasum -a 256 "$work/fenir.tar.xz"); fi
  [ "${got%% *}" = "$sum" ] || fail changed "$version"
  tar -xJf "$work/fenir.tar.xz" -C "$work"
  sudo -n true 2>/dev/null || words password
  sudo sh "$work/fenir-$version-$system/scripts/setup/server.sh"
  if [ -n "${SSH_CONNECTION:-}" ]; then
    # Where this computer was reached: the third of four.
    # shellcheck disable=SC2086
    set -- $SSH_CONNECTION
    words far "$(id -un)@$3"
  fi
  words later
}
main "$@"
