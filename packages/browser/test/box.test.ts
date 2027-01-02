// What a page or Chromium itself could try from inside the box. Each has a
// control that gets through without it, so that a broken test can't pass.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import dgram from "node:dgram"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { setTimeout as pause } from "node:timers/promises"
import { chromium } from "playwright-core"
import { NoBrowser } from "../src/index.ts"
import { startChromium } from "../src/box.ts"
import { folder, lan, linux, person, site } from "./rig.ts"

const real = { skip: !linux, timeout: 120_000, tags: ["browser.box"] }

describe("the box", real, () => {
  test("a page reaches nothing in the home", async (t) => {
    const home = await site(t, (_, r) => { r.setHeader("access-control-allow-origin", "*"); r.end("HOME") }, "0.0.0.0")
    const udp = dgram.createSocket("udp4"), heard: string[] = []
    udp.on("message", () => heard.push("udp")); udp.bind(0, "0.0.0.0"); await once(udp, "listening")
    t.after(() => udp.close())
    const at = `${lan}:${udp.address().port}`
    const trap = `<h1>Trap</h1><script>
      for (const h of ["${lan}", "127.0.0.1", "localhost", "home.test"]) {
        const u = h + ":${home.port}/"
        fetch("http://" + u + "fetch", { mode: "no-cors" }).catch(() => {}); try { new WebSocket("ws://" + u + "socket") } catch {}
        new Image().src = "http://" + u + "image"; const f = document.createElement("iframe"); f.src = "http://" + u + "frame"; document.documentElement.append(f)
      }
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:${at}" }, { urls: "turn:${at}?transport=tcp", username: "a", credential: "b" }] })
      pc.createDataChannel("x"); pc.createOffer().then((o) => pc.setLocalDescription(o))
      navigator.sendBeacon("http://${lan}:${home.port}/beacon", "x"); window.open("http://${lan}:${home.port}/popup")
    </script>`
    const p = await person(t, (q, r) => { if (q.url === "/go") { r.writeHead(302, { location: `http://${lan}:${home.port}/redirect` }); r.end() } else r.end(trap) })
    let d = await p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" })
    assert.match(d.page!.text, /site\.test/)
    await pause(2500)
    for (const address of ["http://site.test/go", `http://${lan}:${home.port}/direct`, `http://127.0.0.1:${home.port}/direct`]) {
      d = await p.browsers.act("nova", "c1", { do: "read" })
      d = await p.browsers.act("nova", "c1", { do: "open", address, page: d.page!.number })
      assert.doesNotMatch(d.page?.text ?? "", /HOME/)
    }
    assert.deepEqual([home.seen, heard], [[], []])
    assert.ok(p.filter.refused.length > 5, "it was tried")

    // Without the box
    const open = await chromium.launch({ executablePath: process.env.FENIR_CHROMIUM ?? chromium.executablePath(), args: [`--host-resolver-rules=MAP home.test ${lan}`, "--disable-features=LocalNetworkAccessChecks"] })
    try {
      const page = await open.newPage()
      await page.goto(`http://127.0.0.1:${p.web.port}/`)
      await pause(2500)
    } finally { await open.close() }
    assert.ok(home.seen.length > 5, `the control reached the home ${home.seen.length} times`)
    assert.ok(heard.length > 0)
  })

  test("a program in Chromium's place sees one profile and nothing else", async (t) => {
    const dir = folder(t), other = path.join(dir, "browser", "remy"), own = path.join(dir, "browser", "nova"), programs = path.join(dir, "programs"), secret = path.join(dir, "secret")
    fs.mkdirSync(other, { recursive: true }); fs.mkdirSync(programs)
    fs.writeFileSync(path.join(other, "cookie"), "x"); fs.writeFileSync(secret, "x")
    fs.writeFileSync(path.join(programs, "chrome"), `#!/bin/sh
try() { if "$@" >/dev/null 2>&1; then echo "yes $*"; else echo "no $*"; fi; }
{ try cat ${other}/cookie; try cat ${secret}; try cat ${programs}/chrome; try ls /home; try ls /root; try ls ${process.env.HOME}; try cat /etc/passwd; try kill -0 ${process.pid}; try touch ${programs}/new; try touch /usr/new; try test -S /run/way-out; touch ${own}/tabs.json; echo "interfaces $(ls /proc/sys/net/ipv4/conf | tr '\\n' ' ')"; } > ${own}/data/found
`, { mode: 0o755 })
    const p = await person(t, {})
    await assert.rejects(startChromium({ ...p.place, wayOut: p.filter.at }, own, { program: path.join(programs, "chrome") }), NoBrowser)
    const said = fs.readFileSync(path.join(own, "data", "found"), "utf8").trim().split("\n")
    assert.deepEqual(said.filter((l) => l.startsWith("yes")), [`yes cat ${programs}/chrome`, "yes test -S /run/way-out"])
    assert.equal(said.filter((l) => l.startsWith("no")).length, 9)
    assert.equal(fs.existsSync(path.join(own, "tabs.json")), false, "what it writes beside its two folders stays in the box")
    assert.equal(said.at(-1), "interfaces all default lo")
  })
})

describe("without the isolation there is no browser", { skip: !linux, tags: ["browser.box"] }, () => {
  test("the household environment says why", async (t) => {
    const p = await person(t, {}, { place: { check: async () => "This computer can't keep people apart." } })
    await assert.rejects(p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" }), { message: "This computer can't keep people apart." })
    assert.deepEqual(p.browsers.running(), [])
  })
  test("the filter isn't there", async (t) => {
    const p = await person(t, {}, { place: { wayOut: "/nowhere/way-out" } })
    await assert.rejects(p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" }), /filter that keeps the home network closed isn't running/)
    assert.deepEqual(p.web.seen, [])
  })
  test("the filter ended and left its socket", async (t) => {
    const p = await person(t, {})
    const left = path.join(p.dir, "left")
    spawnSync(process.execPath, ["-e", `require("net").createServer().listen(${JSON.stringify(left)},()=>process.kill(process.pid,"SIGKILL"))`], { stdio: "ignore", timeout: 10_000 })
    assert.ok(fs.existsSync(left))
    p.place.wayOut = left
    await assert.rejects(p.open().act("nova", "c1", { do: "open", address: "http://site.test/" }), /isn't running/)
  })
  test("Chromium isn't there", async (t) => {
    const p = await person(t, {}, { program: "/nowhere/chrome" })
    await assert.rejects(p.browsers.act("nova", "c1", { do: "open", address: "http://site.test/" }), /isn't installed/)
  })
})
