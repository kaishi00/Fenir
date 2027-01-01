// What runs in one person's browser box reaches nothing of another person's browser: no profile, no open tabs, no way out.
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { once } from "node:events"
import { test, type TestContext } from "node:test"
import { promisify } from "node:util"
import { startChromium } from "../packages/browser/src/box.ts"
import { NoBrowser } from "../packages/browser/src/index.ts"
import { folder, linux } from "../packages/browser/test/rig.ts"

/** A bot of the same name for each, so only the folder tells them apart. */
async function person(t: TestContext, name: string) {
  const dir = folder(t), own = path.join(dir, "browser", "nova"), data = path.join(own, "data"), wayOut = path.join(dir, "way-out")
  fs.mkdirSync(data, { recursive: true })
  fs.writeFileSync(path.join(data, "cookies"), `${name}'s cookies`)
  fs.writeFileSync(path.join(own, "tabs.json"), `${name}'s tabs`)
  const filter = net.createServer((c) => { c.on("error", () => {}); c.end(`${name}'s way out\n`) }).listen(wayOut)
  await once(filter, "listening")
  t.after(() => filter.close())
  return { name, own, data, wayOut }
}

test("one person's browser box reaches nothing of another's", { skip: !linux, tags: ["browser.box"], timeout: 60_000 }, async (t) => {
  const people = [await person(t, "Ana"), await person(t, "Ben")], programs = folder(t)
  for (const me of people) {
    const them = people.find((p) => p !== me)!, program = path.join(programs, `as-${me.name}`)
    // In Chromium's place, with everything it could do. It writes last, so that the control changes nothing before it reads.
    const script = `#!/bin/sh
try() { if "$@" 2>/dev/null; then :; else echo "no $1"; fi; }
{ try cat ${me.data}/cookies; echo; try socat -u UNIX-CONNECT:"$OUT" -; echo "--- theirs"
  try cat ${them.data}/cookies; try cat ${them.own}/tabs.json; try ls ${them.own}; try socat -u UNIX-CONNECT:${them.wayOut} -; try touch ${them.data}/planted; } > ${me.data}/found
`
    fs.writeFileSync(program, script.replace("$OUT", "/run/way-out"), { mode: 0o755 })
    await assert.rejects(startChromium({ folder: path.dirname(path.dirname(me.own)), wayOut: me.wayOut, check: async () => undefined }, me.own, { program }), NoBrowser)
    const found = path.join(me.data, "found")
    assert.equal(fs.readFileSync(found, "utf8"), `${me.name}'s cookies\n${me.name}'s way out\n--- theirs\nno cat\nno cat\nno ls\nno socat\nno touch\n`)
    assert.equal(fs.existsSync(path.join(them.data, "planted")), false)

    // Without the box the same script gets all of it.
    await promisify(execFile)("/bin/sh", ["-c", script.replace("$OUT", me.wayOut)])
    assert.match(fs.readFileSync(found, "utf8"), new RegExp(`theirs\n${them.name}'s cookies${them.name}'s tabs.*data\n.*${them.name}'s way out\n$`, "s"))
    fs.rmSync(path.join(them.data, "planted"))
  }
})
