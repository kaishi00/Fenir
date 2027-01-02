// Scheduled tasks that change code: each run works in a copy of its own, from the newest state.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { parseSchedules, type Schedule } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { readOutside } from "../src/outside.ts"
import { model } from "./app.ts"
import { g, home, type Step } from "./coding.ts"

async function setup(t: TestContext, o: Parameters<typeof home>[1] = {}) {
  const h = await home(t, o), { a, ana, chat } = h, bot = (await a.bots(ana))[0]!, id = randomUUID()
  await h.add()
  await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { model })
  await a.ok(ana, "PUT", "/v1/zone", { zone: "UTC" })
  const all = async (): Promise<Schedule[]> => parseSchedules(await a.ok(ana, "GET", "/v1/schedules?all=true")).schedules
  const runs = async (of = id) => (await a.ok(ana, "GET", `/v1/schedules/${of}`)).comings.map((c: { run: { task: string; how: string | null } }) => c.run) as { task: string; how: string | null }[]
  return {
    ...h, bot, id, all, runs,
    set: (job: object = {}) => a.call(ana, "POST", "/v1/schedules", { id, bot: bot.id, chat, words: "Say which tea is missing from the list", at: "2030-01-05T07:00", repeat: { unit: "day", every: 1 }, job: { title: "Tidy the tea", repository: h.repository, ...job } }),
    /** Does it now, and gives its task once that is over. */
    now: async (...calls: Step[]): Promise<string> => {
      h.steps.push(...calls)
      await a.ok(ana, "POST", `/v1/schedules/${id}/turn`, { what: "try" })
      await until("the run's end", async () => (await runs())[0]!.how !== null)
      return (await runs())[0]!.task
    },
  }
}

describe("scheduled tasks that change code", { tags: ["schedule.code"] }, () => {
  test("each run has a copy and a branch of its own, which begins with the newest state", async (t) => {
    const h = await setup(t)
    assert.equal((await h.set()).status, 200)
    const one = await h.now({ name: "read_file", input: { path: "tea.txt" } })
    assert.match(h.results(one).join(), /two/)
    fs.writeFileSync(path.join(h.dir, "tea.txt"), "three\n")
    g(h.dir, "commit", "-qam", "Three")
    const two = await h.now({ name: "read_file", input: { path: "tea.txt" } }), [a, b] = [await h.of(one), await h.of(two)]
    assert.match(h.results(two).join(), /three/)
    assert.deepEqual([a.code?.repository, b.code?.repository, a.code?.branch === b.code?.branch], [h.repository, h.repository, false])
  })

  test("once the repository is removed, or its bot may run no commands, a run fails and says why, without asking a model", async (t) => {
    const h = await setup(t)
    await h.set()
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { commands: "off" })
    const asked = h.a.ai.asked.length, first = await h.now()
    assert.match(JSON.stringify(await h.a.messages(h.ana, first)), /may not run commands\. So nothing was done/)
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { commands: "contained" })
    await h.a.ok(h.ana, "DELETE", `/v1/repositories/${h.repository}`)
    const second = await h.now()
    assert.match(JSON.stringify(await h.a.messages(h.ana, second)), /was removed from Fenir\. So nothing was done/)
    assert.deepEqual([(await h.runs()).map((r) => r.how), h.a.ai.asked.length], [["failed", "failed"], asked])
    assert.equal((await h.a.ok(h.ana, "GET", "/v1/inbox")).runs.length, 2)
  })

  test("once the bot that set up a follow-up is deleted, its run fails and says so, and the person's other schedules go on", async (t) => {
    const h = await setup(t), { a, ana } = h, nova = randomUUID(), follow = randomUUID(), at = new Date(Date.now() + 60_000).toISOString().slice(0, 16)
    await a.ok(ana, "POST", "/v1/bots", { id: nova, name: "Nova", model })
    await a.ok(ana, "PATCH", `/v1/bots/${nova}`, { commands: "contained" })
    await h.set({ act: "Look again", by: nova })
    await a.ok(ana, "POST", "/v1/schedules", { id: follow, bot: h.bot.id, chat: h.chat, words: "Say which tea is missing", at, job: { title: "Tidy the tea again", repository: h.repository, act: "Look again", by: nova } })
    a.db(ana).prepare("UPDATE schedules SET parent = ? WHERE id = ?").run(h.id, follow)
    await a.ok(ana, "DELETE", `/v1/bots/${nova}`, { name: "Nova" })
    h.clock.ahead = 120_000
    await a.ok(ana, "PUT", "/v1/zone", { zone: "Europe/Lisbon" }) // it looks at the clock again
    await until("the run's end", async () => (await h.runs(follow))[0]?.how === "failed")
    assert.match(JSON.stringify(await a.messages(ana, (await h.runs(follow))[0]!.task)), /is deleted, and it may do only what that one may\. So nothing was done/)
    assert.ok((await a.ok(ana, "GET", "/v1/inbox")).runs.length > 0)
  })

  test("a bot without commands, and a repository that isn't there, are refused", async (t) => {
    const h = await setup(t)
    assert.match(JSON.stringify((await h.set({ repository: randomUUID() })).body), /removed from Fenir/)
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { commands: "off" })
    assert.match(JSON.stringify((await h.set()).body), /may not run commands/)
    assert.deepEqual(await h.all(), [])
  })

  test("an older app takes the repository away only if it says so", async (t) => {
    const h = await setup(t)
    await h.set()
    const change = async (job: object) => (await h.a.ok(h.ana, "PATCH", `/v1/schedules/${h.id}`, { job: { title: "Tea", ...job } })).schedule.job.repository
    assert.deepEqual([await change({}), await change({ repository: null })], [h.repository, undefined])
  })

  test("a bot sets one by the repository's name, twice is one, and another repository that the person named is added", async (t) => {
    const h = await setup(t), { a, ana, chat } = h, task = (repository: string) => ({ name: "reminder", input: { do: "set", at: "2030-01-05T07:00", repeat: { unit: "week" }, text: "Update what the kitchen needs", quote: "each week update what the kitchen needs", task: { title: "Kitchen updates", repository } } })
    const say = async (words: string, ...calls: object[]) => { a.ai.next.push(...calls.map((c) => [c] as never)); await a.send(ana, chat, words); await a.answered(ana, chat) }
    await say("Please each week update what the kitchen needs", task("Kitchen"))
    await say("And once more: each week update what the kitchen needs", task("kitchen"))
    const [s, ...more] = await h.all()
    assert.deepEqual([s!.state, s!.job!.repository, more.length], ["on", h.repository, 0])
    assert.match(JSON.stringify(a.ai.asked.at(-1)!.messages), /It is set already: .*in the repository kitchen/)
    const garden = path.join(path.dirname(h.dir), "garden")
    fs.mkdirSync(garden)
    g(garden, "init", "-q", "-b", "main"); g(garden, "commit", "-q", "--allow-empty", "-m", "Begin")
    await say(`Please each week update what the kitchen needs, in ${garden}`, task(garden))
    const added = (await a.ok(ana, "GET", "/v1/repositories")).repositories.find((r: { name: string }) => r.name === "garden")
    assert.deepEqual((await h.all()).map((x) => x.job!.repository).sort(), [h.repository, added.id].sort())
  })

  test("once a bot read something from outside, the person sees where else what follows may work before it counts, and what they didn't name is refused", async (t) => {
    const h = await setup(t), { a, ana, chat } = h, garden = path.join(path.dirname(h.dir), "garden"), other = randomUUID(), db = a.db(ana)
    fs.mkdirSync(garden)
    g(garden, "init", "-q", "-b", "main"); g(garden, "commit", "-q", "--allow-empty", "-m", "Begin")
    await a.ok(ana, "POST", "/v1/repositories", { id: other, folder: garden, setup: "", files: [] })
    const { ask } = a.ai, quote = "each week update what the kitchen needs"
    let next: object | undefined
    a.ai.ask = async (r) => {
      if (!next || !r.tools.some((x) => x.name === "reminder")) return ask(r)
      const input = next as Record<string, unknown>
      next = undefined
      readOutside(db, db.prepare("SELECT id FROM messages WHERE chat = ? AND state = 'writing'").get(chat)!.id as string)
      return { text: "", calls: [{ id: randomUUID(), name: "reminder", input }], tokens: { input: 20, output: 5, cached: 0 }, cut: false, kept: "{}" }
    }
    const say = async (words: string, input: object) => { next = input; await a.send(ana, chat, words); await a.answered(ana, chat) }
    const set = (also?: string[]) => ({ do: "set", at: "2030-01-05T07:00", repeat: { unit: "week" }, text: "Update what the kitchen needs", quote, task: { title: "Kitchen updates", repository: "kitchen", act: "Update what the kitchen needs again", ...(also ? { also } : {}) } })
    await say(`Please ${quote}`, set(["garden"]))
    assert.deepEqual(await h.all(), [])
    await say(`Please ${quote}, and leave garden alone`, set(["garden"]))
    const [asked] = await h.all()
    assert.deepEqual([asked!.state, asked!.job!.also], ["proposed", [other]])
    await a.ok(ana, "POST", `/v1/schedules/${asked!.id}/answer`, { answer: "declined", version: asked!.version })
    await say(`Please ${quote}, and leave garden alone`, set())
    const on = (await h.all()).find((s) => s.state === "on")!
    await say(`Please ${quote}, and leave garden alone`, { do: "change", code: `r-${on.id.slice(0, 8)}`, quote, task: { also: ["garden"] } })
    const now = (await h.all()).find((s) => s.id === on.id)!
    assert.deepEqual([on.job!.also, now.job!.also, now.wants?.set?.job?.also], [undefined, undefined, [other]])
  })

  test("what the person allows for a follow-up, or at what it came from, counts for what comes of it, as long as they leave it there", async (t) => {
    const h = await setup(t), { a, ana, chat } = h, garden = path.join(path.dirname(h.dir), "garden"), other = randomUUID(), follow = randomUUID()
    fs.mkdirSync(garden)
    g(garden, "init", "-q", "-b", "main"); g(garden, "commit", "-q", "--allow-empty", "-m", "Begin")
    await a.ok(ana, "POST", "/v1/repositories", { id: other, folder: garden, setup: "", files: [] })
    const act = "Look again later if the list still misses a tea", words = "Say which tea is missing from the list"
    await h.set({ act })
    await a.ok(ana, "POST", "/v1/schedules", { id: follow, bot: h.bot.id, chat, words, at: "2030-01-06T07:00", repeat: { unit: "day", every: 1 }, job: { title: "Tidy the tea again", repository: h.repository, act } })
    a.db(ana).prepare("UPDATE schedules SET parent = ? WHERE id = ?").run(h.id, follow)
    const quote = "what follows from Tidy the tea again may work in garden too"
    a.ai.next.push([{ name: "reminder", input: { do: "change", code: `r-${follow.slice(0, 8)}`, quote, task: { also: ["garden"] } } }] as never)
    await a.send(ana, chat, `Please change it, ${quote}`)
    await a.answered(ana, chat)
    const one = async (id: string) => (await h.all()).find((s) => s.id === id)!
    assert.deepEqual([(await one(follow)).job!.also, (await one(h.id)).job!.also, a.db(ana).prepare("SELECT parent FROM schedules WHERE id = ?").get(follow)!.parent], [[other], undefined, h.id])
    const { ask } = a.ai
    let at: string | undefined
    a.ai.ask = async (r) => {
      if (!at || r.system.includes("# The task") || !r.tools.some((x) => x.name === "reminder")) return ask(r)
      const input = { do: "set", at, text: "Say which tea is still missing from the list", task: { title: "Tidy the tea once more", repository: "garden" } }
      at = undefined
      return { text: "", calls: [{ id: randomUUID(), name: "reminder", input }], tokens: { input: 20, output: 5, cached: 0 }, cut: false, kept: "{}" }
    }
    const acts = async (when: string) => {
      const before = (await a.messages(ana, h.bot.chat)).length
      at = when
      await a.ok(ana, "POST", `/v1/schedules/${follow}/turn`, { what: "try" })
      await until("the bot's answer", async () => { const all = await a.messages(ana, h.bot.chat), last = all.at(-1); return at === undefined && all.length > before && last?.from === "model" && last.state === "done" })
      return (await h.all()).filter((s) => s.id !== h.id && s.id !== follow).map((s) => [s.job!.repository, s.state])
    }
    assert.deepEqual(await acts("2030-01-08T09:00"), [[other, "on"]])
    const said = async (also: string[]) => { await a.ok(ana, "PATCH", `/v1/schedules/${h.id}`, { job: { title: "Tidy the tea", act, also } }) }
    a.db(ana).prepare("UPDATE schedules SET job = json_remove(job, '$.also') WHERE id = ?").run(follow)
    assert.equal((await acts("2030-01-09T09:00")).length, 1, "no other one")
    // What they allow at the task that it came from counts for it too, as it is now, and it has no copy of that.
    await said([other])
    const [made] = (await acts("2030-01-10T09:00")).slice(1)
    assert.deepEqual([made, (await h.all()).filter((s) => s.id !== h.id).flatMap((s) => s.job!.also ?? [])], [[other, "on"], []])
    await said([])
    assert.equal((await acts("2030-01-11T09:00")).length, 2, "taken back there")
    // Changed by the person, it stands on its own, with only what they allowed there.
    await said([other])
    await a.ok(ana, "PATCH", `/v1/schedules/${follow}`, { at: "2030-01-06T08:00" })
    assert.equal((await one(follow)).job!.also, undefined)
    assert.equal((await acts("2030-01-12T09:00")).length, 2, "what they allow elsewhere doesn't reach it any more")
    a.db(ana).prepare("UPDATE schedules SET parent = ? WHERE id = ?").run(h.id, follow)
    await a.ok(ana, "PATCH", `/v1/schedules/${follow}`, { job: { title: "Tidy the tea again", act, also: [] } })
    assert.deepEqual([(await one(follow)).job!.also, (await acts("2030-01-13T09:00")).length], [undefined, 2])
    await a.ok(ana, "PATCH", `/v1/schedules/${follow}`, { job: { title: "Tidy the tea again", act, also: [other] } })
    assert.equal((await acts("2030-01-14T09:00")).length, 3, "what they allow there does")
  })

  test("another person's repository is never one where what follows may work", { tags: ["household.isolation"] }, async (t) => {
    const h = await setup(t), { a, ana } = h, ben = a.person("Ben"), theirs = randomUUID(), name = "garden"
    a.db(ben).prepare("INSERT INTO repositories (id, name, address, base, remote, setup, sites, files, created) VALUES (?, ?, 'https://example.org/garden', 'main', 'https://example.org/garden', '', '[]', '[]', 1)").run(theirs, name)
    await h.set({ act: "Look again later if the list in garden still misses a tea", also: [theirs] })
    const { ask } = a.ai, before = (await a.messages(ana, h.bot.chat)).length, asks = [name, theirs, "https://example.org/garden"]
    let did = false
    a.ai.ask = async (r) => {
      if (did || r.system.includes("# The task") || !r.tools.some((x) => x.name === "reminder")) return ask(r)
      did = true
      return { text: "", calls: asks.map((repository, i) => ({ id: `f${i}`, name: "reminder", input: { do: "set", at: `2030-01-0${i + 7}T09:00`, text: "Say which tea is still missing from the list", task: { title: "Tidy the tea again", repository } } })), tokens: { input: 20, output: 5, cached: 0 }, cut: false, kept: "{}" }
    }
    await h.now()
    await until("the bot's answer", async () => { const all = await a.messages(ana, h.bot.chat), last = all.at(-1); return all.length > before && last?.from === "model" && last.state === "done" })
    assert.ok(did)
    assert.deepEqual((await h.all()).map((s) => [s.id, s.job!.repository]), [[h.id, h.repository]])
    assert.deepEqual((await a.ok(ana, "GET", "/v1/repositories")).repositories.map((r: { id: string }) => r.id), [h.repository])
    assert.equal(a.db(ben).prepare("SELECT count(*) AS n FROM schedules").get()!.n, 0)
  })

  test("a run that fails at once counts, and the schedule stays paused after the number of failures that was set", async (t) => {
    const h = await setup(t), { a, ana } = h
    await a.ok(ana, "PUT", "/v1/schedules/fails", { fails: 1 })
    await a.ok(ana, "POST", "/v1/schedules", { id: h.id, bot: h.bot.id, chat: h.chat, words: "Say which tea is missing", at: new Date(Date.now() + 60_000).toISOString().slice(0, 16), repeat: { unit: "minute", every: 1 }, job: { title: "Tidy the tea", repository: h.repository } })
    await a.ok(ana, "DELETE", `/v1/repositories/${h.repository}`)
    h.clock.ahead = 120_000
    await a.ok(ana, "PUT", "/v1/zone", { zone: "Europe/Lisbon" }) // it looks at the clock again
    await until("the pause", async () => (await h.all())[0]!.state === "paused", 90_000)
    assert.deepEqual([(await h.all())[0]!.next, (await h.runs()).map((r) => r.how)], [null, ["failed"]])
  })

  test("a bot saves where else what follows may work, if the person asked for that", async (t) => {
    const h = await setup(t), { a, ana, chat } = h, garden = path.join(path.dirname(h.dir), "garden"), other = randomUUID()
    fs.mkdirSync(garden)
    g(garden, "init", "-q", "-b", "main"); g(garden, "commit", "-q", "--allow-empty", "-m", "Begin")
    await a.ok(ana, "POST", "/v1/repositories", { id: other, folder: garden, setup: "", files: [] })
    a.ai.next.push([{ name: "reminder", input: { do: "set", at: "2030-01-05T07:00", repeat: { unit: "week" }, text: "Update what the kitchen needs", quote: "each week update what the kitchen needs", task: { title: "Kitchen updates", repository: "kitchen", act: "Update garden too if a herb is missing", also: ["garden"] } } }] as never)
    await a.send(ana, chat, "Please each week update what the kitchen needs, and if a herb is missing, set a follow-up that updates garden too")
    await a.answered(ana, chat)
    const [s] = await h.all()
    assert.deepEqual([s!.state, s!.job!.repository, s!.job!.also], ["on", h.repository, [other]])
    const change = async (job: object) => (await a.ok(ana, "PATCH", `/v1/schedules/${s!.id}`, { job: { title: "Tea", act: "Update it", ...job } })).schedule.job.also
    assert.deepEqual([await change({}), await change({ also: [] })], [[other], undefined])
  })

  test("what its bot sets to follow up on a result works in the same repository", async (t) => {
    const h = await setup(t), { a, ana } = h
    await h.set({ act: "Look again later if the list still misses a tea" })
    const before = (await a.messages(ana, h.bot.chat)).length
    const { ask } = a.ai
    let did = false
    a.ai.ask = async (r) => {
      if (did || r.system.includes("# The task") || !r.tools.some((x) => x.name === "reminder")) return ask(r)
      did = true
      return { text: "", calls: [{ id: "f1", name: "reminder", input: { do: "set", at: "2030-01-08T09:00", text: "Say which tea is still missing from the list", task: { title: "Tidy the tea again" } } }], tokens: { input: 20, output: 5, cached: 0 }, cut: false, kept: "{}" }
    }
    await h.now()
    await until("the bot's answer", async () => { const all = await a.messages(ana, h.bot.chat), last = all.at(-1); return all.length > before && last?.from === "model" && last.state === "done" })
    const [next, ...more] = (await h.all()).filter((s) => s.id !== h.id)
    assert.deepEqual([next?.job?.repository, next?.state, more.length], [h.repository, "on", 0])
  })

  test("a result never moves the work to another repository: one that the person mentioned takes their yes, one that they allowed needs none, and about any other nobody is asked", async (t) => {
    for (const [act, named, allowed] of [["Look again later if the list still misses a tea", false, false], ["Look again later if the list still misses a tea, but leave garden alone", true, false], ["Look again later if the list still misses a tea", true, true]] as const) {
      const h = await setup(t), { a, ana } = h, garden = path.join(path.dirname(h.dir), "garden"), other = randomUUID()
      fs.mkdirSync(garden)
      g(garden, "init", "-q", "-b", "main"); g(garden, "commit", "-q", "--allow-empty", "-m", "Begin")
      await a.ok(ana, "POST", "/v1/repositories", { id: other, folder: garden, setup: "", files: [] })
      await h.set({ act, ...(allowed ? { also: [other] } : {}) })
      const { ask } = a.ai, before = (await a.messages(ana, h.bot.chat)).length
      let did = false
      a.ai.ask = async (r) => {
        if (did || r.system.includes("# The task") || !r.tools.some((x) => x.name === "reminder")) return ask(r)
        did = true
        const task = { title: "Tidy the tea again", repository: "garden" }, call = (id: string, input: object) => ({ id, name: "reminder", input: input as Record<string, unknown> })
        return { text: "", calls: [call("f1", { do: "set", at: "2030-01-08T09:00", text: "Say which tea is still missing from the list", task }), call("f2", { do: "change", code: `r-${h.id.slice(0, 8)}`, task: { repository: "garden" } })], tokens: { input: 20, output: 5, cached: 0 }, cut: false, kept: "{}" }
      }
      await h.now()
      await until("the bot's answer", async () => { const all = await a.messages(ana, h.bot.chat), last = all.at(-1); return all.length > before && last?.from === "model" && last.state === "done" })
      const own = (await h.all()).find((s) => s.id === h.id)!, more = (await h.all()).filter((s) => s.id !== h.id)
      if (allowed) { assert.deepEqual([own.job!.repository, own.wants, more.map((s) => [s.job!.repository, s.state])], [other, null, [[other, "on"]]]); continue }
      assert.deepEqual([own.job!.repository, own.wants?.set?.job?.repository], [h.repository, named ? other : undefined])
      assert.deepEqual(more.map((s) => [s.job!.repository, s.state]), named ? [[other, "proposed"]] : [])
      if (!named) { assert.match(h.results(h.bot.chat).join(), /a result can't choose one/); continue }
      await a.ok(ana, "POST", `/v1/schedules/${more[0]!.id}/answer`, { answer: "done", version: more[0]!.version })
      assert.equal((await h.all()).find((s) => s.id === more[0]!.id)!.state, "on")
    }
  })

  test("with a check first, a copy is only made when that found something", async (t) => {
    const h = await setup(t, { level: "trusted" })
    await h.set({ check: { command: "echo old tea", sites: [], minutes: null } })
    const found = await h.now({ name: "read_file", input: { path: "tea.txt" } })
    assert.match(h.results(found).join(), /two/)
    await h.a.ok(h.ana, "PATCH", `/v1/schedules/${h.id}`, { job: { title: "Tea", check: { command: "true", sites: [], minutes: null } } })
    assert.equal(await h.now(), null)
  })
})
