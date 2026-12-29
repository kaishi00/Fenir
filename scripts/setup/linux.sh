#!/bin/sh
# Lets a Fenir runner contain commands on Linux. Run once, with sudo:
#   sudo sh scripts/setup/linux.sh
set -eu

if [ "$(id -u)" -ne 0 ]; then echo "Run this with sudo." >&2; exit 1; fi

if command -v apt-get >/dev/null; then
  apt-get update -q
  apt-get install -qy bubblewrap socat ripgrep
elif command -v dnf >/dev/null; then dnf install -y bubblewrap socat ripgrep
elif command -v pacman >/dev/null; then pacman -S --needed --noconfirm bubblewrap socat ripgrep
else echo "Install bubblewrap, socat and ripgrep, then run this again." >&2; exit 1
fi

# Ubuntu 24.04 and later stop programs from making the private spaces the
# sandbox is built from. This lets the sandbox alone do it. The system-wide
# setting stays as it is.
if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = 1 ]; then
  cat > /etc/apparmor.d/fenir-bwrap <<'PROFILE'
abi <abi/4.0>,
include <tunables/global>

profile fenir-bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
PROFILE
  apparmor_parser -r /etc/apparmor.d/fenir-bwrap
fi

echo "This computer can contain commands."
