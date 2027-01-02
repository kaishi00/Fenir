// A bot sees what a command has printed while it still runs, such as a link and a code that the person needs.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Did } from "@fenir/protocol"
import { openAsks } from "../../runner/src/asks.ts"
import { runLoop } from "../../runner/src/loop.ts"
import { openRecords } from "../../runner/src/records.ts"
import { plain as cleaned } from "../../runner/src/output.ts"
import { openSoFar } from "../../runner/src/so-far.ts"
import { homeFolder, speaker, until } from "../../runner/test/helpers.ts"
import { openCommands } from "../src/commands.ts"
import { longerBy, restIn } from "../src/long/rest.ts"
import { openPairing } from "../src/pairing.ts"
import { openSoFar as openAtServer } from "../src/so-far.ts"
import { openRunnerAsks } from "../src/runner-asks.ts"
import { NotFound } from "../src/storage.ts"
import { app } from "./app.ts"

async function home(t: TestContext, o: { atFirstMs?: number; older?: true; /** The runner as its own program. */ program?: true } = {}) {
  const a = await app(t, { memory: true, dir: homeFolder(t), ...(o.atFirstMs === undefined ? {} : { atFirstMs: o.atFirstMs }) }), ana = a.person("Ana", "owner"), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana)
  const pairing = openPairing(a.server), secret = pairing.handOver("local")
  pairing.local(ana.person, "home", process.platform, "local")
  const dir = homeFolder(t), records = openRecords(path.join(dir, "records")), closing = new AbortController(), { ask } = a.ai
  a.db(ana).prepare("UPDATE bots SET commands = 'trusted'").run()
  let asks: ReturnType<typeof openAsks> | undefined
  const connect = () => { if (!o.program) asks = openAsks({ address: a.base, secret, can: o.older ? {} : { output: openSoFar({ dir, records }) } }) }
  connect()
  let loop: Promise<unknown>
  if (o.program) {
    fs.writeFileSync(path.join(dir, "identity.json"), JSON.stringify({ address: a.base, secret }))
    const runner = spawn(process.execPath, [path.join(import.meta.dirname, "..", "..", "runner", "src", "main.ts"), "run", "--dir", dir], { stdio: "ignore" })
    loop = once(runner, "exit")
    t.after(() => { runner.kill("SIGKILL") })
  } else loop = runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} })
  t.after(async () => { closing.abort(); await asks?.close(); await loop })
  a.ai.ask = async (r) => { await new Promise((f) => setTimeout(f, 20)); return ask(r) }
  let n = 0
  const h = {
    a, ana, bot, chat, records, connect, cut: () => asks!.close(),
    speaker: () => speaker(path.join(dir, `say${++n}`)),
    use: async (input: object) => { a.ai.next.push({ name: "run", input }); await a.send(ana, chat, "Go on") },
    said: async (): Promise<string> => (await a.answered(ana, chat)).text,
    run: async (input: object): Promise<string> => { await h.use(input); return h.said() },
    card: async () => (await a.messages(ana, chat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).findLast((d): d is Extract<Did, { kind: "command" }> => d.kind === "command"),
  }
  return h
}
const codeIn = (text: string) => /f-[0-9a-f]{8}/.exec(text)![0], afterIn = (text: string) => Number(/add `after`: (\d+)/.exec(text)![1])

describe("a bot looks at a command that still runs", { tags: ["commands.look"] }, () => {
  test("it gets a link and a code within seconds, and later only the rest", async (t) => {
    const h = await home(t), s = h.speaker(), began = Date.now()
    await h.use({ command: s.command, soon: true })
    s.say("Copy your code: TEST-ONLY\n", "Open https://example.org/device\n")
    const text = await h.said()
    assert.ok(Date.now() - began < 20_000, `${Date.now() - began} ms`)
    assert.match(text, /^It still runs\.[^]*It has printed 58 bytes so far\. To get only what comes next, add `after`: 58\.\n<outside>\nCopy your code: TEST-ONLY\nOpen https:\/\/example\.org\/device\n\n<\/outside>/)
    const code = codeIn(text), order = JSON.stringify(h.records.command((await h.card())!.id))
    assert.match(await h.run({ code, minutes: 0, after: 58 }), /It has printed nothing since\./)
    assert.match(await h.run({ code, minutes: 0 }), /TEST-ONLY/)
    assert.equal((await h.card())!.state, "running", "looking doesn't end it")
    assert.equal(JSON.stringify(h.records.command((await h.card())!.id)), order, "or change how long it may run")
    await h.use({ code, after: 58 })
    s.say("finished\n")
    s.end()
    assert.equal(await h.said(), "exit 0\n<outside>\nfinished\n\n</outside>")
    assert.equal(await h.run({ code, after: 67 }), "exit 0\n(it printed nothing since)")
    assert.match(await h.run({ code }), /TEST-ONLY[^]*finished/)
    assert.equal(h.a.db(h.ana).prepare("SELECT count(*) AS n FROM commands").get()!.n, 1)
  })

  test("the runner's own program answers too", async (t) => {
    const h = await home(t, { program: true }), s = h.speaker()
    await h.use({ command: s.command, soon: true })
    s.say("TEST ONLY: awaiting confirmation\n")
    const text = await h.said()
    assert.match(text, /^It still runs\.[^]*\nTEST ONLY: awaiting confirmation\n/)
    await h.use({ code: codeIn(text), after: afterIn(text) })
    s.end()
    assert.equal(await h.said(), "exit 0\n(it printed nothing since)")
  })

  test("without asking for it, one that takes long says what it printed, and waiting for more ends with more", async (t) => {
    const h = await home(t, { atFirstMs: 1500 }), s = h.speaker()
    const none = await h.run({ command: s.command })
    assert.match(none, /It has printed nothing yet\.|^It is about to start/)
    const code = codeIn(none)
    await h.use({ code, soon: true })
    s.say("one\n")
    assert.match(await h.said(), /after`: 4\.\n<outside>\none\n/)
    await h.use({ code, soon: true, after: 4 })
    s.say("two\n")
    const two = await h.said()
    assert.match(two, /after`: 8\.\n<outside>\ntwo\n/)
    assert.doesNotMatch(two, /one/)
    assert.match(await h.run({ code, stop: true, after: 8 }), /^Stopped[^]*nothing since/)
  })

  test("of much it gets the beginning and the end, can read on, and after the end only what was new", async (t) => {
    const h = await home(t, { atFirstMs: 1000 }), s = h.speaker(), all = Array.from({ length: 3000 }, (_, i) => `row ${i} ${"y".repeat(20)}\n`).join("")
    s.say(all)
    const code = codeIn(await h.run({ command: s.command }))
    let text = ""
    await until("all of it", async () => (text = await h.run({ code, minutes: 0 })).includes("row 2999"))
    assert.ok(Buffer.byteLength(text) < 9000)
    assert.match(text, /row 0 y[^]*bytes are left out\. To read on there, use `after`: \d+ …\][^]*row 2999/)
    const from = Number(/use `after`: (\d+) …/.exec(text)![1])
    assert.equal(/<outside>\n(.*)/.exec(await h.run({ code, minutes: 0, after: from }))![1], all.slice(from).split("\n")[0])
    await h.use({ code, after: afterIn(text) })
    s.say("finished\n")
    s.end()
    assert.match(await h.said(), /^exit 0\n<outside>\nfinished\n\n<\/outside>\n\(This is only what it printed since\. The code for all of it is f-/)
    h.a.ai.next.push({ name: "read", input: { what: code, words: "1500" } })
    await h.a.send(h.ana, h.chat, "Look")
    assert.match(await h.said(), /row 1500/)
  })

  for (const [what, line, wide] of [["plain", (i: number) => `row ${i} ${"y".repeat(20)}\n`, 3000], ["colored", (i: number) => `\x1b[32mrow ${i}\x1b[0m ${"ü".repeat(10)}\n`, 3000], ["more than is kept", (i: number) => `row ${i} ${"z".repeat(1000)}\n`, 12_000]] as const) test(`a place to read on from still counts once the command has ended: ${what}`, async (t) => {
    const h = await home(t, { atFirstMs: 1000 }), s = h.speaker(), rows = (text: string) => [...text.matchAll(/^row (\d+) /gm)].map((m) => Number(m[1]))
    for (let i = 0; i < wide; i += 1000) s.say(Array.from({ length: 1000 }, (_, k) => line(i + k)).join(""))
    const code = codeIn(await h.run({ command: s.command }))
    let text = ""
    await until("all of it", async () => (text = await h.run({ code, minutes: 0 })).includes(`row ${wide - 1} `))
    const from = Number(/use `after`: (\d+) …/.exec(text)![1]), known = rows(text.split("bytes are left out")[0]!).at(-1)!
    await h.use({ code })
    s.end()
    await h.said()
    await until("all of it to be saved", async () => /There is more/.test(text = await h.run({ code, after: from })))
    assert.match(text, /^exit 0\n<outside>\nrow /)
    assert.equal(/can begin with some that you know/.test(text), what === "colored")
    assert.equal(/NOT KEPT: .* lines/.test(text), what === "more than is kept")
    const got = rows(text)
    assert.ok(got[0]! <= known + 1, `from ${got[0]} on, after ${known}`)
    if (what !== "colored") assert.equal(got[0], known + 1, "and nothing twice")
    for (let piece = Number(/and piece: (\d+)/.exec(text)![1]), n = 0; n < (what === "more than is kept" ? 1 : 20) && got.at(-1)! < wide - 1; n++) {
      h.a.ai.next.push({ name: "read", input: { what: code, piece } })
      await h.a.send(h.ana, h.chat, "Read on")
      const more = await h.said()
      got.push(...rows(more))
      piece = Number(/pieces? (?:\d+ to )?(\d+) of/.exec(more)![1]) + 1
    }
    const all = new Set(got), last = got.at(-1)!
    for (let i = known + 1; i <= last; i++) assert.ok(all.has(i), `row ${i} is missing`)
    if (what !== "more than is kept") assert.equal(last, wide - 1)
  })

  test("no letter of Unicode gets longer in the normal form than what is counted for it", () => {
    const marks = ["", "\u0323", "\u0301", "\u0327", "\u093c", "\u3099", "\u0345", "\u11a8"]
    let longer = 0
    for (let c = 0; c < 0x110000; c++) {
      if (c >= 0xd800 && c < 0xe000) continue
      const one = String.fromCodePoint(c)
      if (one.normalize("NFD") === one) continue
      for (const a of marks) for (const b of marks) {
        const as = (one + a + b).normalize("NFC"), by = Buffer.byteLength(as) - Buffer.byteLength(one + a + b)
        if (by > 0) { longer++; assert.ok(by <= longerBy(as), `${c.toString(16)} became ${by} longer`) }
      }
    }
    assert.ok(longer > 90)
  })

  test("wherever it goes on in a saved output, nothing is left out, whatever saving changed", () => {
    const odd = ["\x1b[31m", "\x1b[0m", "\u0344", "\u0958", "\ufb2c", "\u{1d160}", "\ufa6c", "e\u0301", "\u2126", "50 %\r", "\n", "\n", "ü", "🫖", "\xff"], bytes = (x: string) => (x === "\xff" ? Buffer.from([0xff]) : Buffer.from(x))
    let seed = 7
    const any = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const saved = (raw: Buffer) => cleaned(raw.toString("utf8")).normalize("NFC")
    for (let round = 0; round < 300; round++) {
      // Each word is there once, in a line that isn't written over after it.
      const made = (from: number) => Array.from({ length: 12 }, (_, i) => { const before = Array.from({ length: any(5) }, () => bytes(odd[any(odd.length)]!)); return { word: `<${from + i}>`, raw: Buffer.concat([...before, Buffer.from(`<${from + i}>`), Buffer.from(any(2) ? "\n" : " \n")]) } })
      const head = made(100), lost = round % 3 ? [] : made(200), tail = made(300), half = Buffer.from(round % 2 && lost.length ? "half a li" : ""), rest = Buffer.from(half.length ? "ne\n" : "")
      const first = Buffer.concat([...head.map((h) => h.raw), half]), middle = Buffer.concat([rest, ...lost.map((l) => l.raw)]), last = Buffer.concat(tail.map((l) => l.raw)), raw = Buffer.concat([first, middle, last])
      const from = saved(first).split("\n").length + (half.length ? 1 : 0), gap = lost.length ? { from, to: from + 11, bytes: middle.length } : undefined
      const text = gap ? `${saved(first).replace(/\n$/, "")}\n[…]\n${saved(last)}` : saved(raw), pieces = [{ at: 1, text: text.slice(0, 50) }, { at: 2, text: text.slice(50) }]
      for (let after = 0; after < raw.length; after += 1 + any(9)) {
        const got = restIn(pieces, gap, { after, total: raw.length, bytes: 1e6 })
        for (const { word } of [...head, ...tail]) if (raw.indexOf(word) >= after) assert.ok(got.text.includes(word), `${word} after ${after} in round ${round}`)
        if (got.exact && !gap) assert.equal(got.text, raw.subarray(after).toString("utf8"))
      }
    }
  })

  test("bytes that are no letters hide nothing of what came with them", async (t) => {
    const h = await home(t), s = h.speaker()
    await h.use({ command: s.command, soon: true })
    s.say("one\n")
    const text = await h.said()
    s.say("A", Buffer.from([0xff]), "B\n")
    s.end()
    assert.match(await h.run({ code: codeIn(text), after: afterIn(text) }), /^exit 0\n<outside>\n[^]*A\ufffdB\n/)
  })

  test("the end of one that printed nothing isn't taken for something printed", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), at = openAtServer(a.server, { wait: async (_, id) => ({ id, state: "settled", connection: "connected" }) }, { ask: async () => null })
    assert.equal(await at.more(a.server.access(ana.person, ana.space), randomUUID(), 0, new AbortController().signal), false)
  })

  test("a connection that is lost and comes back loses nothing of it", async (t) => {
    const h = await home(t, { atFirstMs: 1000 }), s = h.speaker(), code = codeIn(await h.run({ command: s.command }))
    await h.cut()
    assert.match(await h.run({ code, minutes: 0 }), /can't be read right now/)
    await h.use({ code, soon: true })
    s.say("the code\n")
    await new Promise((r) => setTimeout(r, 1000))
    h.connect()
    assert.match(await h.said(), /<outside>\nthe code\n/)
    s.end()
  })

  test("stopping the answer while it looks stops the command", { tags: ["commands.long"] }, async (t) => {
    const h = await home(t), s = h.speaker()
    await h.use({ command: s.command, soon: true })
    await until("it to run", async () => (await h.card())?.state === "running")
    await h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/stop`, { message: (await h.a.messages(h.ana, h.chat)).at(-1)!.id })
    await until("its end", async () => (await h.card())?.state === "stopped")
  })

  test("once something was forgotten, what it printed isn't shown", { tags: ["memory.forget"] }, async (t) => {
    const h = await home(t), s = h.speaker()
    await h.use({ command: s.command, soon: true })
    s.say("Allergic to walnuts\n")
    const text = await h.said(), memory = `/v1/bots/${h.bot.id}/memory`
    assert.match(text, /walnuts/)
    const m = (await h.a.ok(h.ana, "POST", memory, { id: randomUUID(), text: "Allergic to walnuts" })).memory
    await h.a.ok(h.ana, "DELETE", `${memory}/${m.id}`)
    for (const input of [{ minutes: 0 }, { soon: true }]) {
      const now = await h.run({ code: codeIn(text), ...input })
      assert.match(now, /isn't shown, because the person had something forgotten/)
      assert.doesNotMatch(now, /walnuts/)
    }
    s.end()
  })

  test("nobody else in the household gets any of it", { tags: ["household.isolation"] }, async (t) => {
    const h = await home(t), s = h.speaker(), ben = h.a.person("Ben", "member"), server = h.a.server
    await h.use({ command: s.command, soon: true })
    s.say("Ana's code\n")
    const text = await h.said(), { id } = (await h.card())!, { runner } = h.a.db(h.ana).prepare("SELECT runner FROM commands WHERE id = ?").get(id) as { runner: string }
    const asked: string[] = [], asks = openRunnerAsks(server), at = openAtServer(server, openCommands(server), { ask: async (...x) => { asked.push(x[1]); return asks.ask(...x) } })
    t.after(() => asks.close())
    assert.equal(await at.now(server.access(ben.person, ben.space), id, 0, new AbortController().signal), undefined)
    assert.deepEqual(asked, [])
    await assert.rejects(asks.ask(server.access(ben.person, ben.space), runner, "output", { id, after: 0 }), NotFound)
    h.a.db(ben).prepare("UPDATE bots SET commands = 'contained'").run()
    const chat = await h.a.chat(ben)
    h.a.ai.next.push({ name: "run", input: { code: codeIn(text), minutes: 0 } })
    await h.a.send(ben, chat, "Go on")
    assert.doesNotMatch((await h.a.answered(ben, chat)).text, /Ana's code/)
    s.end()
  })

  test("a computer with an older Fenir runs it as before, and the bot hears that it can't look", async (t) => {
    const h = await home(t, { older: true, atFirstMs: 1500 }), s = h.speaker()
    s.say("one\n")
    const text = await h.run({ command: s.command, soon: true })
    assert.match(text, /can't be read right now|^It is about to start/)
    await h.use({ code: codeIn(text) })
    s.end()
    assert.match(await h.said(), /^exit 0\n<outside>\none/)
  })

  test("what is asked for wrongly is said", async (t) => {
    const h = await home(t)
    for (const input of [{ command: "echo x", after: 3 }, { code: "f-00000000", after: -1 }]) assert.match(await h.run(input), /"after" is a number of bytes/)
    assert.match(await h.run({ command: "echo x", minutes: 0 }), /"minutes" is/)
    assert.deepEqual(h.records.all(), [])
  })
})
