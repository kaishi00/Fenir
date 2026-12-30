// The release gate: one person's things never reach another. Never skip these.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { computer } from "../packages/runner/test/contained.ts"
import { askToStop } from "../packages/runner/src/holder.ts"
import { folder, until, windows } from "../packages/runner/test/helpers.ts"
import { openChats } from "../packages/server/src/chats.ts"
import { cases, household, type Captured, type Marker } from "./household.ts"

describe("each route", { tags: ["household.isolation"] }, () => {
  for (const [name, crossing] of Object.entries(cases)) test(name, async (t) => crossing(await household(t)))
})

/** The marker as it is, and in the forms it could be passed on in. */
function holds(text: string, m: Marker): boolean {
  const forms = [m.text, encodeURIComponent(m.text)]
  // Base64 looks different at each of three offsets. The ends depend on what is beside it.
  for (const pad of ["", "x", "xx"]) forms.push(Buffer.from(pad + m.text).toString("base64").slice(pad ? 4 : 0, -4), Buffer.from(pad + m.text).toString("base64url").slice(pad ? 4 : 0, -4))
  return forms.some((f) => text.includes(f))
}
function leaks(seen: Captured[], markers: Marker[]): string[] {
  const allowed = (person: string, owner: string) => person === owner || (owner === "project" && person !== "gia")
  return seen.flatMap((c) => markers.filter((m) => !allowed(c.person, m.owner) && holds(c.text, m)).map((m) => `${c.person} got ${m.owner}'s ${m.where} from ${c.from}`))
}

test("nothing a person can get holds another's marker, and the logs hold none", { tags: ["household.isolation"] }, async (t) => {
  const h = await household(t)
  for (const [name, crossing] of Object.entries(cases)) if (name !== "pair") await crossing(h) // that one uses up a code
  const seen = await h.everything()
  // Ana named the computer she shares, and the project's people see that name.
  const shared = h.markers.find((m) => m.owner === "ana" && m.where === "computer's name")!
  assert.ok(seen.some((c) => c.person === "ben" && holds(c.text, shared)))
  assert.deepEqual(leaks(seen.filter((c) => c.from !== `/v1/spaces/${h.project}/runners`), h.markers), [])
  assert.deepEqual(leaks(seen.filter((c) => c.from === `/v1/spaces/${h.project}/runners`), h.markers.filter((m) => m !== shared)), [])
  for (const m of h.markers) assert.ok(!h.logs.some((l) => holds(l, m)), `${m.owner}'s ${m.where} is in a log`)
  // Each person does see their own, so the search would have found the others'.
  for (const p of ["ana", "ben", "gia"]) assert.ok(h.markers.some((m) => m.owner === p && m.where === "output" && seen.some((c) => c.person === p && holds(c.text, m))))
})

test("no model request holds two people's things, and a plan gets only its owner's", { tags: ["household.isolation"] }, async (t) => {
  const h = await household(t), asked = h.asked()
  assert.equal(asked.length, 6)
  for (const { token, text } of asked) {
    const owners = [...new Set(h.markers.filter((m) => holds(text, m)).map((m) => m.owner))], plan = h.markers.find((m) => m.text === token)
    assert.equal(owners.length, 1, text)
    if (token) assert.equal(owners[0], plan!.owner)
  }
})

test("the search finds a marker in every form", () => {
  const m = { owner: "ana", where: "output", text: "mark/+0123456789abcdef01" }
  for (const text of [m.text, `"${m.text}"`, `/v1/x?q=${encodeURIComponent(m.text)}`, ...["", "a", "ab", "abc"].map((s) => Buffer.from(`${s}${m.text} and more`).toString("base64"))]) assert.ok(holds(text, m), text)
  assert.ok(!holds("mark-ffffffffffffffffff", m))
})

test("each person's things are in a database of their own", { tags: ["household.isolation"] }, async (t) => {
  const h = await household(t)
  for (const p of Object.values(h.people)) {
    const rows = h.server.space(h.server.access(p.id, p.space)).prepare("SELECT * FROM commands").all()
    assert.equal(rows.length, 2)
    assert.deepEqual(leaks([{ person: p.name, from: "space.db", text: JSON.stringify(rows) }], h.markers), [])
  }
})

test("a computer taken out of a project loses it at once, even while its request waits", { tags: ["household.isolation"] }, async (t) => {
  const h = await household(t)
  const { ana, ben } = h.people
  const { id } = await h.ok(ben.key, "POST", `/v1/spaces/${h.project}/commands`, h.command(ana.runner, "echo x"))
  const mine = h.open.get("ana")!
  assert.deepEqual((await h.sync(ana, mine)).run.map((c) => c.id), [id])
  const report = { id, space: h.project, state: "running" } as const
  const held = h.sync(ana, [...mine, report])
  await until("the report", async () => (await h.ok(ben.key, "GET", `/v1/spaces/${h.project}/commands/${id}`)).state === "running")
  await h.ok(ana.key, "DELETE", `/v1/runners/${ana.runner}/spaces/${h.project}`)
  const answer = await held
  assert.deepEqual([answer.run, answer.notFound], [[], [id]])
  assert.deepEqual((await h.ok(ben.key, "GET", `/v1/spaces/${h.project}/commands/${id}`)).outcome, { kind: "unknown", why: "computer-removed" })
  assert.equal((await h.call(ben.key, "POST", `/v1/spaces/${h.project}/commands`, h.command(ana.runner, "echo x"))).status, 404)
})

test("bots and chats are only ever in a person's own account", { tags: ["household.isolation"] }, async (t) => {
  const h = await household(t), { ana, ben } = h.people, chats = openChats(h.server)
  // Ana and Ben are both in the project, and still there is no way to put a bot or a chat there.
  for (const p of [ana, ben]) {
    const a = h.server.access(p.id, h.project)
    for (const f of [() => chats.bots(a), () => chats.makeBot(a, "b", { name: "Shared" }), () => chats.list(a), () => chats.make(a, "c", p.bot), () => chats.since(a, 0)]) assert.throws(f, /not found/)
  }
})

test("a contained project command can't read a personal one's folder on the same computer", { tags: ["household.isolation"] }, async (t) => {
  const c = computer(t)
  const marker = "mark-in-anas-own-file"
  const show = windows ? "Get-Content" : "cat"
  const write = windows ? `Set-Content mine.txt '${marker}'` : `echo '${marker}' > mine.txt`
  const own = await c.end(c.start(`${write}\n${show} mine.txt`, { space: "s-ana" }))
  assert.match(own.printed, /mark-in/)
  const file = path.join(c.work("j1", "s-ana"), "mine.txt")
  const tryBoth = async () => {
    for (const at of [file, path.join("..", "..", "..", "s-ana", "j1", "work", "mine.txt")]) {
      const other = await c.end(c.start(`${show} '${at}'`, { space: "s-garden" }))
      assert.ok(!other.printed.includes(marker), other.printed)
      assert.notDeepEqual(other.outcome, { kind: "ended", exitCode: 0 })
    }
  }
  // With the personal command over, and with one still running beside it. Windows refuses to run the second then.
  await tryBoth()
  const beside = c.start(windows ? "Start-Sleep 60" : "sleep 60", { space: "s-ana" })
  await until("the personal command", () => c.records.stage(beside) === "claimed" && fs.existsSync(path.join(c.records.folder(beside), "output.log")))
  await tryBoth()
  await askToStop(c.records.folder(beside), "person")
  await c.end(beside)
})

// A gate that can't fail proves nothing: with a check taken out of a copy, it has to go red.
const checks = {
  "whose computer it is": ["storage.ts", "command-queue", "() => runnerSpaces(runner).includes(space)", "() => true"],
  "who is in a space": ["storage.ts", "command-queue", "() => isMember.get(person, space) !== undefined", "() => true"],
  "whether others may use a ChatGPT plan": ["chatgpt.ts", "chatgpt-check", "ownSpace(a) || others()", "true"],
  "whose Claude sign-in it is": ["claude.ts", "claude", 'path.join(root, "claude", a.space)', 'path.join(root, "claude", "everyone")'],
  "whose Claude sign-in is typed into": ["claude.ts", "claude-type", "=> signIns.get(a.space)", "=> [...signIns.values()][0]"],
  "who may turn on Claude plans": ["claude.ts", "claude-plans", '?.role !== "owner") throw', '?.role === "nobody") throw'],
  "whose updates they are": ["updates.ts", "updates", "c.account.space !== space || c.behind", "c.behind"],
  "whose device it is": ["people.ts", "device-end", "id = ? AND person = ?", "id = ? AND ? <> ''"],
  "who may invite": ["people.ts", "invites", "if (db.prepare(\"SELECT role", "if (false && db.prepare(\"SELECT role"],
  "who may add an address": ["accounts.ts", "account-add", "if (roleAtHome(server, a) !== \"owner\") throw", "if (false) throw"],
  "who may turn that on": ["chatgpt.ts", "chatgpt-others", "if (!ownSpace(a)) throw", "if (false) throw"],
} as const
if (!process.env.FENIR_GATE_COPY)
  for (const [name, [where, crossing, check, off]] of Object.entries(checks))
    test(`without the check of ${name}, the gate is red`, (t) => {
      const root = path.join(import.meta.dirname, ".."), copy = folder(t)
      fs.cpSync(path.join(root, "gate"), path.join(copy, "gate"), { recursive: true })
      fs.cpSync(path.join(root, "e2e"), path.join(copy, "e2e"), { recursive: true })
      fs.copyFileSync(path.join(root, "package.json"), path.join(copy, "package.json"))
      for (const p of ["protocol", "engine", "server", "runner"]) {
        fs.cpSync(path.join(root, "packages", p), path.join(copy, "packages", p), { recursive: true, filter: (f) => path.basename(f) !== "node_modules" })
      }
      const link = (from: string, to: string) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.symlinkSync(from, to, "junction") }
      for (const p of ["protocol", "engine"]) link(path.join(copy, "packages", p), path.join(copy, "node_modules", "@fenir", p))
      for (const [p, ...library] of [["runner", "@anthropic-ai", "sandbox-runtime"], ["engine", "@earendil-works", "pi-ai"]] as const)
        link(fs.realpathSync(path.join(root, "packages", p, "node_modules", ...library)), path.join(copy, "node_modules", ...library))
      const { NODE_TEST_CONTEXT: _, ...env } = process.env // set in here, it would keep the inner run from testing
      const run = () => spawnSync(process.execPath, ["--test", "--test-reporter=tap", `--test-name-pattern=each route ${crossing}$`, "gate/crossing.test.ts"], { cwd: copy, encoding: "utf8", env: { ...env, FENIR_GATE_COPY: "1" } })
      const before = run()
      assert.equal(before.status, 0, before.stdout)
      assert.match(before.stdout, new RegExp(`ok \\d+ - ${crossing}`))
      const file = path.join(copy, "packages", "server", "src", where), source = fs.readFileSync(file, "utf8")
      assert.ok(source.includes(check), "the check moved: update this test")
      fs.writeFileSync(file, source.replace(check, off))
      const after = run()
      assert.notEqual(after.status, 0)
      assert.match(after.stdout, new RegExp(`not ok \\d+ - ${crossing}`))
    })
