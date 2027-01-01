#!/bin/sh
# Sets up a relay on a small Linux server on the internet, so that phones reach
# Fenir from anywhere. It is iroh's own relay, unchanged. It sees which keys
# talk, from where, when and how much, and nothing of what they say.
#   sudo sh relay.sh relay.example.com you@example.com [MB a second]
# The name has to lead to this server already. The email goes to Let's Encrypt,
# for its certificate. Anyone who knows the name can use a relay, so each phone or
# server gets at most 5 MB a second through it, or what you say. 0 is no limit.
# Run it again the same way to update it. To remove it:
#   sudo sh relay.sh --remove
set -eu

version=1.7.0
home=/var/lib/fenir-relay config=/etc/fenir-relay.toml unit=/etc/systemd/system/fenir-relay.service program=/usr/local/bin/fenir-relay

stop() { echo "$1" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || stop "Run this with sudo."
command -v systemctl >/dev/null || stop "This needs a Linux with systemd."

if [ "${1:-}" = --remove ]; then
  systemctl disable --now fenir-relay 2>/dev/null || true
  rm -rf "$unit" "$config" "$program" /var/lib/private/fenir-relay "$home"
  systemctl daemon-reload
  # They may have been open before, or something else may need them by now.
  if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
    echo "The firewall still lets TCP 80 and 443 and UDP 7842 in. If nothing else here needs them: ufw delete allow 80/tcp, ufw delete allow 443/tcp, ufw delete allow 7842/udp"
  fi
  echo "The relay is gone from this server. Phones that only knew this way need another one: Fenir, Settings, Remote access."
  exit 0
fi

name=${1:-} contact=${2:-} most=${3:-5}
case $most in *[!0-9]* | ?????*) stop "$most isn't a whole number of MB a second, up to 2000." ;; esac
most=$(expr "$most" + 0) || true # without zeros in front
[ "$most" -le 2000 ] || stop "Say 0 for no limit, or up to 2000 MB a second."
case $name in *.*) ;; *) stop "Usage: sudo sh relay.sh relay.example.com you@example.com" ;; esac
case $name in *[!A-Za-z0-9.-]*) stop "$name isn't a name such as relay.example.com." ;; esac
case $contact in *[!A-Za-z0-9.@_+-]*) stop "$contact isn't an email address." ;; *?@?*.?*) ;; *) stop "Usage: sudo sh relay.sh relay.example.com you@example.com" ;; esac

case $(uname -m) in
  x86_64) arch=x86_64 sum=5bae9cb4a5cc08a727d2dc8cb1572908daf1311db60daff863b60cb021f53704 ;;
  aarch64 | arm64) arch=aarch64 sum=20ce9b66f2f288e6c7ae7debd3db798c9ae0d3a6d2ed3d16d7ef825377062171 ;;
  *) stop "There is no relay for this kind of processor: $(uname -m)." ;;
esac
getent hosts "$name" >/dev/null || stop "$name doesn't lead anywhere yet. Point it at this server first, then run this again."
# What is there already may be a website. The relay itself, from the last time, may stay.
if ! systemctl is-active --quiet fenir-relay; then
  for port in 80 443; do
    if ss -Hltn "sport = :$port" | grep -q .; then stop "Something else on this server uses port $port. The relay needs it for itself."; fi
  done
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/relay.tgz" "https://github.com/n0-computer/iroh/releases/download/v$version/iroh-relay-v$version-$arch-unknown-linux-musl.tar.gz"
echo "$sum  $work/relay.tgz" | sha256sum -c --quiet || stop "What was downloaded isn't the relay that this script knows. Nothing was changed."
tar -xzf "$work/relay.tgz" -C "$work"
install -m 755 "$work/iroh-relay" "$program"

cat > "$config" <<CONFIG
# Made by Fenir's relay.sh, which writes it anew each time.
enable_quic_addr_discovery = true
enable_metrics = false

[tls]
cert_mode = "LetsEncrypt"
hostname = ["$name"]
contact = "$contact"
cert_dir = "$home"
CONFIG
if [ "$most" -gt 0 ]; then
  cat >> "$config" <<CONFIG

# For each phone or server that is connected.
[limits.client.rx]
bytes_per_second = ${most}000000
max_burst_bytes = $((most * 2))000000
CONFIG
fi

# Its own account that exists only while it runs, with the rights to the low ports and nothing else.
cat > "$unit" <<UNIT
[Unit]
Description=Fenir's relay
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=$program --config-path $config
Restart=always
RestartSec=2
DynamicUser=yes
StateDirectory=fenir-relay
WorkingDirectory=$home
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
UNIT

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp >/dev/null && ufw allow 443/tcp >/dev/null && ufw allow 7842/udp >/dev/null
fi
systemctl daemon-reload
systemctl enable -q fenir-relay
systemctl restart fenir-relay

# The first request makes it get its certificate, which takes a moment.
i=0
until curl -fsS -o /dev/null --max-time 10 "https://$name/" 2>/dev/null; do
  i=$((i + 1))
  if [ $i -ge 20 ]; then
    journalctl -u fenir-relay -n 15 --no-pager >&2 || true
    stop "The relay runs, but https://$name/ doesn't answer. Check that the name leads here, and that TCP 80 and 443 and UDP 7842 are open at your provider."
  fi
  sleep 3
done
echo "The relay is ready. In Fenir, under Settings, Remote access, choose your own relay and type in: https://$name"
