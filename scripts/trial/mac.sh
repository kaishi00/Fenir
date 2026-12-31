d="/Library/Application Support/Fenir"
most() { perl -e 'alarm shift; exec @ARGV' "$@"; }
said=$(sudo sh scripts/setup/server.sh "$(command -v node)"); echo "$said"
most 1300 env HOUSEHOLD=1 node scripts/stage4/own-account.ts "$(sed -n 's/.*Set-up code: //p' <<<"$said")"; code=$?; echo "##### checks ended with $code"
most 260 node scripts/trial/after.ts same
echo "##### a restart of the server"; sudo launchctl kickstart -k system/dev.fenir.server; sleep 5; most 260 node scripts/trial/after.ts restarted
echo "##### an update"; sudo sh scripts/setup/server.sh "$(command -v node)"; most 600 node scripts/trial/after.ts updated
sudo launchctl bootout system/dev.fenir.server; sleep 25; echo "##### left over:"; ps aux | grep -i "[l]imactl"
echo "##### log"; sudo cat "$d/server.log" | grep -v "MiB\|Get:\|Unpacking\|Setting up\|Selecting\|Preparing\|gvproxy" | tail -120
exit $code
