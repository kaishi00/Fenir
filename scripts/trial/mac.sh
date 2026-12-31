d="/Library/Application Support/Fenir"
most() { perl -e 'alarm shift; exec @ARGV' "$@"; }
lima() { sudo -u _fenir /usr/bin/env HOME="$d" LIMA_HOME="$d/vm" perl -e 'alarm 90; exec @ARGV' "$d/lima/bin/limactl" "$@"; }
log() { echo "##### log $1"; sudo cat "$d/server.log" | tail -150; }
said=$(sudo sh scripts/setup/server.sh "$(command -v node)"); echo "$said"
most 720 env HOUSEHOLD=1 node scripts/stage4/own-account.ts "$(sed -n 's/.*Set-up code: //p' <<<"$said")"; echo "checks ended with $?"
log first
ps aux | grep -i "[l]ima\|[s]sh "
echo "##### inside"
lima shell --workdir / fenir-household sudo sh -c 'nft list ruleset; systemctl list-units "fenir*"; journalctl -n 60 --no-pager; ip a; ls -la /usr/local/sbin /var/lib/fenir-home; cat /proc/meminfo | head -3' </dev/null
echo "ended with $?"
echo "##### the line by hand, 40 s, first as it is and then without the state"
sudo launchctl bootout system/dev.fenir.server; sleep 20; ps aux | grep -i "[l]ima"
lima start --tty=false fenir-household 2>&1 | tail -5
(sleep 40) | lima shell --workdir / fenir-household sudo sh -x /usr/local/sbin/fenir-household | head -c 300 | xxd | head; echo
lima stop -f fenir-household 2>&1 | tail -2
lima start --tty=false fenir-household 2>&1 | tail -5
lima shell --workdir / fenir-household sudo sed -i 's/tcp sport 22 ct state established accept/tcp sport 22 accept/' /usr/local/sbin/fenir-household </dev/null
(sleep 40) | lima shell --workdir / fenir-household sudo sh -x /usr/local/sbin/fenir-household | head -c 300 | xxd | head; echo
lima stop -f fenir-household 2>&1 | tail -2
sudo launchctl bootstrap system /Library/LaunchDaemons/dev.fenir.server.plist; sleep 5
echo "##### with the changed rule"; most 260 node scripts/trial/after.ts changed
log last
