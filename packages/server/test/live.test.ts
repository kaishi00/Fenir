// The checks for real computers, tried here with processes in place of computers.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { Broken, chatgpt, goesOff, offShows, outOfReach, type Live } from "../../../scripts/stage1/live.ts"
import { save } from "../../../scripts/stage1/results.ts"
import { folder } from "../../runner/test/helpers.ts"
import { rig } from "./rig.ts"

/** `act` plays the person, each time they are told something. */
type Rig = Awaited<ReturnType<typeof rig>>
async function live(t: TestContext, act: (r: Rig, line: string) => Promise<unknown>, seconds = 60): Promise<Live> {
  const r = await rig(t)
  t.after(() => { if (!t.passed) t.diagnostic(r.log()) }) // what the server and the runner said
  await r.startRunner()
  return { api: r.api, space: r.space, runner: { id: r.runner, platform: process.platform }, watchMs: 3000, patience: 3, seconds, tell: (line) => void act(r, line), ask: async () => "" }
}

async function crash(r: Rig, line: string): Promise<void> {
  if (/^(Pull|Restart)/.test(line)) {
    for (const id of fs.readdirSync(r.records).filter((f) => fs.existsSync(path.join(r.record(f), "holder.pid")))) await r.killHolder(id)
    await r.killRunner()
  } else if (/away/.test(line)) await r.startRunner()
}

describe("checks by hand", { concurrency: 2 }, () => {
  test("a restart", async (t) => {
    const l = await live(t, async (r, line) => { if (/^Restart/.test(line)) await r.shutRunner(); else if (/away/.test(line)) await r.startRunner() })
    assert.equal(await goesOff(l, "restart"), "unknown before it was back, ran once, never again")
  })
  test("a power cut", async (t) => {
    const l = await live(t, crash)
    assert.equal(await goesOff(l, "power"), "waiting while away, then unknown, ran once, never again")
  })
  test("a restart that isn't confirmed is said", async (t) => {
    const l = await live(t, crash)
    assert.equal(await goesOff(l, "restart"), "its shutdown wasn't confirmed, so waiting while away, then unknown, ran once, never again")
  })
  test("a command that wasn't waiting while its computer was away counts against that", async (t) => {
    const l = await live(t, crash), api = l.api
    l.api = async (method, at, body) => {
      const v = await api(method, at, body)
      return v.state === "running" && v.connection === "disconnected" ? { ...v, state: "settled", outcome: { kind: "unknown" } } : v
    }
    const e = await goesOff(l, "power").catch((e) => e)
    assert.ok(e instanceof Broken, String(e))
    assert.deepEqual(offShows(`failed: ${e.message}`), ["work.recover.no-redispatch", "work.disconnect.waits"])
  })
  test("a check that fails stops its command and keeps folders out of its result", async (t) => {
    const lines: string[] = [], l = await live(t, async () => {}, 1)
    l.tell = (line) => lines.push(line)
    const api = l.api, stopped: string[] = []
    l.api = async (method, at, body) => {
      if (at.endsWith("/stop")) stopped.push(at)
      const v = await api(method, at, body)
      if (method === "POST" && !at.endsWith("/stop")) await new Promise((go) => setTimeout(go, 3000)) // on a busy computer it is over before the first look
      return v.state === "settled" ? { ...v, outcome: { kind: "refused", why: "no /home/ana" } } : v
    }
    await assert.rejects(outOfReach(l, "network"), (e) => e instanceof Broken && e.message === "The command's outcome is refused")
    assert.equal(stopped.length, 1)
    assert.ok(lines.some((line) => line.includes("/home/ana")))
  })
  test("a sleep that never came shows nothing, for or against", async (t) => {
    const l = await live(t, async () => {}, 1)
    await assert.rejects(outOfReach(l, "sleep"), (e) => !(e instanceof Broken) && /never away/.test((e as Error).message))
  })
  test("a sleep", async (t) => {
    const l = await live(t, async (r) => { r.cut(); setTimeout(() => r.mend(), 15_000) }, 12)
    assert.equal(await outOfReach(l, "sleep"), "finished, and its result arrived after the computer was out of reach")
  })
})

test("the ChatGPT check signs in twice and out in between", async () => {
  const said: string[] = []
  let signedIn = false, revoked = true, lists = 0
  const api = async (method: string, at: string, body?: any) => {
    said.push(`${method} ${at}${body?.model ? ` ${body.model}` : ""}`)
    if (at.endsWith("/finish")) signedIn = true
    if (method === "DELETE") { signedIn = false; return { revoked } }
    return { signedIn, url: "https://example.com", usedTool: true, models: at.endsWith("/models") && ++lists > 1 ? [{ id: "m2" }] : [{ id: "m1" }, { id: "m2" }] }
  }
  const l: Live = { api, space: "s", runner: { id: "r", platform: "linux" }, tell() {}, ask: async () => " http://127.0.0.1:1455/x " }
  assert.match(await chatgpt(l), /from a computer and from a phone, m1 answered.*ended it at ChatGPT too/)
  assert.equal(said.filter((s) => s.startsWith("DELETE")).length, 1)
  // The same model both times, also when the plan's list has changed in between.
  assert.deepEqual(said.filter((s) => s.includes("/check")), ["POST /v1/chatgpt/check m1", "POST /v1/chatgpt/check m1"])

  // Signed out both times although ChatGPT couldn't be told, and nothing sent after the browser finished by itself.
  signedIn = true
  revoked = false
  said.length = 0
  l.ask = async () => { signedIn = true; return "http://127.0.0.1:1455/x" }
  assert.match(await chatgpt(l, "m"), /couldn't be told/)
  assert.equal(said.filter((s) => s.startsWith("DELETE")).length, 2)
  assert.ok(!said.some((s) => s.endsWith("/finish")))

  // The browser can also finish just before the pasted address arrives.
  l.ask = async () => "http://127.0.0.1:1455/x"
  let first = true
  l.api = async (method, at) => {
    if (!at.endsWith("/finish")) return api(method, at)
    signedIn = first
    throw new Error("No sign-in is running")
  }
  assert.match(await chatgpt(l, "m"), /answered/)
  first = false
  await assert.rejects(chatgpt(l, "m"), /No sign-in is running/)
})

test("a new result replaces the old one for the same check, and the rest of the page stays", (t) => {
  const file = path.join(folder(t), "results.md")
  const row = { system: "Mac", part: "By hand", check: "a | b", result: "failed", when: "2026-12-29" }
  save(file, [row, { ...row, system: "Linux" }])
  fs.appendFileSync(file, "\nA note.\n")
  save(file, [{ ...row, result: "passed" }])
  const text = fs.readFileSync(file, "utf8")
  assert.deepEqual(text.split("\n").filter((l) => /^\| (Mac|Linux)/.test(l)), ["| Linux | By hand | a \\| b | failed | 2026-12-29 |", "| Mac | By hand | a \\| b | passed | 2026-12-29 |"])
  assert.match(text, /\nA note\.\n$/)
})
