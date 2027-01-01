// What a bot that may administer Fenir can do, who allows it, and that nothing else opens it.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { adminSettings, type Bot, type Did, type SyncResponse } from "@fenir/protocol"
import { runLoop } from "../../runner/src/loop.ts"
import { openAsks } from "../../runner/src/asks.ts"
import { openRecords } from "../../runner/src/records.ts"
import { provider } from "../../../e2e/provider.ts"
import { folder, until, windows } from "../../runner/test/helpers.ts"
import { openPairing } from "../src/pairing.ts"
import type { Role } from "../src/storage.ts"
import { app, type Device } from "./app.ts"

/** Someone's Fenir, and a bot that has the switch on unless `on` is false. `real`: a runner runs its commands. */
async function home(t: TestContext, o: { role?: Role; on?: boolean; real?: boolean; commands?: Bot["commands"] } = {}) {
  const { role = "owner", on = true, commands = "trusted" } = o, a = await app(t, { memory: true }), ana = a.person("Ana", role), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana)
  const kind = role === "owner" ? "local" : "household", pairing = openPairing(a.server), secret = pairing.handOver(kind), { runner } = pairing.local(ana.person, "home", process.platform, kind)
  a.db(ana).prepare("UPDATE bots SET commands = ?, administers = ?").run(commands, Number(on))
  if (o.real) {
    const at = path.join(folder(t), "records"), records = openRecords(at), closing = new AbortController()
    fs.writeFileSync(path.join(at, "..", "identity.json"), JSON.stringify({ address: a.base }))
    const loop = runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} })
    t.after(async () => { closing.abort(); await loop })
  }
  let turn = 0
  const h = {
    a, ana, bot, chat, runner, secret, db: a.db(ana),
    /** Has the bot do something, and gives what came back. */
    does: async (name: string, input: object, of = chat): Promise<string> => { a.ai.next.push({ name, input }); await a.send(ana, of, "Go on"); return (await a.answered(ana, of)).text },
    fenir: (input: object) => h.does("fenir", input),
    did: async (): Promise<Did[]> => (await a.messages(ana, chat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])),
    allow: (administers: boolean) => a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { administers }),
    offered: () => a.ai.asked.at(-1)!.tools?.some((x) => x.name === "fenir") ?? false,
    sync: async (reports: object[] = [{ id: "made-up", space: "nowhere", state: "running" }], as = secret): Promise<SyncResponse> => {
      const r = await fetch(`${a.base}/v1/runner/sync`, { method: "POST", headers: { authorization: `Bearer ${as}`, connection: "close" }, body: JSON.stringify({ protocol: 1, record: { id: "r", changes: 1 }, turn: { start: "t", n: ++turn }, reports }) })
      assert.equal(r.status, 200)
      return await r.json() as SyncResponse
    },
    /** What the runner is sent when the bot runs a command. */
    async sent() {
      a.ai.next.push({ name: "run", input: { command: "echo x" } })
      await a.send(ana, chat, "Go on")
      let c: SyncResponse["run"][number] | undefined
      await until("the command", async () => (c = (await h.sync()).run.at(-1)) !== undefined)
      return c!
    },
    admin: (key: string, body?: object) => a.call({ secret: key } as Device, body ? "POST" : "GET", "/v1/admin", body),
  }
  return h
}

describe("a bot that may administer Fenir", () => {
  test("only the owner allows it, for one bot, and it counts at once, both ways", { tags: ["admin.allow"] }, async (t) => {
    const h = await home(t, { on: false }), other = h.a.bot(h.ana, "Fern")
    assert.match(await h.fenir({ do: "status" }), /There is no tool called fenir/)
    assert.equal(h.offered(), false)
    await h.allow(true)
    assert.match(await h.fenir({ do: "status" }), /running_since/)
    assert.equal(h.offered(), true)
    assert.match(await h.does("fenir", { do: "status" }, await h.a.chat(h.ana, other.id)), /There is no tool called fenir/)
    await h.allow(false)
    assert.match(await h.fenir({ do: "status" }), /There is no tool called fenir/)
    for (const role of ["member", "guest"] as const) {
      const p = h.a.person(role, role), b = (await h.a.bots(p))[0]!
      assert.equal((await h.a.call(p, "PATCH", `/v1/bots/${b.id}`, { administers: true })).status, 409)
      assert.equal((await h.a.call(p, "POST", "/v1/bots", { id: randomUUID(), name: "Mine", administers: true })).status, 409)
      // Also if it were on in their database, it is off.
      h.a.db(p).prepare("UPDATE bots SET administers = 1").run()
      const chat = await h.a.chat(p)
      h.a.ai.next.push({ name: "fenir", input: { do: "status" } })
      await h.a.send(p, chat, "Go on")
      assert.match((await h.a.answered(p, chat)).text, /There is no tool called fenir/)
    }
  })

  test("it sees how Fenir is, what went wrong and the settings, and none of that is anyone's word", { tags: ["admin.do"] }, async (t) => {
    const h = await home(t), read = async (input: object) => { const text = await h.fenir(input); assert.match(text, /^<outside>\n/); return JSON.parse(text.split("\n")[1]!) }
    await h.a.send(h.ana, h.chat, "fail secret plans")
    await h.a.answered(h.ana, h.chat)
    const status = await read({ do: "status" })
    assert.deepEqual([status.version, status.computers.length, status.node], ["from its source", 1, process.version])
    const { answers } = await read({ do: "problems" })
    assert.deepEqual([answers.length, answers[0].bot, answers[0].chat], [1, h.bot.name, h.chat])
    assert.ok(!JSON.stringify(answers).includes("secret plans"))
    assert.ok((await read({ do: "models" })).models.some((m: any) => m.model === "stand-in/stand-in"))
    const settings = await read({ do: "settings" })
    assert.deepEqual(settings.can_change.map((s: any) => s.name), [...adminSettings])
    assert.deepEqual(settings.only_the_person.bots.map((b: any) => [b.name, b.commands, b.administers]), [[h.bot.name, "trusted", true]])
    assert.match(await h.fenir({ do: "logs" }), /keeps no log/)
    assert.match(await h.fenir({ do: "status", lines: 3 }), /doesn't take "lines"/)
    assert.match(await h.fenir({ do: "toString" }), /"do" is one of/)
  })

  test("a change counts at once, without a question, and the person sees it", { tags: ["admin.do"] }, async (t) => {
    const h = await home(t), fern = h.a.bot(h.ana, "Fern")
    await h.fenir({ do: "set", name: "model", value: "stand-in/stand-in-small", bot: "fern" })
    assert.equal((await h.a.bots(h.ana)).find((b) => b.id === fern.id)!.model!.model, "stand-in-small")
    const [d] = await h.did()
    assert.deepEqual({ ...d, id: "" }, { kind: "administered", id: "", name: "model", bot: "Fern", was: "stand-in/stand-in", now: "stand-in/stand-in-small" })
    assert.match(await h.fenir({ do: "set", name: "task_model", value: "stand-in/stand-in-small" }), /"was":"chat","now":"stand-in\/stand-in-small"/)
    assert.match(await h.fenir({ do: "set", name: "task_model", value: "chat" }), /"now":"chat"/)
    await h.fenir({ do: "set", name: "reader_model", value: "stand-in/stand-in" })
    assert.deepEqual((await h.did()).map((x) => x.kind === "administered" && [x.name, x.was, x.now]).at(-1), ["reader_model", "chat", "stand-in/stand-in"])
    // The same again is no change.
    await h.fenir({ do: "set", name: "reader_model", value: "stand-in/stand-in" })
    assert.equal((await h.did()).length, 4)
    assert.match(await h.fenir({ do: "set", name: "model", value: "stand-in/none" }), /There is no model/)
    assert.match(await h.fenir({ do: "set", name: "model", value: "stand-in/stand-in", bot: "Nobody" }), /There is no bot with that name/)
  })

  test("limits and what bots are told count at once too, for the bot, the tasks and the others in the house", { tags: ["admin.do"] }, async (t) => {
    const h = await home(t), fern = h.a.bot(h.ana, "Fern"), set = (name: string, value: string, more: object = {}) => h.fenir({ do: "set", name, value, ...more })
    const service = await provider(), account = randomUUID()
    t.after(() => service.close())
    h.a.person("Gia", "guest")
    for (const [name, value] of [["tasks_at_once", "7"], ["task_tokens", "50000"], ["task_tokens_together", "90000"], ["searches_a_day", "12"]] as const) assert.match(await set(name, value), new RegExp(`"now":"${value}"`))
    const { atOnce, budget } = await h.a.ok(h.ana, "GET", "/v1/tasks")
    assert.deepEqual([atOnce, budget, (await h.a.ok(h.ana, "GET", "/v1/web")).limit], [7, { one: 50000, together: 90000 }, 12])
    assert.match(await set("task_tokens", "none"), /"was":"50000","now":"none"/)
    assert.match(await set("task_tokens", "0"), /whole number/)
    assert.match(await set("bot_instructions", "Answer in German", { bot: "Fern" }), /"bot":"Fern"/)
    assert.equal((await h.a.bots(h.ana)).find((b) => b.id === fern.id)!.instructions, "Answer in German")
    assert.deepEqual({ ...(await h.did()).at(-1), id: "" }, { kind: "administered", id: "", name: "bot_instructions", bot: "Fern", was: "", now: "" })
    await set("bot_name", "Moss", { bot: "Fern" })
    assert.ok((await h.a.bots(h.ana)).some((b) => b.name === "Moss"))
    assert.match(await set("shared_limit", "5000", { person: "Gia", account: "Nothing" }), /There is no one account/)
    await h.a.ok(h.ana, "POST", "/v1/accounts", { id: account, kind: "address", address: service.address, name: "Family", models: ["small"] })
    assert.match(await set("shared_limit", "5000", { person: "Gia", account: "Family" }), /isn't shared/)
    await h.a.ok(h.ana, "PUT", `/v1/accounts/${account}/share`, { on: true })
    assert.match(await set("shared_limit", "5000", { person: "gia", account: "Family", days: 7 }), /Gia: 5000 tokens in 7 days of Family/)
    assert.match(await set("shared_limit", "none", { person: "Gia", account: "Family" }), /"now":"none"/)
  })

  test("it can't give itself or another bot more than they have", { tags: ["admin.allow", "admin.do"] }, async (t) => {
    const h = await home(t, { commands: "contained" }), fern = h.a.bot(h.ana, "Fern"), state = async () => JSON.stringify((await h.a.bots(h.ana)).map((b) => [b.id, b.commands, b.web, b.browser, b.administers, b.instructions])), before = await state()
    for (const name of ["commands", "administers", "web", "browser", "home", "people", "password", "key", "sign_in", "__proto__", "constructor"]) for (const more of [{}, { bot: "Fern" }]) assert.match(await h.fenir({ do: "set", name, value: "true", ...more }), /"name" is one of model, /)
    assert.match(await h.fenir({ do: "set", name: "reader_model", value: "stand-in/stand-in", bot: fern.name }), /only for model, task_model and/)
    assert.deepEqual([await state(), await h.did()], [before, []])
  })
})

test("a bot's browser opens Fenir only with the switch on, and never that of someone else's bot", { tags: ["admin.allow"], skip: process.platform !== "linux" }, async (t) => {
  for (const role of ["owner", "member"] as const) {
    const h = await home(t, { role, on: role === "member", commands: "contained" }), told: any[] = []
    h.a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
    const asks = openAsks({ address: h.a.base, secret: h.secret, can: { browser: async (_, what: any) => { told.push(what); return what.do === "kept" ? [] : {} } } })
    t.after(() => asks.close())
    const last = async () => { told.length = 0; await h.a.call(h.ana, "PUT", `/v1/chats/${h.chat}/browser/turn`, { turn: "person" }); await until("the browser", () => told.some((x) => x.reach)); return told.find((x) => x.reach).reach.administer }
    assert.equal(await last(), false)
    if (role === "member") continue // it is on in their database
    told.length = 0
    await h.allow(true)
    await until("the browser to hear of it", () => told.some((x) => x.do === "reach" && x.reach.administer === true))
    assert.equal(await last(), true)
    told.length = 0
    await h.allow(false)
    await until("the browser to hear that it ended", () => told.some((x) => x.do === "reach" && x.reach.administer === false))
  }
})

describe("the key of a command", { tags: ["admin.allow"] }, () => {
  test("it opens administration while the command runs, and nothing else", async (t) => {
    const h = await home(t), c = await h.sent(), key = c.key!
    assert.ok(key)
    assert.ok(!JSON.stringify(h.db.prepare("SELECT * FROM commands").all()).includes(key))
    assert.deepEqual(Object.keys((await h.admin(key)).body.does), ["status", "problems", "logs", "models", "settings", "set"])
    assert.equal((await h.admin(key, { do: "status" })).status, 200)
    assert.equal((await h.admin(key, { do: "set", name: "commands", value: "trusted" })).status, 409)
    for (const at of ["/v1/bots", "/v1/chats", "/v1/updates", "/v1/accounts"]) assert.equal((await h.a.call({ secret: key } as Device, "GET", at)).status, 401, at)
    for (const no of ["", "x", key.slice(1), h.ana.secret]) assert.equal((await h.admin(no, { do: "status" })).status, 401)
    // The switch counts at once, and back.
    await h.allow(false)
    assert.equal((await h.admin(key, { do: "status" })).status, 401)
    await h.allow(true)
    assert.equal((await h.admin(key, { do: "status" })).status, 200)
    await h.sync([{ id: c.id, space: h.ana.space, state: "settled", outcome: { kind: "ended", exitCode: 0 } }])
    assert.equal((await h.admin(key, { do: "status" })).status, 401)
  })

  test("a command in a box gets none, nor one of a bot without the switch, of a member's bot, or on a paired computer", async (t) => {
    for (const o of [{ commands: "contained" }, { on: false }, { role: "member", commands: "contained" }] as const) assert.equal("key" in await (await home(t, o)).sent(), false, JSON.stringify(o))
    const h = await home(t), c = await h.sent()
    h.a.server.db.prepare("UPDATE runners SET kind = 'remote' WHERE id = ?").run(h.runner)
    assert.equal((await h.admin(c.key!, { do: "status" })).status, 401)
  })

  test("the command `fenir admin` works in a bot's command, and its change is shown there", { tags: ["admin.do"] }, async (t) => {
    const h = await home(t, { real: true }), cli = path.join(import.meta.dirname, "..", "src", "admin-cli.ts"), run = (words: string) => h.does("run", { command: `${windows ? "& " : ""}"${process.execPath}" "${cli}" ${words}` })
    assert.match(await run("status"), /^exit 0\n<outside>\n\{[^]*"running_since"/)
    assert.match(await run(""), /"says"/)
    assert.match(await run("set name=reader_model value=stand-in/stand-in"), /"now": "stand-in\/stand-in"/)
    assert.ok((await h.did()).some((d) => d.kind === "administered" && d.name === "reader_model"))
    assert.match(await run("set name=commands value=trusted"), /^exit 1\n[^]*"name\\?" is one of/)
    await h.allow(false)
    assert.match(await run("status"), /^exit 1\n[^]*outside a box/)
  })
})
