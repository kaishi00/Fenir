// What a command has printed while it still runs, as its computer gives it.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import type { SoFar } from "@fenir/protocol"
import { CantDo } from "../src/asks.ts"
import { asks, away, letBegin } from "../src/far.ts"
import { askToStop, startHolder } from "../src/holder.ts"
import { mostAtOnce, openSoFar, soFarOf } from "../src/so-far.ts"
import { look } from "../src/ssh.ts"
import { folder, received, speaker, until } from "./helpers.ts"
import { machine, noMachine } from "./machine.ts"

const never = new AbortController().signal, part = async () => {}

describe("what a command has printed so far", { tags: ["commands.look"] }, () => {
  test("a character, a color or a line that is only half there is never torn apart or lost", () => {
    const text = Buffer.from(`Tee \x1b[32mgrün\x1b[0m ☕ \x1b]8;;https://example.org/${"x".repeat(200)}\x1b\\und\x1b]8;;\x07 🫖\n`)
    for (let cut = 0; cut <= text.length; cut++) {
      const first = soFarOf({ size: cut, from: 0, head: text.subarray(0, cut) }), rest = soFarOf({ size: text.length, from: first.bytes, head: text.subarray(first.bytes) })
      assert.equal(first.head + rest.head, "Tee grün ☕ und 🫖\n", `cut at ${cut}`)
      assert.equal(rest.bytes, text.length)
    }
  })

  test("of much, the beginning and the end come, with what is left out and where it goes on", () => {
    const text = Buffer.from(Array.from({ length: 5000 }, (_, i) => `Zeile ${i} ☕\n`).join("")), half = mostAtOnce / 2
    const of = (from: number) => soFarOf(text.length - from <= mostAtOnce ? { size: text.length, from, head: text.subarray(from) } : { size: text.length, from, head: text.subarray(from, from + half), tail: text.subarray(-half) })
    const x = of(0)
    assert.ok(x.head.startsWith("Zeile 0 ☕\n") && x.head.endsWith("☕\n") && x.tail!.startsWith("Zeile ") && x.tail!.endsWith("Zeile 4999 ☕\n"))
    assert.equal(Buffer.byteLength(x.head) + x.left!.bytes + Buffer.byteLength(x.tail!), text.length)
    // Going on there each time gives all of it, and nothing twice.
    let all = "", from = 0
    for (let y: SoFar; ; from = y.left.from) { y = of(from); all += y.head; if (!y.left) break }
    assert.equal(all, text.toString())
  })

  test("it comes while the command runs, only to who has it, and goes on where the last look ended", async (t) => {
    const dir = folder(t), s = speaker(path.join(dir, "say")), c = received(dir, "c1", s.command), doing = openSoFar({ dir, records: c.records })
    const see = (after: number, o: { wait?: true; signal?: AbortSignal; space?: string } = {}) => doing(o.space ?? "s-ana", { id: "c1", after, ...(o.wait ? { wait: true } : {}) }, { signal: o.signal ?? never, part }) as Promise<SoFar | null>
    t.after(() => askToStop(c.at, "person"))
    assert.deepEqual(await see(0), { bytes: 0, head: "" })
    startHolder(c.at)
    const first = see(0, { wait: true })
    s.say("Open https://example.org\n", "Code: AB")
    const one = (await first)!
    assert.match(one.head, /^Open https:\/\/example.org\n/)
    await until("all of it", async () => (await see(0))!.bytes === 33)
    assert.deepEqual(await see(33), { bytes: 33, head: "" })
    assert.deepEqual(await see(500), { bytes: 33, head: "" })
    const up = new AbortController(), second = see(33, { wait: true, signal: up.signal })
    up.abort()
    assert.equal(await second, null)
    for (const space of ["s-ben", ""]) await assert.rejects(see(0, { space: space || "s" }), CantDo)
    await assert.rejects(doing("s-ana", { id: "../c1", after: 0 }, { signal: never, part }), CantDo)
    assert.equal(c.records.stage("c1"), "claimed", "looking doesn't end it")
    const last = see(33, { wait: true })
    s.say("-12\n")
    assert.deepEqual(await last, { bytes: 37, head: "-12\n" })
    const none = see(37, { wait: true })
    s.end()
    assert.equal(await none, null)
    await until("its end", () => c.records.stage("c1") === "ended")
    assert.deepEqual(c.records.outcome("c1")!.outcome, { kind: "ended", exitCode: 0 })
  })

  test("the same from another machine, over a connection of its own", { skip: noMachine }, async (t) => {
    const m = await machine(t), dir = folder(t), s = speaker(path.join(dir, "say"))
    m.let((await look(dir, m.at(), never)).line!)
    const c = received(dir, "c1", s.command, { machine: m.at(), shell: "bash" }), doing = openSoFar({ dir, records: c.records })
    const server = setInterval(() => { if (away(c.at) === "ready") letBegin(c.at, asks(c.at)!) }, 50)
    t.after(() => clearInterval(server))
    const see = (after: number, wait = false) => doing("s-ana", { id: "c1", after, wait }, { signal: never, part }) as Promise<SoFar | null>
    startHolder(c.at)
    const first = see(0, true)
    s.say("Code: ☕\n")
    assert.deepEqual(await first, { bytes: 10, head: "Code: ☕\n" })
    assert.deepEqual(await see(10), { bytes: 10, head: "" })
    const big = "x".repeat(99) + "\n"
    s.say(big.repeat(200))
    await until("the rest", async () => (await see(10))!.bytes === 20_010)
    const x = (await see(10))!
    assert.equal(Buffer.byteLength(x.head) + x.left!.bytes + Buffer.byteLength(x.tail!), 20_000)
    assert.equal((await see(x.left!.from))!.head.slice(0, 100), big)
    m.cut(true)
    await assert.rejects(see(0), CantDo)
    m.back()
    const last = see(20_010, true)
    s.say("done\n")
    assert.deepEqual(await last, { bytes: 20_015, head: "done\n" })
    s.end()
    await until("its end", () => c.records.stage("c1") === "ended")
    assert.equal(c.records.outcome("c1")!.output!.bytes, 20_015)
    await until("its folder there to be gone", () => !fs.existsSync(m.folder("c1"))) // only once the result is saved here
  })
})
