#!/bin/sh
# Sets up the small Linux machine inside a Mac or PC in which everyone but Fenir's owner has their commands and
# browsers. The installation runs this in there, as root and while it still has a network:
#   household.sh <the program's folder> <Node's version> <its SHA-256 for this processor>
# Run again, it updates the program. What people have in /var/lib/fenir-home stays.
set -eu
from=$1 version=$2 sum=$3 app=/opt/fenir others=/var/lib/fenir-home
export DEBIAN_FRONTEND=noninteractive

sh "$from/scripts/setup/linux.sh"
apt-get install -qy ca-certificates curl git python3 xz-utils
getent passwd fenir-home >/dev/null || useradd --system --user-group --home-dir "$others" --shell /usr/sbin/nologin fenir-home
install -d -o fenir-home -g fenir-home -m 700 "$others"

case $(uname -m) in x86_64) processor=x64 ;; aarch64) processor=arm64 ;; *) echo "Fenir has nothing for this processor." >&2; exit 1 ;; esac
name=node-v$version-linux-$processor
curl -fsSL --retry 3 -o /tmp/node.tar.xz "https://nodejs.org/dist/v$version/$name.tar.xz"
echo "$sum  /tmp/node.tar.xz" | sha256sum -c --quiet
rm -rf "/opt/$name" "$app.new"
tar -xJf /tmp/node.tar.xz -C /opt --no-same-owner
rm /tmp/node.tar.xz
for tool in node npm npx; do ln -sf "/opt/$name/bin/$tool" "/usr/local/bin/$tool"; done

# Only what the runner needs, as built for Linux. Nobody but root changes it.
mkdir "$app.new"
cp -R "$from/packages" "$from/package.json" "$from/pnpm-lock.yaml" "$from/pnpm-workspace.yaml" "$app.new/"
cd "$app.new"
npx -y "$(node -p 'require("./package.json").packageManager')" install --prod --frozen-lockfile --filter "@fenir/runner..."
PLAYWRIGHT_BROWSERS_PATH=/opt/fenir-browsers node packages/browser/node_modules/playwright-core/cli.js install --with-deps --no-shell chromium
cd /
chown -R -h 0:0 "$app.new"
chmod -R u=rwX,go=rX "$app.new" /opt/fenir-browsers
rm -rf "$app"
mv "$app.new" "$app"

# Nothing in here has a network from now on. Its one way out is the line that this starts, and the filter on the other end.
# Whatever the household runs stays within these limits together, and in them each person has a share.
cat > /usr/local/sbin/fenir-household <<START
#!/bin/sh
for card in \$(ls /sys/class/net); do [ "\$card" = lo ] || ip link set "\$card" down; done
exec systemd-run --pipe --wait --collect --quiet --unit="fenir-household-\$(cat /proc/sys/kernel/random/uuid)" --uid=fenir-home --gid=fenir-home \\
  -p UMask=0077 -p KillMode=process -p OOMPolicy=continue -p MemoryMax=80% -p "Delegate=memory pids" -p DelegateSubgroup=runner -p TasksMax=2048 \\
  -p ProtectSystem=strict -p PrivateTmp=yes -p ReadWritePaths=$others -E HOME=$others -E PATH=/usr/local/bin:/usr/bin:/bin -E PLAYWRIGHT_BROWSERS_PATH=/opt/fenir-browsers \\
  /usr/local/bin/node $app/packages/runner/src/main.ts run --line --dir $others/runner
START
chmod 755 /usr/local/sbin/fenir-household
sudo -u fenir-home -H /usr/local/bin/node "$app/packages/runner/src/main.ts" check
