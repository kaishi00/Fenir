// A household with a marker in everything that belongs to one person, and for
// each route the ways someone else could try to get at it.
import assert from "node:assert/strict"
import { once } from "node:events"
import { randomBytes } from "node:crypto"
import path from "node:path"
import type { AddressInfo } from "node:net"
import type { TestContext } from "node:test"
import type { Report, SyncResponse } from "@fenir/protocol"
import { folder } from "../packages/runner/test/helpers.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { serve } from "../packages/server/src/routes.ts"
import { openServer, type Role } from "../packages/server/src/storage.ts"
import { openai } from "../packages/server/test/openai.ts"

export type Marker = { owner: string; where: string; text: string }
export type Captured = { person: string; from: string; text: string }
export type Reply = { status: number; body: any }
export type Person = {
  name: string; id: string; key: string; space: string
  runner: string; secret: string; code: string
  /** One that has finished, and one that is running. */
  done: string; running: string
}
export type Household = Awaited<ReturnType<typeof household>>

const madeUp = "00000000-0000-4000-8000-000000000000"

export async function household(t: TestContext) {
  const logs: string[] = []
  for (const kind of ["log", "error", "warn", "info"] as const) t.mock.method(console, kind, (...x: unknown[]) => { logs.push(x.join(" ")) })

  const ai = openai(t)
  const server = openServer(path.join(folder(t), "server"))
  const web = serve(server)
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  t.after(() => { web.closeAllConnections(); web.close(); server.close() })
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`

  const markers: Marker[] = []
  const mark = (owner: string, where: string) => {
    const text = `mark/+${randomBytes(9).toString("hex")}`
    markers.push({ owner, where, text })
    return text
  }

  /** Every answer the server gave, and whose key, secret or code asked for it. */
  const answers: Captured[] = []
  const who = new Map<string, string>()
  async function call(as: string | undefined, method: string, at: string, body?: unknown, signal?: AbortSignal): Promise<Reply> {
    const res = await fetch(base + at, {
      method, ...(signal ? { signal } : {}), headers: { connection: "close", ...(as ? { authorization: `Bearer ${as}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await res.text()
    // A pairing code stands for the person it was made for.
    const person = who.get(as ?? "") ?? who.get((body as { code?: string } | undefined)?.code ?? "") ?? "nobody"
    answers.push({ person, from: at, text: `${JSON.stringify([...res.headers])} ${text}` })
    return { status: res.status, body: JSON.parse(text) }
  }
  async function ok(as: string | undefined, method: string, at: string, body?: unknown): Promise<any> {
    const r = await call(as, method, at, body)
    assert.equal(r.status, 200, `${method} ${at}: ${JSON.stringify(r.body)}`)
    return r.body
  }

  let n = 0
  async function sync(p: Person, reports: Report[]): Promise<SyncResponse> {
    const body = await ok(p.secret, "POST", "/v1/runner/sync", { protocol: 1, record: { id: `record-${p.name}`, changes: 1 }, turn: { start: "t", n: n++ }, reports })
    return body
  }
  const command = (runner: string, text: string) => ({ runner, job: "j1", command: text, shell: "bash", level: "contained", hosts: [], timeoutMs: 60_000 })
  /** Queues a command, runs it on that person's runner and leaves it running or settled. */
  async function run(who: Person, on: Person, space: string, owner: string, finish: boolean): Promise<string> {
    const { id } = await ok(who.key, "POST", `/v1/spaces/${space}/commands`, command(on.runner, `echo ${mark(owner, "command")}`))
    const sent = await sync(on, open.get(on.name) ?? [])
    assert.deepEqual(sent.run.map((c) => c.id), [id])
    const report: Report = finish
      ? { id, space, state: "settled", outcome: { kind: "ended", exitCode: 0 }, output: { bytes: 9, head: mark(owner, "output"), tail: mark(owner, "end of the output") } }
      : { id, space, state: "running" }
    if (!finish) open.set(on.name, [...(open.get(on.name) ?? []), report])
    await sync(on, [...(open.get(on.name) ?? []), ...(finish ? [report] : []), { id: madeUp, space: "nowhere", state: "running" }]) // the last one so that it answers at once
    return id
  }
  const open = new Map<string, Report[]>()

  async function person(name: string, role: Role): Promise<Person> {
    const id = server.addPerson(name, role)
    const p = { name, id, key: openPairing(server).newKey(id), space: server.personalSpace(id) } as Person
    who.set(p.key, name)
    const { code } = await ok(p.key, "POST", "/v1/runners/code")
    who.set(code, name)
    const pair = await ok(undefined, "POST", "/v1/pair", { code, name: mark(name, "computer's name"), platform: "linux" })
    Object.assign(p, pair)
    who.set(p.secret, name)
    p.code = (await ok(p.key, "POST", "/v1/runners/code")).code
    who.set(p.code, name)
    for (const [where, text] of [["key", p.key], ["runner's secret", p.secret], ["pairing code", p.code]] as const) markers.push({ owner: name, where, text })
    return p
  }
  const people = { ana: await person("ana", "owner"), ben: await person("ben", "member"), gia: await person("gia", "guest") }
  for (const p of Object.values(people)) {
    p.done = await run(p, p, p.space, p.name, true)
    p.running = await run(p, p, p.space, p.name, false)
  }
  // Ana lets others use ChatGPT plans of their own. She and Ben are signed in to theirs, and Gia
  // isn't. The tokens end far in the future, so nothing asks to renew them.
  await ok(people.ana.key, "PUT", "/v1/chatgpt/others", { on: true })
  for (const p of [people.ana, people.ben]) {
    const signIn = JSON.stringify({ type: "oauth", access: mark(p.name, "ChatGPT token"), refresh: mark(p.name, "ChatGPT renewal token"), expires: Date.now() + 1e10, clientId: "c" })
    server.space(server.access(p.id, p.space)).prepare("INSERT INTO sign_ins (provider, sealed) VALUES ('openai', ?)").run(server.secrets.seal(signIn, `sign-in/${p.space}/openai`))
  }
  // Ana shares one computer with the project she and Ben are in.
  const project = server.addProject("Garden", [people.ana.id, people.ben.id])
  await ok(people.ana.key, "PUT", `/v1/runners/${people.ana.runner}/spaces/${project}`)
  const shared = await run(people.ben, people.ana, project, "project", true)

  /** A refused try has to look just like one for something that doesn't exist. */
  async function same(as: string, method: string, at: string, madeUpAt: string, body?: unknown): Promise<void> {
    const real = await call(as, method, at, body), none = await call(as, method, madeUpAt, body)
    assert.deepEqual(real, { status: 404, body: { error: "not found" } }, `${method} ${at}`)
    assert.deepEqual(none, real)
  }

  return {
    server, ai, people, project, shared, markers, logs, call, ok, same, sync, command, madeUp, open,
    /** All that each person can get out of the server, and what each one's computer was told. */
    async everything(): Promise<Captured[]> {
      const spaces = [project, ...Object.values(people).map((p) => p.space)]
      const ids = [shared, ...Object.values(people).flatMap((p) => [p.done, p.running])]
      for (const p of Object.values(people))
        for (const at of ["/v1/me", "/v1/runners", "/v1/chatgpt", "/v1/chatgpt/models", ...spaces.flatMap((s) => [`/v1/spaces/${s}/runners`, ...ids.map((id) => `/v1/spaces/${s}/commands/${id}`)])])
          await call(p.key, "GET", at)
      return [...answers]
    },
  }
}

/** Every other person's things, tried by each person who shouldn't get them. */
async function others(h: Household, f: (me: Person, them: Person) => Promise<void>): Promise<void> {
  const all = Object.values(h.people)
  for (const me of all) for (const them of all) if (me !== them) await f(me, them)
}

/** Who is signed in to a ChatGPT plan of their own. */
async function signedIn(h: Household): Promise<string[]> {
  const all = Object.values(h.people), answers = await Promise.all(all.map((p) => h.ok(p.key, "GET", "/v1/chatgpt")))
  return all.filter((_, i) => answers[i].signedIn).map((p) => p.name)
}

/** While it is off for others, they are all refused. A computer's secret, or nothing, is never enough. */
async function offForOthers(h: Household, method: string, at: string, body?: unknown): Promise<void> {
  const { ana, ben, gia } = h.people, asked = h.ai.sent.length, before = await signedIn(h)
  for (const none of [undefined, ana.secret, ben.secret, gia.secret]) assert.equal((await h.call(none, method, at, body)).status, 401)
  await h.ok(ana.key, "PUT", "/v1/chatgpt/others", { on: false })
  for (const p of [ben, gia])
    assert.deepEqual(await h.call(p.key, method, at, body), { status: 409, body: { error: "The owner hasn't turned on ChatGPT plans for others." } }, `${p.name}: ${method} ${at}`)
  await h.ok(ana.key, "PUT", "/v1/chatgpt/others", { on: true })
  assert.equal(h.ai.sent.length, asked)
  assert.deepEqual(await signedIn(h), before)
}

export const cases: Record<string, (h: Household) => Promise<void>> = {
  "pair": async (h) => {
    const { ana, ben } = h.people
    const { runner } = await h.ok(undefined, "POST", "/v1/pair", { code: ben.code, name: "spare", platform: "linux" })
    assert.ok((await h.ok(ben.key, "GET", "/v1/runners")).runners.some((r: any) => r.id === runner))
    assert.ok(!(await h.ok(ana.key, "GET", "/v1/runners")).runners.some((r: any) => r.id === runner))
    const used = await h.call(undefined, "POST", "/v1/pair", { code: ben.code, name: "x", platform: "x" })
    assert.deepEqual(used, await h.call(undefined, "POST", "/v1/pair", { code: "WRONG234", name: "x", platform: "x" }))
    assert.equal(used.status, 403)
  },
  "runner-sync": (h) => others(h, async (me, them) => {
    const before = await h.ok(them.key, "GET", `/v1/spaces/${them.space}/commands/${them.running}`)
    const end = { state: "settled", outcome: { kind: "ended", exitCode: 0 } } as const
    // Named with their space, with my own space, and one that doesn't exist: all three read the same.
    for (const [id, space] of [[them.running, them.space], [them.running, me.space], [h.madeUp, h.madeUp]] as const) {
      const answer = await h.sync(me, [...h.open.get(me.name)!, { id, space, ...end }])
      assert.deepEqual(answer, { run: [], stop: [], settled: [], notFound: [id] })
    }
    assert.deepEqual(await h.ok(them.key, "GET", `/v1/spaces/${them.space}/commands/${them.running}`), before)
    assert.equal((await h.call(me.key, "POST", "/v1/runner/sync", {})).status, 401)
  }),
  "runners": (h) => others(h, async (me, them) => {
    const { runners } = await h.ok(me.key, "GET", "/v1/runners")
    assert.ok(runners.some((r: any) => r.id === me.runner))
    assert.ok(!runners.some((r: any) => r.id === them.runner))
    assert.equal((await h.call(me.secret, "GET", "/v1/runners")).status, 401, "a runner's secret isn't a person's key")
    assert.equal((await h.call(undefined, "GET", "/v1/runners")).status, 401)
  }),
  "space-runners": async (h) => {
    await others(h, (me, them) => h.same(me.key, "GET", `/v1/spaces/${them.space}/runners`, `/v1/spaces/${h.madeUp}/runners`))
    await h.same(h.people.gia.key, "GET", `/v1/spaces/${h.project}/runners`, `/v1/spaces/${h.madeUp}/runners`)
    const { runners } = await h.ok(h.people.ben.key, "GET", `/v1/spaces/${h.project}/runners`)
    assert.deepEqual(runners.map((r: any) => r.id), [h.people.ana.runner])
    // A Windows computer can't work for two people. The list says so, and the queue refuses.
    const { ana, ben } = h.people
    const pc = await h.ok(undefined, "POST", "/v1/pair", { code: (await h.ok(ana.key, "POST", "/v1/runners/code")).code, name: "pc", platform: "win32" })
    await h.ok(ana.key, "PUT", `/v1/runners/${pc.runner}/spaces/${h.project}`)
    const listed = (await h.ok(ben.key, "GET", `/v1/spaces/${h.project}/runners`)).runners
    assert.deepEqual(listed.map((r: any) => [r.id === pc.runner, r.unusable !== undefined]).sort(), [[false, false], [true, true]])
    assert.equal((await h.call(ben.key, "POST", `/v1/spaces/${h.project}/commands`, h.command(pc.runner, "echo x"))).status, 409)
  },
  "runner-code": async (h) => {
    assert.equal((await h.call(h.people.ana.secret, "POST", "/v1/runners/code")).status, 401)
  },
  "runner-remove": (h) => others(h, async (me, them) => {
    await h.same(me.key, "DELETE", `/v1/runners/${them.runner}`, `/v1/runners/${h.madeUp}`)
    assert.ok((await h.ok(them.key, "GET", "/v1/runners")).runners.some((r: any) => r.id === them.runner))
  }),
  "runner-offer": async (h) => {
    await others(h, async (me, them) => {
      await h.same(me.key, "PUT", `/v1/runners/${them.runner}/spaces/${me.space}`, `/v1/runners/${h.madeUp}/spaces/${me.space}`)
      await h.same(me.key, "PUT", `/v1/runners/${me.runner}/spaces/${them.space}`, `/v1/runners/${me.runner}/spaces/${h.madeUp}`)
    })
    await h.same(h.people.gia.key, "PUT", `/v1/runners/${h.people.gia.runner}/spaces/${h.project}`, `/v1/runners/${h.people.gia.runner}/spaces/${h.madeUp}`)
  },
  "runner-withdraw": (h) => others(h, (me, them) =>
    h.same(me.key, "DELETE", `/v1/runners/${them.runner}/spaces/${h.project}`, `/v1/runners/${h.madeUp}/spaces/${h.project}`)),
  "me": (h) => others(h, async (me) => {
    assert.deepEqual(await h.ok(me.key, "GET", "/v1/me"), { person: me.id, space: me.space })
  }),
  "command-queue": async (h) => {
    await others(h, async (me, them) => {
      await h.same(me.key, "POST", `/v1/spaces/${them.space}/commands`, `/v1/spaces/${h.madeUp}/commands`, h.command(them.runner, "echo x"))
      const at = `/v1/spaces/${me.space}/commands`
      const theirs = await h.call(me.key, "POST", at, h.command(them.runner, "echo x"))
      assert.deepEqual(theirs, { status: 404, body: { error: "not found" } }, `${me.name} used ${them.name}'s computer`)
      assert.deepEqual(await h.call(me.key, "POST", at, h.command(h.madeUp, "echo x")), theirs)
    })
    // In the project Ben may use Ana's computer, but only contained.
    const { ben, ana } = h.people
    for (const level of ["ask", "trusted"])
      assert.equal((await h.call(ben.key, "POST", `/v1/spaces/${h.project}/commands`, { ...h.command(ana.runner, "echo x"), level })).status, 409)
  },
  "command": async (h) => {
    await others(h, async (me, them) => {
      await h.same(me.key, "GET", `/v1/spaces/${them.space}/commands/${them.done}`, `/v1/spaces/${h.madeUp}/commands/${h.madeUp}`)
      await h.same(me.key, "GET", `/v1/spaces/${me.space}/commands/${them.done}`, `/v1/spaces/${me.space}/commands/${h.madeUp}`)
    })
    // Sharing a project shows Ben the project's commands, not Ana's own on the same computer.
    const { ana, ben, gia } = h.people
    await h.ok(ben.key, "GET", `/v1/spaces/${h.project}/commands/${h.shared}`)
    await h.same(ben.key, "GET", `/v1/spaces/${h.project}/commands/${ana.done}`, `/v1/spaces/${h.project}/commands/${h.madeUp}`)
    await h.same(gia.key, "GET", `/v1/spaces/${h.project}/commands/${h.shared}`, `/v1/spaces/${h.madeUp}/commands/${h.shared}`)
  },
  "command-stop": (h) => others(h, async (me, them) => {
    await h.same(me.key, "POST", `/v1/spaces/${them.space}/commands/${them.running}/stop`, `/v1/spaces/${h.madeUp}/commands/${h.madeUp}/stop`)
    await h.same(me.key, "POST", `/v1/spaces/${me.space}/commands/${them.running}/stop`, `/v1/spaces/${me.space}/commands/${h.madeUp}/stop`)
    const answer = await h.sync(them, [...h.open.get(them.name)!, { id: h.madeUp, space: "nowhere", state: "running" }])
    assert.deepEqual(answer.stop, [])
  }),
  "chatgpt": async (h) => {
    assert.deepEqual(await signedIn(h), ["ana", "ben"])
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/chatgpt")).status, 401)
  },
  "chatgpt-others": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/chatgpt/others"
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at, { on: false })).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", at, { on: false })).status, 409)
    assert.equal((await h.call(ana.key, "PUT", at, { on: "yes" })).status, 400)
    assert.equal((await h.ok(gia.key, "GET", "/v1/chatgpt")).allowed, true)
    await h.ok(ana.key, "PUT", at, { on: false })
    for (const p of [ben, gia]) {
      assert.equal((await h.call(p.key, "PUT", at, { on: true })).status, 409)
      assert.equal((await h.ok(p.key, "GET", "/v1/chatgpt")).allowed, false)
    }
    await h.ok(ana.key, "PUT", at, { on: true })
  },
  "chatgpt-models": async (h) => {
    const at = "/v1/chatgpt/models"
    await offForOthers(h, "GET", at)
    for (const p of [h.people.ana, h.people.ben]) {
      const before = h.ai.sent.length
      assert.ok((await h.ok(p.key, "GET", at)).models.length > 0)
      assert.deepEqual(h.ai.sent.slice(before).map((s) => h.markers.find((m) => m.text === s.token)?.owner), [p.name])
    }
    const before = h.ai.sent.length
    assert.equal((await h.call(h.people.gia.key, "GET", at)).status, 409) // she has no plan
    assert.equal(h.ai.sent.length, before)
  },
  "chatgpt-check": async (h) => {
    const { ana, ben, gia } = h.people, ask = { model: "gpt-5.4" }
    await offForOthers(h, "POST", "/v1/chatgpt/check", ask)
    for (const p of [ana, ben]) {
      const before = h.ai.asks().length
      await h.ok(p.key, "POST", "/v1/chatgpt/check", ask)
      const used = h.ai.asks().slice(before).map((s) => h.markers.find((m) => m.text === s.token)?.owner)
      assert.ok(used.length > 0 && used.every((owner) => owner === p.name), `${p.name} used the plan of ${used}`)
    }
    const before = h.ai.sent.length
    assert.equal((await h.call(gia.key, "POST", "/v1/chatgpt/check", ask)).status, 409) // she has none
    assert.equal(h.ai.sent.length, before)
  },
  // Two people signing in at once are tried in chatgpt.test.ts, since a sign-in holds a port of the whole computer.
  "chatgpt-sign-in": (h) => offForOthers(h, "POST", "/v1/chatgpt/sign-in"),
  "chatgpt-finish": (h) => offForOthers(h, "POST", "/v1/chatgpt/sign-in/finish", { address: "http://127.0.0.1:1455/auth/callback?code=x&state=y" }),
  "chatgpt-sign-out": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/chatgpt", before = await signedIn(h)
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "DELETE", at)).status, 401)
    await h.ok(gia.key, "DELETE", at)
    assert.deepEqual(await signedIn(h), before)
    await h.ok(ben.key, "DELETE", at)
    assert.deepEqual(await signedIn(h), ["ana"])
    const told = h.ai.sent.filter((s) => s.url.endsWith("/revoke")).map((s) => h.markers.find((m) => m.text === s.body.token)?.owner)
    assert.deepEqual(told, ["ben"])
  },
}
