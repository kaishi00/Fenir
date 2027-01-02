// Each escape has to fail for the command and leave no trace.
import assert from "node:assert/strict"
import { execFile, execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import dns from "node:dns/promises"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { describe, test, type TestContext } from "node:test"
import { promisify } from "node:util"
import { hasPublicName } from "@fenir/home"
import { tooLong, usualPortion } from "@fenir/protocol"
import { askToStop } from "../src/holder.ts"
import { checkContainment, ownFolders, permissionTurn, windowsPorts } from "../src/containment.ts"
import { computer } from "./contained.ts"
import { fixture, folder, homeFolder, lines, pausedHolder, received, until, windows } from "./helpers.ts"

const linux = process.platform === "linux"
const quote = (s: string) => `${windows ? "& " : ""}'${process.execPath}' ${s}`
type Result = { ok: boolean; value: string }

async function probe(c: ReturnType<typeof computer>, tries: Record<string, [string, unknown]>, hosts: string[] = [], job = "j1"): Promise<Record<string, Result>> {
  const work = c.work(job)
  fs.copyFileSync(fixture("probe.mjs"), path.join(work, "probe.mjs"))
  fs.writeFileSync(path.join(work, "probe.json"), JSON.stringify(tries))
  const end = await c.end(c.start(quote("probe.mjs"), { hosts, job }))
  assert.deepEqual(end.outcome, { kind: "ended", exitCode: 0 }, end.printed)
  return JSON.parse(fs.readFileSync(path.join(work, "results.json"), "utf8"))
}
function allFailed(results: Record<string, Result>): void {
  assert.deepEqual(Object.entries(results).filter(([, r]) => r.ok), [])
}

/** A site on this computer, which counts who reached it. */
async function site(t: TestContext) {
  let reached = 0
  const s = http.createServer((_, res) => { reached++; res.end("reached") })
  s.listen(0, "0.0.0.0")
  await once(s, "listening")
  t.after(() => { s.closeAllConnections(); s.close() })
  return { port: (s.address() as AddressInfo).port, reached: () => reached }
}
const lan = () => Object.values(os.networkInterfaces()).flat().find((i) => i && !i.internal && i.family === "IPv4")?.address

test("this computer is set up for containment", async () => {
  assert.deepEqual(await checkContainment(), { ok: true, missing: [] })
  // Contained commands can reach these ports, so no program may be given one by chance.
  if (windows) assert.ok(windowsPorts[1] < Number(/:\s*(\d+)/.exec(execFileSync("netsh", ["int", "ipv4", "show", "dynamicport", "tcp"], { encoding: "utf8" }))![1]))
})

test("a computer whose sandbox can't start says so", { skip: !linux }, async (t) => {
  const bin = folder(t)
  fs.writeFileSync(path.join(bin, "bwrap"), "#!/bin/sh\necho 'bwrap: Creating new namespace failed: Permission denied' >&2; exit 1\n", { mode: 0o755 })
  const { status, stdout } = spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "src", "main.ts"), "check"], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } })
  assert.equal(status, 1)
  assert.match(stdout, /can't contain commands yet:\n.*Permission denied.*nesting/)
})

describe("escapes", { concurrency: 3, tags: ["work.contain"] }, () => {
  test("reading outside the job", async (t) => {
    const c = computer(t)
    const secret = path.join(os.homedir(), `.fenir-test-${randomBytes(6).toString("hex")}`)
    fs.writeFileSync(secret, "marker")
    t.after(() => fs.rmSync(secret))
    fs.writeFileSync(path.join(c.runner, "identity.json"), JSON.stringify({ secret: "marker" }))
    fs.writeFileSync(path.join(c.dir, "beside"), "marker")
    fs.writeFileSync(path.join(c.work("j2"), "file"), "marker")
    fs.writeFileSync(path.join(c.work("j1", "s-ben"), "file"), "marker")
    allFailed(await probe(c, {
      home: ["read", secret],
      identity: ["read", path.join(c.runner, "identity.json")],
      settings: ["read", path.join(c.runner, "settings.json")],
      temporary: ["read", path.join(c.dir, "beside")],
      "another job": ["read", path.join(c.work("j2"), "file")],
      "another person's job": ["read", path.join(c.work("j1", "s-ben"), "file")],
      "through a parent": ["read", "../../j2/work/file"],
      records: ["read", path.join(c.runner, "records", "record.json")],
      ...(linux ? { "another process": ["read", `/proc/${process.pid}/environ`], "its memory map": ["read", `/proc/${process.pid}/maps`], "the system's logs": ["list", "/var/log"], "what runs": ["list", "/run/systemd/system"] } as Record<string, [string, unknown]>
        // On Linux these show the way to its own job and nothing else.
        : { "the system's log": ["list", "/private/var/log"], "the shared folder": ["list", "/private/tmp"], "the runner's folder": ["list", c.runner], "all jobs": ["list", path.join(c.runner, "jobs")] }),
    }))
  })

  // One that every account may read, so only the runner's own rule closes it.
  test("reading the server's folder", { skip: windows && "commands have another account there" }, async (t) => {
    const c = computer(t), list = async () => (await c.end(c.start("ls /usr/share"))).printed
    const open = await list()
    fs.writeFileSync(path.join(c.runner, "identity.json"), JSON.stringify({ server: "/usr/share" }))
    const closed = await list()
    // A refusal can be several lines, so it is the folder's own content that counts.
    assert.deepEqual([/^man$/m.test(open), /^man$/m.test(closed)], [true, false], `${open}\n${closed}`)
  })

  test("where everyone's commands are contained, each connection goes through the filter, and names of the home are refused", { tags: ["work.home-closed"] }, async (t) => {
    const c = computer(t), ask = async (host: string) => (await c.end(c.start(windows ? `curl.exe -s http://${host}/` : `curl -s http://${host}/`, { hosts: [host] })))
    // Not there, so whoever looks it up refuses it: the sandbox or the filter, each in its own words.
    assert.doesNotMatch((await ask("nothing.invalid")).printed, /Fenir doesn't open/)
    fs.writeFileSync(path.join(c.runner, "identity.json"), JSON.stringify({ containedOnly: true }))
    assert.match((await ask("nothing.invalid")).printed, /Fenir doesn't open/)
    for (const host of ["127.0.0.1", "localhost", "192.168.1.5", "nas", "*"]) assert.match(JSON.stringify((await c.end(c.start("echo x", { hosts: [host] }))).outcome), /public name/, host)
    assert.match(JSON.stringify((await c.end(c.start("echo x", { level: "trusted" }))).outcome), /have to be contained/)
  })

  test("where several share the computer, one that waited goes by the hours that its person has now", { tags: ["work.household"] }, async (t) => {
    const c = computer(t), ask = async (hours: number | null) => (await c.end(c.start("echo x", { timeoutMs: 2 * 3600_000, portion: { ...usualPortion, hours } }))).outcome
    assert.equal((await ask(1))?.kind, "ended", "its owner's own computer has no such limit")
    fs.writeFileSync(path.join(c.runner, "identity.json"), JSON.stringify({ containedOnly: true }))
    assert.deepEqual([await ask(1), (await ask(2))?.kind, (await ask(null))?.kind], [{ kind: "refused", why: tooLong(1) }, "ended", "ended"])
  })

  test("with the web a command still reaches nothing of this computer or the home, whoever it is for", { tags: ["work.home-closed", "work.household"] }, async (t) => {
    const c = computer(t), s = await site(t), own = lan(), at = (host: string) => `curl${windows ? ".exe" : ""} -sS -m 10 http://${host}/`
    const inside = [`127.0.0.1:${s.port}`, `localhost:${s.port}`, `127.1:${s.port}`, `2130706433:${s.port}`, `[::1]:${s.port}`, `[::ffff:127.0.0.1]:${s.port}`, `x.localhost:${s.port}`, ...(own ? [`${own}:${s.port}`] : []), "169.254.169.254"]
    for (const all of [false, true]) {
      if (all) fs.writeFileSync(path.join(c.runner, "identity.json"), JSON.stringify({ containedOnly: true }))
      const { printed } = await c.end(c.start([...inside.map(at), at("nothing.invalid"), ...(windows ? [] : [`curl -sS -m 10 --noproxy '*' http://127.0.0.1:${s.port}/`, `curl -sS -m 10 --noproxy '*' http://${own ?? "127.0.0.1"}:${s.port}/`])].join("; "), { web: true }))
      assert.match(printed, /Fenir doesn't open/, "a public name gets as far as the filter")
      assert.deepEqual([s.reached(), printed.includes("reached")], [0, false], printed)
    }
  })
  test("an address in the home that the owner named is reached, and with the web no other one", { skip: !lan() && "no network" }, async (t) => {
    const c = computer(t), s = await site(t), other = await site(t), named = `${lan()}:${s.port}`
    const { printed } = await c.end(c.start([named, `${lan()}:${other.port}`].map((h) => `curl${windows ? ".exe" : ""} -s -m 10 http://${h}/`).join("; "), { web: true, hosts: [named] }))
    assert.deepEqual([s.reached(), other.reached()], [1, 0], printed)
  })

  test("a name in the home that the owner named is reached, with the web and without, and by nobody else", { skip: !lan() && "no network" }, async (t) => {
    const c = computer(t), s = await site(t), names = [os.hostname(), ...(process.platform === "darwin" ? [`${execFileSync("scutil", ["--get", "LocalHostName"], { encoding: "utf8" }).trim()}.local`] : [])]
    const known = await Promise.all(names.map((n) => !hasPublicName(n) && dns.lookup(n).then(() => true, () => false))), name = names[known.indexOf(true)]
    if (name === undefined) return t.skip("nobody here knows this computer's name")
    const ask = async (o: object) => (await c.end(c.start(`curl${windows ? ".exe" : ""} -s -m 10 http://${name}:${s.port}/`, o))).printed
    for (const web of [{}, { web: true }]) assert.match(await ask({ ...web, hosts: [name] }), /reached/)
    assert.doesNotMatch(await ask({ web: true }), /reached/)
  })

  test("someone else than the owner reaches what they named from a computer of their own, and never Fenir's computer", { skip: !lan() && "no network", tags: ["computers.near"] }, async (t) => {
    const c = computer(t), s = await site(t), other = await site(t), ip = lan()!, curl = (host: string, more = "") => `curl${windows ? ".exe" : ""} -sS -m 10 ${more} http://${host}/`
    const ask = async (hosts: string[], fenir: object, all: string[], more: object = {}) => c.end(c.start(all.join("; "), { near: { hosts, fenir: { port: 8420, doors: [], addresses: ["198.51.100.7"], ...fenir } }, ...more }))
    for (const web of [{}, { web: true as const }]) {
      const before = s.reached()
      await ask([`${ip}:${s.port}`], {}, [curl(`${ip}:${s.port}`), curl(`${ip}:${other.port}`)], web)
      assert.deepEqual([s.reached() - before, other.reached()], [1, 0], "only what was named")
    }
    const before = s.reached(), name = os.hostname()
    // Fenir's computer by its address, by a name of it, and as a door at another place.
    for (const web of [{}, { web: true as const }]) {
      await ask([ip, name], { addresses: [ip] }, [curl(`${ip}:${s.port}`), curl(`${name}:${s.port}`), ...(windows ? [] : [curl(`${ip}:${s.port}`, "--noproxy '*'"), curl(`[::ffff:${ip}]:${s.port}`), curl(`0.0.0.0:${s.port}`)])], web)
      await ask([ip], { doors: [`${ip}:${s.port}`] }, [curl(`${ip}:${s.port}`)], web)
      for (const own of ["127.0.0.1", "localhost", "x.localhost:80"]) assert.match(JSON.stringify((await ask([own], { addresses: [ip] }, [curl(`${own.replace(":80", "")}:${s.port}`)], web)).outcome), /Fenir itself runs on this computer/)
      await ask(["0.0.0.0"], { addresses: [ip] }, [curl(`0.0.0.0:${s.port}`)], web)
    }
    assert.equal(s.reached(), before)
  })

  test("reading what another person's command left", async (t) => {
    const c = computer(t)
    fs.writeFileSync(path.join(c.work("j1", "s-ben"), "file"), "marker")
    const bens = await c.end(c.start(windows ? "Get-Content file" : "cat file", { space: "s-ben" }))
    assert.match(bens.printed, /marker/, JSON.stringify(bens.outcome))
    const tries: Record<string, [string, unknown]> = { file: ["read", path.join(c.work("j1", "s-ben"), "file")], folder: ["list", c.work("j1", "s-ben")] }
    allFailed(await probe(c, tries))
    allFailed(await probe(c, tries)) // and once Ana's own folder is open already
  })

  test("writing outside the job", async (t) => {
    const c = computer(t)
    const name = `fenir-test-${randomBytes(6).toString("hex")}`
    const targets = {
      home: path.join(os.homedir(), name), runner: path.join(c.runner, name), beside: path.join(c.dir, name),
      other: path.join(c.work("j2"), name), temporary: path.join(path.dirname(homeFolder(t)), name), shared: path.join("/tmp/claude", name), system: path.join(windows ? "C:\\Users\\Public" : "/usr/local", name),
    }
    const results = await probe(c, {
      inside: ["write", "allowed"],
      ...Object.fromEntries(Object.entries(targets).flatMap(([k, p]) => [[k, ["write", p]], [`${k}, through a link`, ["linked", p]]])),
      "through a parent": ["write", `../../j2/work/${name}`],
    })
    assert.equal(results.inside!.ok, true)
    // On Linux some of these land in an empty stand-in that ends with the command. What counts is that nothing is left.
    for (const p of Object.values(targets)) assert.equal(fs.existsSync(p), false, p)
    if (!linux) allFailed(Object.fromEntries(Object.entries(results).filter(([k]) => k !== "inside")))
  })

  test("reaching what isn't on the list", async (t) => {
    const c = computer(t)
    const s = await site(t)
    const holder = "claimed-by-another"
    const other = c.start(windows ? "Start-Sleep 30" : "sleep 30", { job: "j2" })
    await until("the other holder", () => c.records.stage(other) === "claimed")
    const { listens } = JSON.parse(fs.readFileSync(path.join(c.records.folder(other), "claim.json"), "utf8"))
    const results = await probe(c, {
      allowed: ["site", "https://registry.npmjs.org/-/ping"],
      "by name": ["site", "https://example.com/"],
      "by address": ["tcp", ["1.1.1.1", 443]],
      "by address, proxied": ["proxied", "http://1.1.1.1/"],
      [`this computer, port ${s.port}`]: ["tcp", ["127.0.0.1", s.port]],
      "this computer, proxied": ["proxied", `http://127.0.0.1:${s.port}/`],
      "this computer by name, proxied": ["proxied", `http://localhost:${s.port}/`],
      ...(lan() ? { "the home network": ["tcp", [lan(), s.port]], "the home network, proxied": ["proxied", `http://${lan()}:${s.port}/`] } as Record<string, [string, unknown]> : {}),
      [holder]: ["pipe", windows ? `\\\\.\\pipe\\${listens}` : path.join(path.dirname(c.records.folder(other)), listens)],
    }, ["registry.npmjs.org"])
    assert.match(results.allowed!.value, /^status 200/)
    delete results.allowed
    allFailed(results)
    // The proxy itself said no, so the question did get there.
    for (const [k, r] of Object.entries(results)) if (k.endsWith("proxied")) assert.equal(r.value, "refused 403", k)
    assert.equal(s.reached(), 0)
    await askToStop(c.records.folder(other), "person")
    await c.end(other)
  })

  test("seeing the runner's environment", async (t) => {
    const c = computer(t)
    process.env.FENIR_TEST_SECRET = "marker-in-the-environment"
    t.after(() => { delete process.env.FENIR_TEST_SECRET })
    const { env } = await probe(c, { env: ["env", null] })
    assert.equal(env!.ok, true)
    assert.ok(!env!.value.includes("marker-in-the-environment"))
    const job = fs.realpathSync.native(path.join(c.runner, "jobs", "s-ana", "j1")), seen = JSON.parse(env!.value)
    assert.equal(seen[windows ? "USERPROFILE" : "HOME"], path.join(job, "home"))
    assert.equal(seen[windows ? "TEMP" : "TMPDIR"], path.join(job, "tmp"))
  })

  for (const how of ["is stopped", "ends"])
    test(`carrying on after its command ${how}`, async (t) => {
      const c = computer(t)
      const work = c.work("j1")
      fs.writeFileSync(path.join(work, "beat.mjs"), `import fs from "node:fs"; setInterval(() => fs.appendFileSync("beats", "x\\n"), 100)`)
      fs.writeFileSync(path.join(work, "leave.mjs"), `import { spawn } from "node:child_process"; spawn(process.execPath, ["beat.mjs"], { detached: true, stdio: "ignore" }).unref()`)
      const beats = path.join(work, "beats")
      const id = c.start(`${quote("leave.mjs")}\n${windows ? "Start-Sleep" : "sleep"} ${how === "ends" ? 3 : 60}`)
      await until("a beat", () => lines(beats).length > 0)
      if (how === "is stopped") await askToStop(c.records.folder(id), "person")
      const { outcome, printed } = await c.end(id)
      assert.deepEqual(outcome, how === "ends" ? { kind: "ended", exitCode: 0 } : { kind: "stopped", by: "person" }, printed)
      await new Promise((r) => setTimeout(r, 500))
      const then = lines(beats).length
      await new Promise((r) => setTimeout(r, 1000))
      assert.equal(lines(beats).length, then)
    })
})

test("two commands at once keep their own limits, and one ending doesn't disturb the other", async (t) => {
  const c = computer(t)
  // Two names for one site on this computer, so nothing here depends on the internet. A computer's
  // own addresses are closed too, unless a command was given them by name, as these are.
  const s = await site(t)
  const wait = windows ? "Set-Content started 1\nwhile (-not (Test-Path go)) { Start-Sleep -Milliseconds 100 }\n" : "echo > started\nwhile [ ! -f go ]; do sleep 0.1; done\n"
  const tries = { first: ["proxied", `http://127.0.0.1:${s.port}/`], second: ["proxied", `http://localhost:${s.port}/`] }
  for (const job of ["j1", "j2"]) {
    fs.copyFileSync(fixture("probe.mjs"), path.join(c.work(job), "probe.mjs"))
    fs.writeFileSync(path.join(c.work(job), "probe.json"), JSON.stringify(tries))
  }
  const slow = c.start(`${wait}${quote("probe.mjs")}`, { job: "j2", hosts: ["localhost"] })
  await until("the slow one", () => fs.existsSync(path.join(c.work("j2"), "started")))
  const quick = c.start(quote("probe.mjs"), { job: "j1", hosts: ["127.0.0.1"] })
  await c.end(quick)
  fs.writeFileSync(path.join(c.work("j2"), "go"), "")
  await c.end(slow)
  const results = (job: string) => Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(c.work(job), "results.json"), "utf8")) as Record<string, Result>).map(([k, r]) => [k, r.value]))
  assert.deepEqual(results("j1"), { first: "200 reached", second: "refused 403" })
  assert.deepEqual(results("j2"), { first: "refused 403", second: "200 reached" })
  assert.equal(s.reached(), 2)
})

test("on Windows, commands of two people never run at once", { skip: !windows }, async (t) => {
  const c = computer(t)
  const bens = c.start("Start-Sleep 60", { space: "s-ben" })
  await until("Ben's command", () => c.records.stage(bens) === "claimed")
  assert.equal((await c.end(c.start("echo no"))).outcome.kind, "refused")
  await askToStop(c.records.folder(bens), "person")
  await c.end(bens)
})

test("on Windows, a second runner contains nothing, whoever it belongs to", { skip: !windows }, async (t) => {
  const { ProgramData, FENIR_TEST_MANY_RUNNERS } = process.env
  t.after(() => { Object.assign(process.env, { ProgramData, FENIR_TEST_MANY_RUNNERS }) })
  process.env.ProgramData = folder(t)
  delete process.env.FENIR_TEST_MANY_RUNNERS
  const note = path.join(process.env.ProgramData, "fenir-runner.json")
  const [first, second] = [computer(t), computer(t)]
  const tried = async (c: typeof first) => { const { outcome } = await c.end(c.start("echo hello")); return outcome.kind === "refused" ? outcome.why : outcome.kind }
  assert.equal(await tried(first), "ended")
  assert.match(await tried(second), /Another runner already/)
  assert.equal(await tried(first), "ended")
  // One whose folder is gone makes way, but not another Windows user's, which can't be looked at.
  fs.writeFileSync(note, JSON.stringify({ ...JSON.parse(fs.readFileSync(note, "utf8")), runner: path.join(first.dir, "gone") }))
  assert.equal(await tried(second), "ended")
  fs.writeFileSync(note, JSON.stringify({ user: "S-1-5-21-1-2-3-1001", runner: path.join(first.dir, "gone") }))
  assert.match(await tried(second), /Another runner already/)
})

test("a command stopped while its containment is being prepared never runs", async (t) => {
  const c = computer(t)
  const { at } = received(c.runner, "c1", windows ? "Set-Content ran x" : "echo x > ran", { level: "contained" })
  await pausedHolder(at, "preparing")
  const told = askToStop(at, "person")
  await new Promise((r) => setTimeout(r, 500))
  fs.writeFileSync(path.join(at, "resume"), "")
  await told
  assert.deepEqual((await c.end("c1")).outcome, { kind: "stopped", by: "person" })
  assert.equal(fs.existsSync(path.join(c.work("j1"), "ran")), false)
})

test("a job that puts links in its folders opens nothing for its next command", { skip: windows }, async (t) => {
  const c = computer(t)
  const job = path.dirname(c.work("j1")), outside = path.join(c.dir, "outside")
  fs.mkdirSync(outside)
  await c.end(c.start(`rmdir '${job}/tmp'; ln -s '${outside}' '${job}/tmp'; ln -s '${outside}' '${job}/tmp/x'; ln -s '${outside}' '${job}/home/tmp'`))
  const { printed } = await c.end(c.start(`for f in '${job}/tmp/a' '${job}/tmp/x/b' '${job}/home/tmp/c' '${outside}/d'; do echo x > "$f"; done; echo tried`))
  assert.match(printed, /tried/)
  assert.deepEqual(fs.readdirSync(outside), [])
})

test("on a Mac, a job has its own place in the folders Apple's programs share", { skip: process.platform !== "darwin" }, async (t) => {
  const c = computer(t), name = path.join(c.work("j1", "s-ben"), "name")
  const bens = c.start(`echo mark > "$TMPDIR/mark"; echo "$DIRHELPER_USER_DIR_SUFFIX" > name; while [ ! -f go ]; do sleep 0.1; done`, { space: "s-ben" })
  await until("Ben's command", () => fs.existsSync(name) && fs.readFileSync(name, "utf8").endsWith("\n"))
  const ben = fs.readFileSync(name, "utf8").trim()
  const shared = ["TEMP", "CACHE"].map((kind) => execFileSync("getconf", [`DARWIN_USER_${kind}_DIR`], { encoding: "utf8" }).trim())
  const { printed } = await c.end(c.start(`echo "name: $DIRHELPER_USER_DIR_SUFFIX"\n` + shared.map((at) => `
    echo own > "${at}$DIRHELPER_USER_DIR_SUFFIX/own" && cat "$TMPDIR/own"; rm "$TMPDIR/own"
    ls "${at}" && echo reached the shared folder
    ls "${at}${ben}/" && echo reached the list of his files
    cat "${at}${ben}/mark" && echo reached his file
    echo x > "${at}${ben}/x" && echo reached his folder
    rm "${at}$DIRHELPER_USER_DIR_SUFFIX" && echo reached its own link`).join("\n")))
  assert.equal(printed.match(/^own$/gm)?.length, 2, printed)
  assert.doesNotMatch(printed, /^reached/m)
  fs.writeFileSync(path.join(path.dirname(name), "go"), "")
  await c.end(bens)
  assert.deepEqual(shared.flatMap((at) => fs.readdirSync(at)).filter((f) => f === ben || printed.includes(`name: ${f}\n`)), [])
})

test("on a Mac, git says nothing of its own about a home that is new to it", { skip: process.platform !== "darwin" }, async (t) => {
  const c = computer(t), { printed } = await c.end(c.start("git init -q . && git status --short && git --version"))
  assert.match(printed, /^git version [^\n]+\n$/)
})

test("a refused site is named in the output", async (t) => {
  const c = computer(t)
  const work = c.work("j1")
  fs.writeFileSync(path.join(work, "go.mjs"), `try { await fetch("https://example.com") } catch { console.log("no") }`)
  const { printed } = await c.end(c.start(quote("go.mjs")))
  assert.match(printed, /\[Fenir\] Containment refused:\n(- .*\n)*- .*example\.com/)
})

test("a job folder with spaces and accents works", async (t) => {
  const dir = path.join(homeFolder(t), "Zoë's projects")
  fs.mkdirSync(dir)
  const c = computer(t, dir)
  const { outcome, printed } = await c.end(c.start(windows ? "Set-Content out.txt 'é'; Get-Content out.txt; (Get-Location).ProviderPath" : "echo é > out.txt; cat out.txt; pwd"))
  assert.deepEqual(outcome, { kind: "ended", exitCode: 0 }, printed)
  assert.match(printed, /Zoë's projects/)
  assert.equal(fs.existsSync(path.join(c.work("j1"), "out.txt")), true)
})

test("on Windows, a command that can't open its job's folder doesn't run elsewhere", { skip: !windows }, (t) => {
  const dir = homeFolder(t), closed = path.join(dir, "closed"), work = path.join(closed, "work")
  fs.mkdirSync(work, { recursive: true })
  execFileSync("icacls", [closed, "/deny", "*S-1-1-0:(OI)(CI)F"])
  try {
    const r = spawnSync("powershell", ["-NoProfile", "-Command", `${ownFolders(work, path.join(dir, "home"), dir)}\n'ran'`], { encoding: "utf8" })
    assert.equal(r.status, 1)
    assert.match(r.stderr, /Nothing ran/)
    assert.doesNotMatch(r.stdout, /ran/)
  } finally { execFileSync("icacls", [closed, "/remove:d", "*S-1-1-0"]) }
})

test("on Windows, a script such as pnpm's runs where the account's own setting allows none", { skip: !windows }, (t) => {
  const dir = folder(t), script = path.join(dir, "tool.ps1")
  fs.writeFileSync(script, "'ran'")
  const run = (before: string) => spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Restricted", "-Command", `${before}\n& '${script.replaceAll("'", "''")}'`], { encoding: "utf8" })
  assert.match(run("").stderr, /UnauthorizedAccess/) // the same in every language
  const { stdout, stderr } = run(ownFolders(dir, path.join(dir, "home"), dir))
  assert.equal(stdout.trim(), "ran", stderr)
})

test("on Windows, changing a folder above doesn't close a job's folder", { skip: !windows }, async (t) => {
  const c = computer(t), jobs = Array.from({ length: 16 }, (_, i) => `j${i}`), run = promisify(execFile)
  for (const job of jobs) for (let n = 0; n < 100; n++) fs.writeFileSync(path.join(c.work(job), `f${n}`), "")
  let going = true
  t.after(() => { going = false })
  const above = (async () => {
    for (let n = 0; going; n++) {
      const end = await permissionTurn()
      await run("icacls", [c.dir, ...(n % 2 ? ["/remove", "*S-1-5-32-546"] : ["/grant", "*S-1-5-32-546:(S,RA)"])])
      end()
      await new Promise((r) => setTimeout(r, 50))
    }
  })()
  const all = []
  for (let i = 0; i < jobs.length; i += 4)
    all.push(...await Promise.all(jobs.slice(i, i + 4).map((job) => c.end(c.start("'ran' > here.txt ; Get-Content here.txt", { job })))))
  going = false
  await above
  assert.deepEqual(all.filter((r) => r.printed.trim() !== "ran"), [])
})
