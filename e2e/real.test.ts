// The checks for real models, plans and phones, tried here against stand-ins, so that they don't fail for the first time in front of a person.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { planAccounts, parseBots } from "@fenir/protocol"
import { openClaude } from "../packages/server/src/claude.ts"
import { open, openServer, type Server } from "../packages/server/src/storage.ts"
import { folder, until } from "../packages/runner/test/helpers.ts"
import { Answered, Broken, type Api } from "../scripts/checks.ts"
import { account, accounts, claudePlans, grok, mobile, notified, plans, reconnect, reuse, search, together, type Live } from "../scripts/stage2/live.ts"
import { house, type Client } from "./house.ts"
import { keeps } from "./keeps.ts"
import { provider } from "./provider.ts"

const side = (name: string, c: Client) => ({ name, api: (async (method, at, body) => { const r = await c.call(method, at, body); if (r.status !== 200) throw new Answered(r.status, r.body.error); return r.body }) as Api })
const live = (ana: Client, ben: Client, ask: Live["ask"] = async () => "yes"): Live => ({ owner: side("Ana", ana), other: side("Ben", ben), tell() {}, ask, patience: 1 })

test("the checks of keys, addresses and two people at once pass when all is well, and only then", async (t) => {
  const p = await provider({ paced: true, slowMs: 200 })
  t.after(() => p.close())
  const h = await house(t, "--provider-at", `openai=${p.providers.openai}`), ana = await h.owner("Ana"), ben = await h.join(ana, "Ben"), l = live(ana, ben), home = randomUUID()
  p.models = [{ id: "gpt-5.4" }]
  p.key = "sk-the-only-one-that-works"
  for (const c of [ana, ben]) await c.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "key", provider: "openai", key: p.key })
  await ana.ok("POST", "/v1/accounts", { id: home, kind: "address", name: "Home server", address: p.address, key: p.key })
  const [key, address] = await accounts(l.owner)
  assert.match(await account(l, key!), /^gpt-5\.4: a whole answer final, 20 in and \d+ out\. One cut off estimated, .*A wrong key was refused, and it went on$/)
  assert.match(await account(l, address!), /A wrong address was refused, and it went on$/)
  await assert.rejects(account({ ...l, model: "nothing like it" }, key!), (e) => !(e instanceof Broken) && /has no model called/.test((e as Error).message))

  await assert.rejects(together(l), /has no model that Ana shares/)
  await assert.rejects(account(l, plans[0]), /ChatGPT has no model/)
  await ana.ok("PUT", `/v1/accounts/${home}/share`, { on: true, limits: [] })
  const log = path.join(folder(t), "log")
  fs.writeFileSync(log, h.log())
  assert.match(await together(l, { dir: h.dir, log }), /^four answers, \d of them at once, from 3 models\. .*on the disk either or in the log$/)
  assert.deepEqual((await accounts(l.owner))[1]!.share, { limits: [], fast: false, kept: 20 }) // as it was
  for (const c of [ana, ben]) assert.equal((await c.ok("GET", "/v1/chats")).chats.length, 1) // only the Bot Chat is left

  // Someone with only the shared model, and a model that fails: that is said at once, and no chat stays.
  await ben.ok("DELETE", `/v1/accounts/${(await accounts(l.other))[0]!.id}`)
  assert.match(await together(l), /^four answers, \d of them at once, from 2 models/)
  p.down = true
  await assert.rejects(together({ ...l, patience: 5 }), (e) => !(e instanceof Broken) && /gave no answer/.test((e as Error).message))
  p.down = false
  for (const c of [ana, ben]) assert.equal((await c.ok("GET", "/v1/chats")).chats.length, 1)

  // A provider that takes any key, and one that is down: the first is a fault, the second shows nothing.
  p.key = undefined
  await assert.rejects(account(l, key!), (e) => e instanceof Broken && e.message === "A wrong key was taken")
  p.down = true
  await assert.rejects(account(l, key!), (e) => !(e instanceof Broken))
  assert.deepEqual(await accounts(l.owner).then((all) => all.map((a) => a.id)), [key!.id, home]) // no wrong one stays, taken or not
})

test("the check of what is read again passes when a provider finds the chat, fails when it doesn't, and shows nothing where nobody keeps anything", async (t) => {
  const finds = await provider(), forgets = await provider()
  t.after(() => Promise.all([finds.close(), forgets.close()]))
  finds.reads = keeps({ chat: "key" })
  forgets.reads = keeps({ chat: "session", marks: true }) // it is sent no marks, so it never finds anything
  finds.models = [{ id: "gpt-5.4" }]
  forgets.models = [{ id: "openai/gpt-6.3-astra", context_length: 200_000 }]
  const h = await house(t, "--provider-at", `openai=${finds.providers.openai}`, "--provider-at", `openrouter=${forgets.providers.openrouter}`), ana = await h.owner("Ana"), l = live(ana, ana)
  for (const provider of ["openai", "openrouter"]) await ana.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "key", provider, key: "sk-of-ana-0001" })
  await ana.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", name: "Home server", address: forgets.address })
  const all = await accounts(l.owner), of = (name: string) => reuse(l, all.find((a) => a.name === name)!)
  const each = [
    of("OpenAI").then((saw) => assert.match(saw, /^gpt-5\.4: \d+ of \d+ tokens \([89]\d%\) reused over 3 more messages$/)),
    assert.rejects(of("OpenRouter"), (e) => e instanceof Broken && /: 0 of \d+ tokens \(0%\)/.test(e.message)),
    assert.rejects(of("Home server"), (e) => !(e instanceof Broken) && /nothing/.test((e as Error).message)),
  ]
  await Promise.allSettled(each) // each has a chat to delete
  await Promise.all(each)
  assert.equal((await ana.ok("GET", "/v1/chats")).chats.length, 1) // only the Bot Chat is left
})

test("the search finds words outside of their own space, and says when it found nothing at all", (t) => {
  const dir = folder(t)
  fs.mkdirSync(path.join(dir, "spaces", "a"), { recursive: true })
  assert.throws(() => search(dir, ["heron1"], "a"), /shows nothing/)
  fs.writeFileSync(path.join(dir, "spaces", "a", "a file"), "heron1")
  search(dir, ["heron1"], "a")
  fs.writeFileSync(path.join(dir, "another"), "a heron1 here")
  assert.throws(() => search(dir, ["heron1"], "a"), Broken)
  fs.rmSync(path.join(dir, "another"))
  // In a database a word can be in two pieces, so that nobody finds it in the file.
  const far = `heron${"1".repeat(9000)}`, db = open(path.join(dir, "server.db"), [])
  db.exec("CREATE TABLE words (word TEXT)")
  db.prepare("INSERT INTO words VALUES (?)").run(far)
  db.close()
  assert.ok(!fs.readFileSync(path.join(dir, "server.db"), "latin1").includes(far))
  fs.writeFileSync(path.join(dir, "spaces", "a", "a file"), far)
  assert.throws(() => search(dir, [far], "a"), Broken)
})

test("the checks with a phone take the person's word for what they see, and the server's for what was saved", async (t) => {
  const p = await provider({ paced: true, slowMs: 150 }), h = await house(t), ana = await h.owner("Ana")
  t.after(() => p.close())
  await ana.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", name: "Home server", address: p.address, models: ["small"] })
  const { models } = await ana.ok("GET", "/v1/models"), [bot] = parseBots(await ana.ok("GET", "/v1/bots"))
  await ana.ok("PATCH", `/v1/bots/${bot!.id}`, { model: models[0].ref })
  const asked: string[] = []
  assert.match(await reconnect(live(ana, ana, async (q) => { asked.push(q); return /anything there twice/.test(q) ? "no" : "yes" })), /once and whole/)
  assert.ok(asked.some((q) => /to its last line, ".*The end \w{4}"/.test(q)))
  await assert.rejects(reconnect(live(ana, ana, async (q) => (/once, to its last line/.test(q) ? "no" : "yes"))), Broken)
  const phone = live(ana, ana), failed: unknown[] = [], lost = (e: unknown) => { failed.push(e) }
  phone.tell = (line) => { const text = /from the phone: (.*)$/.exec(line)?.[1]; if (text) ana.say(bot!.chat, text).catch(lost) }
  assert.match(await mobile(phone), /saved once$/)
  phone.tell = (line) => { const text = /from the phone: (.*)$/.exec(line)?.[1]; if (text) ana.say(bot!.chat, text).then(() => ana.say(bot!.chat, text)).catch(lost) }
  await assert.rejects(mobile(phone), (e) => e instanceof Broken && /more than once/.test(e.message))
  assert.deepEqual(failed, [])
})

test("the check of notifications wants each thing it asks for, and fails at the first that isn't so", async (t) => {
  const p = await provider(), h = await house(t), ana = await h.owner("Ana")
  t.after(() => p.close())
  await ana.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", name: "Home server", address: p.address, models: ["small"] })
  /** Someone who sees what they should. A tap opens the chat, and that reads it. */
  const person = (wrong?: RegExp): Live["ask"] => async (q) => {
    if (/Tap the one/.test(q) && !wrong?.test("reading")) for (const c of (await ana.ok("GET", "/v1/chats")).chats) if (q.includes(`"${c.title}"`)) await ana.ok("PUT", `/v1/chats/${c.id}/read`, { message: (await ana.ok("GET", `/v1/chats/${c.id}/messages`)).messages.at(-1).id })
    const good = !/anywhere\?|on another device at once|Did the phone show anything of/.test(q)
    return good !== !!wrong?.test(q) ? "yes" : "no"
  }
  assert.match(await notified(live(ana, ana, person())), /^came to the locked phone.* took the first one's place/)
  assert.match(await notified(live(ana, ana, person(/older one/))), /^came to the locked phone.* the first one stayed/)
  for (const [wrong, why] of [[/Send a test/, /test notification/], [/locked phone show a notification/, /didn't reach the locked/], [/show one with/, /second answer didn't reach/], [/Tap the one/, /didn't open/], [/reading/, /count as read/], [/"New answer"/, /can't reach Fenir/], [/anywhere\?/, /hidden beginning/], [/still off/, /didn't open the saved/], [/on another device/, /read elsewhere/], [/anything of/, /they had left/]] as const)
  {
    const l = live(ana, ana), ask = person(wrong)
    l.ask = (q) => { if (q.includes("Tap the one") && wrong.test("reading")) l.patience = 0.05; return ask(q) } // from there on it waits for something that never comes
    await assert.rejects(notified(l), (e) => e instanceof Broken && why.test(e.message), String(wrong))
  }
  assert.equal((await ana.ok("GET", "/v1/chats")).chats.length, 1) // only the Bot Chat is left
})

test("the check of two Claude plans passes when they are apart, and fails when both are the same", { skip: process.platform === "win32" && "the stand-in for Claude Code is started by a shell script" }, async (t) => {
  const at = folder(t), claude = path.join(at, "claude")
  fs.writeFileSync(claude, `#!/bin/sh\nexec "${process.execPath}" "${path.join(import.meta.dirname, "..", "packages", "server", "test", "claude-stand-in.ts")}" "${path.join(at, "log")}" "$@"\n`, { mode: 0o755 })
  const h = await house(t, "--claude", claude), ana = await h.owner("Ana"), ben = await h.join(ana, "Ben"), l = live(ana, ben)
  await ana.ok("PUT", "/v1/claude/plans", { on: true })
  const inside = async <T>(f: (server: Server, claude: ReturnType<typeof openClaude>) => Promise<T>): Promise<T> => {
    const server = openServer(h.dir), c = openClaude(server, [claude])
    try { return await f(server, c) } finally { c.close(); server.close() }
  }
  const whose = (person: string) => inside((server, c) => c.whose(server.access(person, server.personalSpace(person))))
  await assert.rejects(claudePlans(l, whose), /Ana isn't signed in/)
  for (const c of [ana, ben]) { const { person } = await c.ok("GET", "/v1/me"); assert.ok(await inside((server, x) => x.signIn(server.access(person, server.personalSpace(person))))) }
  await assert.rejects(claudePlans(l, async () => "ana@example.com"), (e) => e instanceof Broken && /the same Claude account/.test(e.message))
  await until("the models", async () => (await ana.ok("GET", "/v1/models")).models.length > 0)
  assert.match(await claudePlans(l, whose), /the other's still answered$/)
})

test("the check of a Grok plan signs in twice and out in between, and says why a sign-in ended", async (t) => {
  const p = await provider({ paced: true, slowMs: 200 })
  t.after(() => p.close())
  const h = await house(t), ana = await h.owner("Ana"), l = live(ana, ana), home = randomUUID(), real = l.owner.api, asked: string[] = []
  await ana.ok("POST", "/v1/accounts", { id: home, kind: "address", address: p.address })
  // An address stands in for the plan. xAI itself is in packages/server/test/grok.test.ts.
  let signedIn = true, n = 0, problem: string | null = null
  const as = (x: unknown, from: string, to: string) => JSON.parse(JSON.stringify(x ?? null).replaceAll(`"${from}"`, `"${to}"`))
  l.owner.api = (async (method: any, at: string, body: any) => {
    if (!at.startsWith("/v1/grok")) return as(await real(method, at, body && as(body, planAccounts.grok, home)), home, planAccounts.grok)
    asked.push(`${method} ${at}`)
    if (method === "DELETE") { signedIn = false; return { revoked: true } }
    if (method === "POST") { signedIn = !problem; return { id: `s${++n}`, url: "https://accounts.x.ai/device", code: `CODE-${n}` } }
    return at === "/v1/grok" ? { signedIn } : { signedIn, now: { id: `s${n}`, worked: !problem, problem } }
  }) as Api
  assert.match(await grok(l), /^signed in from a computer and from a phone, .*ended it at xAI too$/)
  assert.deepEqual([asked.filter((x) => x.startsWith("DELETE")).length, n], [2, 2])
  problem = "It was refused."
  await assert.rejects(grok(l), (e) => !(e instanceof Broken) && /The sign-in ended: It was refused/.test((e as Error).message))
})
