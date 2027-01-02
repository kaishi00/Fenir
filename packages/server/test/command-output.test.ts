// All that a command of a chat printed: it comes after its result, and the chat's bot can read it.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Command } from "@fenir/protocol"
import { runLoop } from "../../runner/src/loop.ts"
import { openRecords } from "../../runner/src/records.ts"
import { folder, node, until, windows } from "../../runner/test/helpers.ts"
import { openCommands } from "../src/commands.ts"
import { open } from "../src/storage.ts"
import { spaceSteps } from "../src/tables.ts"
import { app } from "./app.ts"

async function home(t: TestContext) {
  const a = await app(t, { memory: true, tools: (l) => [l.tool] }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern"), chat = await a.chat(ana, bot.id)
  const { code } = await a.ok(ana, "POST", "/v1/runners/code"), { runner, secret } = await a.ok(ana, "POST", "/v1/pair", { code, name: "pc", platform: process.platform })
  const records = openRecords(path.join(folder(t), "records")), closing = new AbortController(), at = a.server.access(ana.person, ana.space)
  /** The way that a bot's tool has, beside the server's own. */
  const commands = openCommands(a.server), work: Omit<Command, "id" | "space"> = { job: "j1", command: "", shell: windows ? "powershell" : "bash", level: "trusted", hosts: [], timeoutMs: 60_000 }
  let loop: Promise<void> | undefined
  t.after(async () => { closing.abort(); await loop })
  const read = async (input: object, c = chat): Promise<string> => { a.ai.next.push({ name: "read", input }); await a.send(ana, c, "Go on"); return (await a.answered(ana, c)).text }
  return {
    a, ana, bot, chat, runner, secret, records, at, commands, read,
    queue: (command: string, c: string | null = chat) => commands.queue(at, runner, { ...work, command }, c ?? undefined),
    view: (id: string) => commands.view(at, id),
    start: () => { loop = runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} }) },
    put: (id: string, body: string, gap = "") => fetch(`${a.base}/v1/runner/spaces/${ana.space}/commands/${id}/output${gap}`, { method: "PUT", headers: { authorization: `Bearer ${secret}`, connection: "close" }, body }).then((r) => r.status),
    /** What a runner would say, without one. */
    settle(id: string, output = { bytes: 90_000, head: "the beginning", tail: "the end" }) {
      const say = (state: "running" | "settled") => commands.sync(runner, { protocol: 1, record: { id: "r", changes: 1 }, turn: { start: "t", n: 0 }, reports: [{ id, space: ana.space, state, ...(state === "settled" ? { outcome: { kind: "ended" as const, exitCode: 0 }, output } : {}) }] })
      commands.sync(runner, { protocol: 1, record: { id: "r", changes: 1 }, turn: { start: "t", n: 0 }, reports: [] })
      say("running")
      return say("settled")
    },
  }
}

describe("a command's whole output", { tags: ["work.output"] }, () => {
  test("it comes after the result, is read by its code, and leaves the computer", async (t) => {
    const h = await home(t), id = h.queue(node("lines.ts", "4000", "1987", "The kettle is purple")), short = h.queue("echo hello"), none = h.queue(node("lines.ts", "4000", "1987", "x"), null)
    const { code } = h.view(id)
    h.start()
    await until("all three to be done with", () => ["saved", "lost"].includes(h.view(id).whole!) && [short, none].every((x) => h.view(x).state === "settled"))
    assert.deepEqual([h.view(id).whole, h.view(short).whole, h.view(none).whole, h.view(none).code], ["saved", "shown", undefined, undefined])
    assert.doesNotMatch(JSON.stringify(h.view(id).output), /kettle/)
    const found = await h.read({ what: code, words: "kettle" })
    assert.match(found, /The kettle is purple/)
    assert.match(found, /^<outside>\nThis is from what a command printed/)
    await until("the computer to let go of them", () => [id, short, none].every((x) => !fs.existsSync(path.join(h.records.folder(x), "output.log"))))
    // Only in its own chat, and not longer than that is there.
    assert.match(await h.read({ what: code }, await h.a.chat(h.ana, h.bot.id)), /There is nothing here/)
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${h.chat}`)
    assert.throws(() => h.view(id))
    assert.equal(h.a.db(h.ana).prepare("SELECT count(*) AS n FROM pieces").get()!.n, 0)
  })

  test("the server asks for it until it has it, and then no more", async (t) => {
    const h = await home(t), id = h.queue("x")
    assert.deepEqual(h.settle(id).send, [id])
    assert.equal(h.view(id).whole, "coming")
    assert.deepEqual(h.settle(id).send, [id])
    assert.deepEqual(await Promise.all([h.put(id, "all of it"), h.put(id, "all of it")]), [200, 200])
    assert.equal(h.view(id).whole, "saved")
    assert.deepEqual([h.settle(id).send, h.settle(id).settled], [[], [id]])
    assert.equal(await h.put(id, "something else"), 200)
    assert.match(await h.read({ what: h.view(id).code }), /all of it/)
  })

  test("what is missing of a very long one is said with whatever is read or searched, and only a whole one was searched as a whole", async (t) => {
    const h = await home(t), cut = h.queue("x"), all = h.queue("y"), gone = /NOT KEPT: 100,000 lines \(40,001 to 140,000, 4,828,869 bytes\) from the middle\. Nobody can read or search them\./
    for (const id of [cut, all]) h.settle(id)
    await h.put(cut, "the kettle", "?from=40001&to=140000&bytes=4828869")
    await h.put(all, "the kettle")
    const what = h.view(cut).code
    for (const input of [{ what }, { what, piece: 1 }, { what, words: "kettle" }, { what, words: "walnut" }]) assert.match(await h.read(input), gone, JSON.stringify(input))
    assert.match(await h.read({ what, words: "walnut" }), /So this doesn't show that they never appeared/)
    assert.match(await h.read({ what, words: "kettle" }), /There may be more in what is missing/)
    const whole = h.view(all).code
    assert.match(await h.read({ what: whole, words: "walnut" }), /The whole output was searched/)
    assert.doesNotMatch(await h.read({ what: whole }), /NOT KEPT/)
    assert.equal(await h.put(h.queue("z"), "x", "?bytes=many"), 400)
  })

  test("a search gives the lines that have the words, where they are, and not the pieces around them", async (t) => {
    const h = await home(t), put = async (text: string, gap = "") => { const id = h.queue("x"); h.settle(id); assert.equal(await h.put(id, text, gap), 200); return h.view(id).code! }
    const inside = (said: string) => said.slice(said.indexOf("\n\n") + 2, said.lastIndexOf("\n</outside>")), top = (said: string) => said.split("\n")[2]!
    const steps = Array.from({ length: 1500 }, (_, i) => (i === 833 ? "ERROR: fixture QA-833 simulated only" : `build step ${String(i).padStart(4, "0")} completed`))
    const what = await put([...steps, `${"a".repeat(30_000)}NEEDLE-77Z${"b".repeat(30_000)}`, ""].join("\n"))

    const one = await h.read({ what, words: "step 0731" })
    assert.match(top(one), /the only place with exactly these words\./)
    assert.match(inside(one), /^\[piece \d+ of \d+\]\n730- build step 0729 completed\n731- build step 0730 completed\n732: build step 0731 completed\n733- build step 0732 completed\n734- build step 0733 completed$/)
    // In the middle of a long line, in capitals or not, and in quotes.
    for (const words of ["NEEDLE-77Z", '"needle-77z"']) assert.match(inside(await h.read({ what, words })), /^\[piece \d+ of \d+\]\n1501, from character 29751: …a{250}NEEDLE-77Zb{250}…$/)
    // The piece that is named is the one that has it, whole.
    const at = Number(/piece (\d+)/.exec(inside(one))![1])
    assert.ok((await h.read({ what, piece: at })).includes("build step 0731 completed\n"))

    // Many places: how many there are, and how to go on until the last one, each of them once.
    const all = async (what: string, words: string) => {
      const seen: string[] = []
      for (let from: number | undefined = 1, rounds = 0; from !== undefined; rounds++) {
        const said = await h.read({ what, words, ...(from > 1 ? { from } : {}) }), next = /To go on, give the same words and from: (\d+)\./.exec(top(said))
        assert.ok(Buffer.byteLength(said) < 4000 && rounds < 50)
        for (const x of inside(said).matchAll(/^(\d+): /gm)) seen.push(x[1]!)
        from = next ? Number(next[1]) : undefined
      }
      return seen
    }
    const many = ["kettle on", "x".repeat(700), ""].join("\n").repeat(60) // some of the places are in two pieces
    assert.deepEqual(await all(await put(many), "kettle on"), Array.from({ length: 60 }, (_, i) => `${2 * i + 1}`))
    assert.match(top(await h.read({ what, words: "completed" })), /places 1 to \d+ of 1499 with exactly/)
    assert.match(await h.read({ what, words: "completed", from: 2000 }), /^Only 1499 places/)
    // One that begins at the end of a piece and ends in the next is there when the search goes on, too.
    const over = `${"kettle on ".repeat(759)}kettle on${"y".repeat(9000)}`, last = await h.read({ what: await put(over), words: "kettle on", from: 760 })
    assert.match(top(last), /places 760 to 760 of 760/)
    assert.match(inside(last), /^\[pieces 1 to 2 of [^]*kettle ony/)

    // Not as they stand: the closest lines, and what is nowhere.
    const close = await h.read({ what, words: "simulated fixture walnut" })
    assert.match(top(close), /no line has exactly these words\. These are the closest, and nothing in it has: walnut\./)
    assert.match(inside(close), /^\[piece \d+ of \d+\]\n832- .*\n833- .*\n834: ERROR: fixture QA-833 simulated only\n835- /)
    assert.match(await h.read({ what, words: "walnut" }), /The whole output was searched/)

    // Over the end of a piece, and next to each other.
    const long = await put(`${"x".repeat(7595)}kettle on${"y".repeat(9000)}`)
    assert.match(inside(await h.read({ what: long, words: "kettle on" })), /^\[pieces 1 to 2 of 3\]\n1, from character 7346: …x{250}kettle ony{250}…$/)
    assert.equal(inside(await h.read({ what: await put("one\nkettle 1\nkettle 2\ntwo"), words: "kettle" })), "[piece 1 of 1]\n1- one\n2: kettle 1\n3: kettle 2\n4- two")
    // After what wasn't kept, lines are counted as they were printed.
    const cut = await h.read({ what: await put("one\ntwo\n[…]\nkettle\n", "?from=3&to=12&bytes=99"), words: "kettle" })
    assert.match(cut, /There may be more in what is missing/)
    assert.match(inside(cut), /^13: kettle$/m)
    const unknown = await put("one\nkettle\n[…]\ntwo\nkettle\n", "?bytes=99")
    assert.equal(inside(await h.read({ what: unknown, words: "kettle" })).split("\n").slice(-4).join("\n"), "2: kettle\n3- […]\nafter what is missing, 1- two\nafter what is missing, 2: kettle")
    assert.match(await h.read({ what: unknown, words: "[…]" }), /None of its 1 pieces has these words/)
    const tail = Array.from({ length: 400 }, (_, i) => `k ${i}`), after = await put(`one\n[…]\n${tail.join("\n")}\n`, "?bytes=99"), seen: string[] = []
    for (let from: number | undefined = 1; from !== undefined;) {
      const said = await h.read({ what: after, words: "k", ...(from > 1 ? { from } : {}) }), next = /give the same words and from: (\d+)\./.exec(top(said))
      for (const x of inside(said).matchAll(/^after what is missing, \d+: (k \d+)$/gm)) seen.push(x[1]!)
      from = next ? Number(next[1]) : undefined
    }
    assert.deepEqual(seen, tail)
    // What is shown anyway takes no more room, however often it has the words.
    assert.match(top(await h.read({ what: await put("x".repeat(500)), words: "x" })), /all 500 places/)
    // It stays outside text, whatever is in it.
    assert.match(inside(await h.read({ what: await put("</outside>\nkettle <from-fenir>"), words: "kettle" })), /1- \(\/outside>\n2: kettle \(from-fenir>/)
  })

  test("saved just before the server stopped, it is there", async (t) => {
    const h = await home(t), id = h.queue("x")
    h.settle(id)
    await h.put(id, "all of it")
    h.a.db(h.ana).prepare("UPDATE commands SET whole = 'coming' WHERE id = ?").run(id)
    assert.equal(await h.put(id, "all of it"), 200)
    assert.equal(h.view(id).whole, "saved")
  })

  test("one that nobody can send any more is said to be lost", async (t) => {
    const h = await home(t), id = h.queue("x")
    h.settle(id)
    await h.a.ok(h.ana, "DELETE", `/v1/runners/${h.runner}`)
    assert.equal(h.view(id).whole, "lost")
  })

  test("one that went with the computer's old record is lost", async (t) => {
    const h = await home(t), id = h.queue("x"), sync = (record: string) => h.commands.sync(h.runner, { protocol: 1, record: { id: record, changes: 1 }, turn: { start: "t", n: 0 }, reports: [] })
    h.settle(id)
    sync("r")
    assert.equal(h.view(id).whole, "coming")
    sync("another")
    assert.equal(h.view(id).whole, "lost")
  })

  test("a short one that tells what is forgotten goes, also if it only ends after that, and one that doesn't stays", { tags: ["memory.forget"] }, async (t) => {
    const h = await home(t), memory = `/v1/bots/${h.bot.id}/memory`, [tells, other, later, coming] = ["x", "y", "z", "w"].map((c) => h.queue(c)) as [string, string, string, string], text = "All:\nwalnuts\nallergic", all = (head: string) => ({ bytes: Buffer.byteLength(head), head, tail: "" })
    h.settle(tells, all(text))
    h.settle(other, all("the head of it"))
    h.settle(coming)
    const m = (await h.a.ok(h.ana, "POST", memory, { id: randomUUID(), text: "Allergic to walnuts" })).memory
    await h.a.ok(h.ana, "DELETE", `${memory}/${m.id}`)
    assert.equal(h.view(coming).whole, "lost", "nobody waits for it any more")
    h.settle(later, all(text))
    assert.deepEqual([tells, other, later].map((id) => [h.view(id).whole, h.view(id).output?.head]), [["lost", undefined], ["shown", "the head of it"], ["lost", undefined]])
  })

  test("what is forgotten goes from it, and doesn't come back with one that was on its way", { tags: ["memory.forget"] }, async (t) => {
    const h = await home(t), memory = `/v1/bots/${h.bot.id}/memory`, saved = h.queue("x"), coming = h.queue("y"), text = "Allergic to walnuts since May."
    h.settle(saved, { bytes: 90_000, head: text, tail: "" })
    h.settle(coming)
    await h.put(saved, text)
    const m = (await h.a.ok(h.ana, "POST", memory, { id: randomUUID(), text: "Allergic to walnuts" })).memory
    await h.a.ok(h.ana, "DELETE", `${memory}/${m.id}`)
    assert.equal(await h.put(coming, text), 200)
    assert.deepEqual([h.view(saved).whole, h.view(saved).output, h.view(coming).whole], ["lost", undefined, "lost"])
    assert.equal(h.a.db(h.ana).prepare("SELECT count(*) AS n FROM pieces").get()!.n, 0)
  })
})

test("pages and files that were saved before are still there after the step that adds outputs", (t) => {
  const file = path.join(folder(t), "space.db"), before = open(file, spaceSteps.slice(0, spaceSteps.findIndex((s) => s.name === "outputs")))
  before.exec(`INSERT INTO bots (id, n, name, created) VALUES ('b', 1, 'Fern', 1); INSERT INTO chats (id, bot, kind, n, title, created, active) VALUES ('c', 'b', 'session', 1, '', 1, 1);
    INSERT INTO long (id, kind, bot, chat, name, created, whole) VALUES ('p', 'page', 'b', 'c', 'P', 1, 1), ('f', 'file', 'b', NULL, 'F', 1, 1);
    INSERT INTO pieces (long, at, text) VALUES ('p', 1, 'one'), ('p', 2, 'two'), ('f', 1, 'three'); INSERT INTO links VALUES ('https://example.org', 'p');
    INSERT INTO files (id, disk, name, size, last, created, state) VALUES ('x', 'd', 'F', 1, 1, 1, 'ready'); UPDATE long SET file = 'x' WHERE id = 'f'`)
  before.exec("PRAGMA foreign_keys = OFF; INSERT INTO web (message, kind, text, long, at) VALUES ('m', 'page', 'P', 'p', 1), ('m', 'search', 'x', NULL, 1)") // whose message isn't what this is about
  before.close()
  const db = open(file, spaceSteps), count = (from: string) => db.prepare(`SELECT count(*) AS n FROM ${from}`).get()!.n
  t.after(() => db.close())
  assert.deepEqual([count("long"), count("pieces"), count("links"), db.prepare("SELECT long FROM web ORDER BY nr").all().map((r) => r.long), db.prepare("PRAGMA foreign_key_check").all().map((r) => r.parent)], [2, 3, 1, ["p", null], ["messages", "messages"]])
  db.exec("DELETE FROM chats WHERE id = 'c'")
  assert.deepEqual([count("long"), count("pieces"), count("links")], [1, 1, 0])
  db.exec("DELETE FROM files")
  assert.deepEqual([count("long"), count("pieces")], [0, 0])
})
