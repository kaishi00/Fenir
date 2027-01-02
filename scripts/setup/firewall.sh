#!/bin/sh
# Lets the home network reach Fenir through this computer's own firewall, if one is on, or takes that back:
#   sudo sh scripts/setup/firewall.sh open <the program> | close <the program>
# 8420 for browsers, 8420 to 8429 (UDP) for Fenir's app, 5353 (UDP) so that the app finds it. Only from addresses that homes
# have. The server looks at who comes, too (packages/server/src/at-home.ts).
set -eu
does=${1:?open or close} program=${2:?the program}
homes="10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 fe80::/10 fc00::/7"

if [ "$(uname -s)" = Darwin ]; then
  wall=/usr/libexec/ApplicationFirewall/socketfilterfw
  [ -x "$wall" ] || exit 0
  # A Mac goes by the program. Nobody is asked about one that starts with the computer.
  if [ "$does" = open ]; then "$wall" --add "$program" >/dev/null; "$wall" --unblockapp "$program" >/dev/null
  else "$wall" --remove "$program" >/dev/null || true
  fi
  exit 0
fi

if command -v ufw >/dev/null && { [ "$does" = close ] || LC_ALL=C ufw status | grep -q "^Status: active"; }; then
  for home in $homes; do
    for what in "tcp 8420" "udp 8420:8429" "udp 5353"; do
      # A rule is taken away by what it says.
      if [ "$does" = open ]; then ufw allow proto "${what% *}" from "$home" to any port "${what#* }" comment Fenir >/dev/null 2>&1 || case $home in
        *:*) ;; # it was told to leave IPv6 alone, so it stops nobody there
        *) exit 1 ;;
      esac
      else ufw delete allow proto "${what% *}" from "$home" to any port "${what#* }" >/dev/null 2>&1 || true
      fi
    done
  done
fi
if command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
  # Where a network card is now, and where new ones go. On the way out every zone is looked at, since they can have changed.
  if [ "$does" = open ]; then zones=$(firewall-cmd --get-default-zone; firewall-cmd --get-active-zones | sed -n 's/^\([^[:space:]]*\).*/\1/p') did=add
  else zones=$(firewall-cmd --permanent --get-zones) did=remove
  fi
  # shellcheck disable=SC2086
  for zone in $(printf '%s\n' $zones | sort -u); do
    for home in $homes; do
      case $home in *:*) family=ipv6 ;; *) family=ipv4 ;; esac
      for what in "tcp 8420" "udp 8420-8429" "udp 5353"; do
        rule="rule family=\"$family\" source address=\"$home\" port port=\"${what#* }\" protocol=\"${what% *}\" accept"
        # For now and for after a restart, each by itself: a reload would end what someone let in only for now, such as their own way in.
        # Asked first, since one that is there or isn't would only be a warning. A zone that isn't in use yet has nothing for now.
        for kept in --permanent ""; do
          if firewall-cmd $kept --zone="$zone" --query-rich-rule="$rule" >/dev/null 2>&1; then there=close; else there=open; fi
          if [ "$does" = "$there" ]; then firewall-cmd $kept --zone="$zone" "--$did-rich-rule=$rule" >/dev/null; fi
        done
      done
    done
  done
fi
