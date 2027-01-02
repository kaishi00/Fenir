// The firewall rules that let the home in, and are taken back.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { folder } from "../../runner/test/helpers.ts"

test("the firewall lets in only addresses that homes have, and closing takes back all that opening did", { skip: process.platform !== "linux" }, (t) => {
  const dir = folder(t), list = path.join(dir, "rules"), script = path.join(import.meta.dirname, "../../../scripts/setup/firewall.sh")
  // Stand-ins that keep the rules in a file, as the real ones do.
  const program = (name: string, text: string) => fs.writeFileSync(path.join(dir, name), `#!/bin/sh\nset -eu\nlist=${list}\n${text}`, { mode: 0o755 })
  program("ufw", `case "$*" in
  status) echo "Status: active" ;;
  "allow "*::*) echo "ERROR: IPv6 support not enabled" >&2; exit 1 ;;
  "allow "*) echo "ufw \${*% comment Fenir}" >> "$list" ;;
  "delete allow "*) shift; grep -Fxq "ufw $*" "$list"; grep -Fxv "ufw $*" "$list" > "$list.new" || true; mv "$list.new" "$list" ;;
  *) exit 1 ;;
esac`)
  program("firewall-cmd", `all="$*" rule="\${*#*rich-rule=}"
all="\${all% --*-rich-rule=*} $rule"
case "$*" in
  --state) ;; # never --reload, which would end what someone let in only for now
  --get-default-zone) echo public ;;
  --get-active-zones) printf 'home (default)\\n  interfaces: eth0\\n' ;;
  "--permanent --get-zones") echo "home public work" ;;
  *--query-rich-rule=*) grep -Fxq -- "$all" "$list" ;;
  *--add-rich-rule=*) echo "$all" >> "$list" ;;
  *--remove-rich-rule=*) grep -Fxv -- "$all" "$list" > "$list.new" || true; mv "$list.new" "$list" ;;
  *) exit 1 ;;
esac`)
  fs.writeFileSync(list, "ufw allow proto tcp from any to any port 22\n")
  const run = (does: string) => { execFileSync("/bin/sh", [script, does, "/opt/fenir/node"], { env: { PATH: `${dir}:${process.env.PATH}` } }); return fs.readFileSync(list, "utf8").trim().split("\n") }
  const open = run("open").slice(1)
  assert.equal(open.length, 9 + 2 * 2 * 15) // without IPv6 in the first, and in the second for now and for later
  for (const rule of open) assert.match(rule, /(10\.0\.0\.0\/8|172\.16\.0\.0\/12|192\.168\.0\.0\/16|fe80::\/10|fc00::\/7)/)
  assert.deepEqual(run("close"), ["ufw allow proto tcp from any to any port 22"])
})
