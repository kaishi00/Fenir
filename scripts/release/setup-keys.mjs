// Makes the keys that Fenir's releases are signed with, and gives GitHub the one it signs with.
// Run it once, on your own computer:  node scripts/release/setup-keys.mjs
// Needs Node and the GitHub CLI signed in as you (gh auth login). Safe to run again: keys that are there are used again.
// It makes two. GitHub signs with the first. The second is a spare that every installed Fenir believes too, so losing the
// first one doesn't end updates. Keep a copy of the folder it names somewhere else, such as a USB stick. It never prints a private key.
import { spawnSync } from "node:child_process"
import { createPrivateKey, createPublicKey, generateKeyPairSync } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const repo = "kaishi00/fenir", place = "release", home = path.join(os.homedir(), "fenir-release-keys")

function gh(args, input) {
  const done = spawnSync("gh", args, { input, encoding: "utf8" })
  if (done.error || done.status !== 0) {
    console.error(`FAILED: gh ${args.slice(0, 2).join(" ")}: ${done.error?.message ?? done.stderr.trim()}`)
    process.exit(1)
  }
}

gh(["api", `repos/${repo}`, "--silent"])
fs.mkdirSync(home, { recursive: true, mode: 0o700 })
const [first, spare] = ["signing", "spare"].map((name) => {
  const at = path.join(home, `${name}.pem`)
  if (!fs.existsSync(at)) fs.writeFileSync(at, generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 })
  const text = fs.readFileSync(at, "utf8")
  return { text, open: createPublicKey(createPrivateKey(text)).export({ format: "der", type: "spki" }).toString("base64") }
})

// The place in GitHub that holds the key, open to main only.
gh(["api", "-X", "PUT", `repos/${repo}/environments/${place}`, "--silent", "--input", "-"], JSON.stringify({ deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } }))
const rule = spawnSync("gh", ["api", `repos/${repo}/environments/${place}/deployment-branch-policies`, "--jq", ".branch_policies[].name"], { encoding: "utf8" })
if (rule.status !== 0) { console.error(`FAILED: ${rule.stderr.trim()}`); process.exit(1) }
const open = rule.stdout.split("\n").filter(Boolean)
if (open.some((name) => name !== "main")) { console.error(`FAILED: the environment ${place} is also open to ${open.join(", ")}. Leave only main in GitHub's settings, then run this again.`); process.exit(1) }
if (!open.length) gh(["api", "-X", "POST", `repos/${repo}/environments/${place}/deployment-branch-policies`, "--silent", "-f", "name=main"])
gh(["secret", "set", "FENIR_RELEASE_KEY", "--repo", repo, "--env", place], first.text)

console.log(`Done. The private keys are in ${home}. Keep a copy of that folder somewhere else.
These public halves belong in packages/server/src/newer/release.ts, and anyone may see them:
${JSON.stringify([first.open, spare.open], undefined, 2)}`)
