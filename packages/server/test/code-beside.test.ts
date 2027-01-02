// Tasks that work in one repository at the same time, or one after the other: with what each begins, and what it hears of the others.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { until } from "../../runner/test/helpers.ts"
import { apartIn, leftOut } from "../src/code/beside.ts"
import { g, home, write, type Step } from "./coding.ts"

type Plan = (Step | string | (() => Promise<void> | void))[]
const helper = (title: string): Step => ({ name: "start_helper", input: { title, goal: `follow ${title}` } })
const update: Step = { name: "repository", input: { do: "update" } }, tea = (line: string) => write("tea.txt", `one\n${line}\n`)
/** Each copy takes some fifteen starts of Git, and a busy Windows computer needs seconds for them: five tasks took 44 to 66 seconds there, with the checks after them. */
const long = 240_000
/** In a plan, a function is done before the next step, such as to wait for another task. */
async function kitchen(t: TestContext, o: Parameters<typeof home>[1] = {}) {
  const h = await home(t, o), { a, ana, chat, repository } = h, db = a.db(ana), { ask } = a.ai, all: Record<string, Plan> = {}
  await h.add()
  a.ai.ask = async (r) => {
    const title = /# The task\n\nfollow (\w+)/.exec(r.system)?.[1], plan = title === undefined || !r.tools.length ? undefined : all[title]
    if (!plan) return ask(r)
    while (typeof plan[0] === "function") await (plan.shift() as () => Promise<void>)()
    a.ai.plans.set(title!, [plan.shift() as Step | string ?? "hang"])
    return ask(r)
  }
  const id = (title: string) => db.prepare("SELECT id FROM chats WHERE title = ?").get(title)?.id as string, at = (title: string) => h.work(id(title))
  return {
    ...h, db, id, at,
    /** The bot starts these for one thing, in this order. Gives what it is told once all have ended. */
    async group(plans: Record<string, Plan>, after: Record<string, string[]> = {}): Promise<string> {
      const named = Object.keys(plans), starts = named.filter((x) => !Object.values(plans).some((p) => p.some((s) => typeof s === "object" && s.name === "start_helper" && s.input.title === x)))
      Object.assign(all, plans)
      a.ai.next.push(starts.map((title) => ({ name: "start_task", input: { title, goal: `follow ${title}`, then: "Tell them", repository: "kitchen", ...(after[title] ? { after: after[title] } : {}) } })))
      await a.send(ana, chat, `Do these in ${repository}`)
      const told = () => a.ai.asked.map((r) => r.messages.at(-1)).find((m) => m?.from === "person" && m.text.includes("All the tasks that you started for this have ended"))
      await until("the end of all", () => told() !== undefined, long)
      return (told() as { text: string }).text
    },
    /** In an answer of its own, the bot starts this one. Gives what its tool said. */
    async later(title: string, plan: Plan, input: Record<string, unknown>): Promise<string> {
      if ((await a.messages(ana, chat)).length) await a.answered(ana, chat)
      all[title] = plan
      const before = h.results(chat).length
      a.ai.next.push([{ name: "start_task", input: { title, goal: `follow ${title}`, ...input } }])
      await a.send(ana, chat, "And now this")
      await until("what its tool said", () => h.results(chat).length > before && h.results(chat).at(-1) !== "null", long)
      await a.answered(ana, chat)
      return h.results(chat).at(-1)!
    },
    plan: (title: string, plan: Plan) => { all[title] = plan },
    code: (title: string) => `t-${id(title).slice(0, 8)}`,
    done: (title: string) => until(`the end of ${title}`, () => id(title) !== undefined && db.prepare("SELECT state FROM tasks WHERE chat = ?").get(id(title))?.state === "done", long),
    made: (title: string, file: string) => until(`${file} of ${title}`, () => id(title) !== undefined && fs.existsSync(path.join(at(title), file)), long),
    /** What its tools gave, one after the other. */
    gave: (title: string) => h.results(id(title)),
    merge: (title: string, other: string) => { const b = db.prepare("SELECT branch FROM copies WHERE chat = ?").get(id(other))!.branch as string; g(at(title), "add", "-A"); g(at(title), "commit", "-qm", title, "--allow-empty"); try { g(at(title), "merge", "-q", "--no-edit", b) } catch { fs.writeFileSync(path.join(at(title), "tea.txt"), "one\nall\n"); g(at(title), "commit", "-aqm", "Both") } },
  }
}

describe("a task that waits for others in its repository", { tags: ["code.after"] }, () => {
  test("begins with what they did, in their order, and what doesn't go together is the first thing it hears", async (t) => {
    const h = await kitchen(t)
    await h.group({
      A: [tea("A"), write("a.txt", "a\n"), "say A done"], B: [() => h.done("A"), tea("B"), write("b.txt", "b\n"), "say B done", "say B done, apart"], C: [write("c.txt", "c\n"), "say C done"],
      D: [write("d.txt", "d\n"), () => h.merge("D", "B"), "say D done"], E: [write("e.txt", "e\n"), "say E done"],
    }, { D: ["A", "B", "C"], E: ["D"] })
    const [first] = h.gave("D")
    assert.match(first!, /^Your copy begins with the changes of "A" and "C"\.\nThe changes of "B" aren't in it, because the same places were changed in tea\.txt\. Do this first: merge fenir\/b-\w+, which is in your copy, and keep what both are for\.\n\nMade d\.txt/)
    assert.equal(h.gave("D").filter((x) => x.includes("Your copy begins")).length, 1)
    // Its person sees that too, and nothing where all of it went together.
    assert.deepEqual([(await h.changes(h.id("D"))).apart, (await h.changes(h.id("E"))).apart], [[{ title: "B", files: ["tea.txt"] }], []])
    // What the folder's address has is another thing than what the folder has.
    assert.deepEqual(leftOut(h.a.db(h.ana), JSON.stringify([{ chat: null, files: ["a.txt"], branch: "elsewhere/main" }, { chat: null, files: ["b.txt"] }])), [{ title: null, files: ["a.txt"], elsewhere: true }, { title: null, files: ["b.txt"] }])
    assert.match(h.gave("E")[0]!, /^Your copy begins with the changes of "D"\.\n\n/)
    assert.deepEqual(["a", "b", "c", "d", "e"].map((x) => fs.existsSync(path.join(h.at("E"), `${x}.txt`))), [true, true, true, true, true])
    assert.ok(!fs.existsSync(path.join(h.dir, "a.txt")))
    // All of it is what the person brings in with the last one.
    const { now, files } = await h.changes(h.id("E"))
    assert.deepEqual(files.map((f) => f.path).sort(), ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt", "tea.txt"])
    assert.equal((await h.hand(h.id("E"), "bring", now)).status, 200)
    assert.equal(g(h.dir, "show", "HEAD:tea.txt"), "one\nall")
  })

  test("a helper has a copy that begins as its task's was then, and its task hears what it hasn't taken over", async (t) => {
    const h = await kitchen(t)
    await h.group({
      Lead: [write("a.txt", "a\n"), helper("Helps"), write("later.txt", "later\n"), "quiet I wait", "say All done", update, () => h.merge("Lead", "Helps"), "say All done"],
      Helps: [() => h.made("Lead", "later.txt"), write("h.txt", "h\n"), "say Helped"],
    })
    assert.match(h.gave("Helps")[0]!, /^Your copy begins with the changes of "Lead", as they were when it started you\.\n\n/)
    assert.deepEqual(["a.txt", "later.txt"].map((f) => fs.existsSync(path.join(h.at("Helps"), f))), [true, false])
    const all = h.gave("Lead")
    assert.match(all[1]!, /get them with repository and update once it is done, and merge fenir\/helps-/)
    assert.match(all.find((x) => x.startsWith("Before you end"))!, /The changes of your helper "Helps" aren't in yours\./)
    assert.match(all.find((x) => x.includes("origin/main"))!, /You have all that is in origin\/main\.\nfenir\/helps-\w+ is there, with \d commits? of "Helps" that you don't have\./)
    assert.equal(all.filter((x) => x.startsWith("Before you end")).length, 1)
    assert.ok(fs.existsSync(path.join(h.at("Lead"), "h.txt")))
  })
})

describe("tasks side by side in one repository", { tags: ["code.beside"] }, () => {
  test("both hear once that they change the same file, and the one that ends last that it doesn't go together", async (t) => {
    const h = await kitchen(t)
    const told = await h.group({
      A: [tea("A"), () => h.made("B", "b.txt"), write("a.txt", "a\n"), write("a2.txt", "a\n"), "say A done"],
      B: [() => until("A's", () => h.id("A") && h.gave("A").some((x) => x !== "null")), tea("B"), write("b.txt", "b\n"), () => h.done("A"), write("b2.txt", "b\n"), update, () => h.merge("B", "A"), "say Both are in"],
    })
    const same = (title: string, other: string) => h.gave(title).filter((x) => x.includes(`Beside you, "${other}" changes tea.txt too.`)).length
    assert.deepEqual([same("A", "B"), same("B", "A")], [1, 1])
    // B still worked when A ended, and heard it with its next step. So it isn't kept from ending for the same thing once more.
    assert.equal(h.gave("B").filter((x) => /"A" has ended, and its changes don't go together with yours in tea\.txt\. Get them with repository and update, and merge fenir\/a-/.test(x)).length, 1)
    assert.match(h.gave("B").join("\n"), /fenir\/a-\w+ is there, with 1 commit of "A"/)
    assert.doesNotMatch(told, /don't go together/)
    assert.ok(!h.gave("A").some((x) => x.startsWith("Before you end")))
  })

  test("one that only ends after the other did still hears it before that", async (t) => {
    const h = await kitchen(t)
    await h.group({ A: [tea("A"), () => h.made("B", "b.txt"), "say A done"], B: [tea("B"), write("b.txt", "b\n"), () => h.done("A"), "say B done", "say B done, apart"] })
    const before = h.gave("B").filter((x) => x.startsWith("Before you end"))
    assert.equal(before.length, 1)
    assert.match(before[0]!, /"A" has ended, and its changes don't go together with yours in tea\.txt\./)
  })

  test("if it stays like that, the bot that started them hears between whom and where", async (t) => {
    const h = await kitchen(t)
    const told = await h.group({ A: [tea("A"), "say A done"], B: [() => h.done("A"), tea("B"), "say B done", "say B done, apart"], C: [write("c.txt", "c\n"), "say C done"] })
    const before = h.gave("B").filter((x) => x.startsWith("Before you end"))
    assert.equal(before.length, 1)
    assert.match(before[0]!, /Your changes and those of "A", which has ended, don't go together in tea\.txt\./)
    assert.match(told, /The changes of these don't go together\. A task that begins after both gets them in one copy, to bring them together there:\n- "B" and "A" in tea\.txt\n\nWhat you wanted to do then/)
  })

  test("changes come into the repository one after the other, each looked at again on top of the one before", async (t) => {
    const h = await kitchen(t)
    await h.group({ A: [tea("A"), "say A done"], B: [() => h.done("A"), tea("B"), "say B done", "say B done, apart"], C: [write("c.txt", "c\n"), "say C done"] })
    const all = await Promise.all(["A", "B", "C"].map(async (x) => ({ task: h.id(x), now: (await h.changes(h.id(x))).now })))
    const came = await Promise.all(all.map(({ task, now }) => h.hand(task, "bring", now)))
    assert.deepEqual(came.map((x) => x.status).sort(), [200, 200, 409])
    assert.match(JSON.stringify(came.find((x) => x.status === 409)), /main was changed meanwhile in the same places: tea\.txt/)
    assert.equal(g(h.dir, "status", "--porcelain"), "")
    assert.ok(fs.existsSync(path.join(h.dir, "c.txt")))
  })

  test("a question before it merges names whose changes come in with its own", { tags: ["code.ask"] }, async (t) => {
    const h = await kitchen(t), going = h.group({ A: [write("a.txt", "a\n"), "say A done"], B: [write("b.txt", "b\n"), { name: "repository", input: { do: "merge" } }, "say B done"] }, { B: ["A"] })
    await until("B", () => h.id("B") !== undefined)
    const q = await h.open(h.id("B"))
    assert.match(q.title, /wants to bring its changes into main of kitchen, with those of "A"\.$/)
    // Whoever looks at the changes sees that too, until they are there.
    assert.deepEqual([(await h.changes(h.id("B"))).also, (await h.changes(h.id("A"))).also], [[{ chat: h.id("A"), title: "A" }], []])
    await h.say(q, "once")
    await going
    assert.deepEqual((await h.changes(h.id("B"))).also, [])
    assert.ok(fs.existsSync(path.join(h.dir, "a.txt")))
  })
})

describe("a task that is given the changes of earlier ones", { tags: ["code.given"] }, () => {
  /** What was done on its own before anybody knew what comes next. */
  async function two(t: TestContext) {
    const h = await kitchen(t)
    await h.later("A", [tea("A"), write("a.txt", "a\n"), "say A done"], { repository: "kitchen" })
    await h.done("A")
    await h.later("B", [write("b.txt", "b\n"), "say B done"], { repository: "kitchen" })
    await h.done("B")
    return h
  }
  const files = (h: { at(title: string): string }, title: string) => ["a.txt", "b.txt"].map((f) => fs.existsSync(path.join(h.at(title), f)))

  test("begins with both, though nobody planned it and the branch went on meanwhile, and the next one with all of that", async (t) => {
    const h = await two(t)
    fs.rmSync(path.join(h.dir, "tea.txt"))
    fs.writeFileSync(path.join(h.dir, "new.txt"), "new\n")
    g(h.dir, "add", "-A")
    g(h.dir, "commit", "-qm", "Something else")
    fs.writeFileSync(path.join(h.dir, "newer.txt"), "newer\n")
    g(h.dir, "add", "-A")
    g(h.dir, "commit", "-qm", "More")
    const head = g(h.dir, "rev-parse", "HEAD"), said = await h.later("Both", [write("c.txt", "c\n"), "say Both done"], { changes: [h.code("B")] })
    assert.match(said, /It begins with these changes in kitchen:\n- "B": 1 changed file, as of [0-9a-f]{7}\.\n/)
    await h.done("Both")
    assert.match(h.gave("Both")[0]!, /^Your copy begins with the changes of "B", as they were when you were started\.\n\n/)
    assert.deepEqual([files(h, "Both"), ["tea.txt", "new.txt", "newer.txt"].map((f) => fs.existsSync(path.join(h.at("Both"), f)))], [[false, true], [false, true, true]])
    // A changed a file that the branch has lost since. That is said, and A's state is there to be merged.
    await h.later("All", [write("d.txt", "d\n"), "say All done", "say All done, apart"], { changes: ["Both", h.code("A")], repository: "kitchen" })
    await h.done("All")
    assert.match(h.gave("All")[0]!, /^Your copy begins with the changes of "Both", as they were when you were started\.\nThe changes of "A" aren't in it, because the same places were changed in tea\.txt\. Do this first: merge fenir\/a-\w+, which is in your copy/)
    assert.deepEqual(files(h, "All"), [false, true])
    // Nothing of that left Fenir's own copies.
    assert.deepEqual([g(h.dir, "rev-parse", "HEAD"), g(h.dir, "branch", "--list", "fenir/*"), g(h.dir, "status", "--porcelain")], [head, "", ""])
  })

  test("gets exactly what they had then, which a task that wasn't given them never does", async (t) => {
    const h = await two(t)
    await h.later("Alone", [write("x.txt", "x\n"), update, "say Alone done"], { repository: "kitchen", then: "Tell them" })
    await h.done("Alone")
    assert.deepEqual(files(h, "Alone"), [false, false])
    assert.doesNotMatch(h.gave("Alone").join("\n"), /fenir\/[ab]-/)
    const first = h.db.prepare("SELECT count(*) AS n FROM given_changes").get()!.n
    await h.later("Both", [write("c.txt", "c\n"), update, { name: "repository", input: { do: "merge" } }, "say Both done"], { changes: ["A", "B"] })
    assert.deepEqual([first, h.db.prepare("SELECT of FROM given_changes ORDER BY nr").all().map((r) => r.of)], [0, [h.id("A"), h.id("B")]])
    // What comes into the branch with its own is named before that.
    const q = await h.open(h.id("Both"))
    assert.match(q.title, /into main of kitchen, with those of "A", "B"\.$/)
    assert.deepEqual(files(h, "Both"), [true, true])
    assert.match(h.gave("Both")[1]!, /You have all that "A" did\.\nYou have all that "B" did\./)
    await h.say(q, "once")
    await h.done("Both")
    assert.ok(fs.existsSync(path.join(h.dir, "b.txt")))
    // What is in the branch by now needn't be given, and whoever is given it hears that.
    assert.match(await h.later("More", [write("e.txt", "e\n"), "say More done"], { changes: ["Both"] }), /- "Both": nothing that isn't in main already\./)
    await h.done("More")
    assert.match(h.gave("More")[0]!, /^"Both" has no changes that aren't in main already\.\n\n/)
    assert.deepEqual(files(h, "More"), [true, true])
  })

  test("one that still works hands on what it has by then, and one can also begin after it", async (t) => {
    const h = await kitchen(t), go = Promise.withResolvers<void>()
    await h.later("A", [write("a.txt", "a\n"), () => go.promise, write("b.txt", "b\n"), "say A done"], { repository: "kitchen" })
    await h.made("A", "a.txt")
    assert.match(await h.later("Now", [write("n.txt", "n\n"), "say Now done"], { changes: ["A"] }), /- "A": 1 changed file, as of [0-9a-f]{7}\. It still works on them, and what it does from now on isn't in it\./)
    await h.done("Now")
    // Named both ways, it is the one that the new task waits for, and says in which repository that works.
    assert.match(await h.later("After", [write("n.txt", "n\n"), "say After done"], { then: "Tell them", after: [h.code("A")], changes: ["A"] }), /in kitchen:\n- "A": what it has once it has ended\./)
    assert.equal(h.db.prepare("SELECT state FROM tasks WHERE chat = ?").get(h.id("After"))!.state, "waiting")
    go.resolve()
    await h.done("After")
    assert.deepEqual([files(h, "Now"), files(h, "After")], [[true, false], [true, true]])
    // It stays what it was started as.
    assert.equal(h.db.prepare("SELECT count(DISTINCT coalesce(together, chat)) AS n FROM tasks WHERE chat IN (?, ?)").get(h.id("A"), h.id("After"))!.n, 2)
  })

  test("one that needed an earlier task of another answer, which then got done after all, begins with its newest", async (t) => {
    const h = await kitchen(t)
    await h.later("A", [write("a.txt", "a\n"), "partly b"], { repository: "kitchen" })
    const ended = (title: string, as: string) => until(`${title} ${as}`, () => h.db.prepare("SELECT state FROM tasks WHERE chat = ?").get(h.id(title))?.state === as, long)
    await ended("A", "partly")
    await h.later("After", [write("n.txt", "n\n"), "say After done"], { repository: "kitchen", after: [h.code("A")] })
    await ended("After", "failed")
    h.plan("A", [write("b.txt", "b\n"), "say A done"])
    await h.a.send(h.ana, h.id("A"), "follow A")
    await h.done("A")
    await h.a.send(h.ana, h.id("After"), "follow After")
    await h.done("After")
    assert.deepEqual(files(h, "After"), [true, true])
  })

  test("what can't be handed on starts nothing and says why, and another bot's task is like none", async (t) => {
    const h = await two(t), { a, ana } = h, n = () => h.db.prepare("SELECT count(*) AS n FROM tasks").get()!.n
    await h.later("Talk", ["say Talked"], {})
    await h.done("Talk")
    const bot = h.db.prepare("SELECT bot FROM chats WHERE id = ?").get(h.chat)!.bot as string, before = n()
    const other = async (changes: unknown, more: object = {}) => { const said = await h.later("No", [], { changes, ...more }); assert.equal(n(), before); return said }
    assert.match(await other(["t-00000000"]), /You have no task "t-00000000"\. Use tasks without a code to see them\./)
    assert.match(await other(["A", "Talk"]), /"Talk" worked in no repository, so it has no changes to begin with\./)
    assert.match(await other({ code: "A" }), /"changes" has to be a list of titles or codes\./)
    const garden = path.join(path.dirname(h.dir), "garden"), id = "6b0f5c1e-9a55-4c53-9f0a-0c8f2f1f7a11"
    g(path.dirname(h.dir), "clone", "-q", h.dir, garden)
    await a.ok(ana, "POST", "/v1/repositories", { id, folder: garden, setup: "", files: [] })
    assert.match(await other(["A"], { repository: "garden" }), /Those tasks changed kitchen, and not garden\./)
    // One that isn't there yet isn't added for a task that can't begin.
    const shed = path.join(path.dirname(h.dir), "shed"), known = async () => (await a.ok(ana, "GET", "/v1/repositories")).repositories.length, were = await known()
    g(path.dirname(h.dir), "clone", "-q", h.dir, shed)
    assert.match(await other(["A"], { repository: shed }), /Those tasks changed kitchen, and not /)
    assert.equal(await known(), were)
    // Without commands it hears nothing of them, not even where they were. Where it has no browser either, it has no tasks at all.
    await a.ok(ana, "PATCH", `/v1/bots/${bot}`, { commands: "off" })
    for (const changes of [["A"], ["Talk"]]) assert.match(await other(changes), /^(You can't work in repositories\.|There is no tool called start_task\.)/)
    await a.ok(ana, "PATCH", `/v1/bots/${bot}`, { commands: "contained" })
    const bots = (await a.ok(ana, "GET", "/v1/bots")).bots as { id: string }[], second = bots.find((b) => b.id !== bot)
    if (second) h.db.prepare("UPDATE chats SET bot = ? WHERE id = ?").run(second.id, h.id("A"))
    else { h.db.exec("PRAGMA foreign_keys = OFF"); h.db.prepare("UPDATE chats SET bot = 'another' WHERE id = ?").run(h.id("A")) }
    assert.match(await other([h.code("A")]), /You have no task "t-\w+"\. Use tasks without a code/)
  })

  test("one that is deleted before the new one begins isn't in it, and that is said", async (t) => {
    const h = await two(t), go = Promise.withResolvers<void>()
    await h.later("Both", [() => go.promise, write("c.txt", "c\n"), "say Both done"], { changes: ["A", "B"] })
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${h.id("A")}`)
    go.resolve()
    await h.done("Both")
    assert.match(h.gave("Both")[0]!, /^Your copy begins with the changes of "B", as they were when you were started\.\nA task whose changes you were to begin with was deleted, so they aren't in your copy\./)
    assert.deepEqual(files(h, "Both"), [false, true])
  })
})

describe("changes that didn't go together", { tags: ["code.beside"] }, () => {
  /** A and B change the same line, and D begins after both. */
  const conflict = (h: Awaited<ReturnType<typeof kitchen>>, D: Plan) => h.group({ A: [tea("A"), "say A done", "say A done, apart"], B: [() => h.done("A"), tea("B"), "say B done", "say B done, apart"], D }, { D: ["A", "B"] })

  test("are no open work any more once a later task has both, and not that task's to wait for", async (t) => {
    const h = await kitchen(t), told = await conflict(h, [write("d.txt", "d\n"), () => h.merge("D", "B"), "say D done"])
    // Bringing them together is the part of D, so B isn't asked to, and its own part is done.
    assert.deepEqual(h.gave("B").filter((x) => x.startsWith("Before you end")), [])
    assert.match(h.gave("D")[0]!, /The changes of "B" aren't in it/)
    const at = g(h.at("D"), "rev-parse", "--short=7", "HEAD")
    assert.match(told, new RegExp(`The changes of these didn't go together, and have been brought together since, so don't start a task for that:\\n- "B" and "A" in tea\\.txt: "D" has all of both, as of ${at}\\. Fenir hasn't brought that into the repository's branch yet\\.`))
    assert.doesNotMatch(told, /don't go together/)
  })

  test("are in the branch once the task that has both has brought that in", async (t) => {
    const h = await kitchen(t, { level: "trusted" }), told = await conflict(h, [write("d.txt", "d\n"), () => h.merge("D", "B"), { name: "repository", input: { do: "merge" } }, "say D done"])
    assert.match(told, /"D" has all of both, as of [0-9a-f]{7}\. That is in the repository's branch\./)
    assert.ok(fs.existsSync(path.join(h.dir, "d.txt")))
  })

  test("the bot hears that they are together also if it knew of them before, whether it goes on by itself or is asked anew", async (t) => {
    const h = await kitchen(t), then = () => h.db.prepare("SELECT card FROM messages WHERE chat = ? AND card ->> 'kind' = 'then' ORDER BY rowid").all(h.chat).map((m) => JSON.parse(m.card as string) as { apart?: { tasks: string[]; by?: { task: string } }[] })
    h.plan("D", [write("d.txt", "d\n"), () => h.merge("D", "B"), "say D done"])
    await h.group({
      A: [tea("A"), "say A done", "say A done, apart"],
      // What its bot does once it hears of the two.
      B: [() => h.done("A"), tea("B"), "say B done", () => { h.a.ai.next.push([{ name: "start_task", input: { title: "D", goal: "follow D", then: "Tell them", changes: ["A", "B"] } }]) }, "say B done, apart"],
    })
    await h.done("D")
    await until("what came of D", () => then().length === 2, long)
    assert.deepEqual(then().map((c) => c.apart?.map((x) => x.by?.task)), [[undefined], [h.id("D")]])
    await h.later("E", [write("e.txt", "e\n"), () => h.merge("E", "B"), "say E done"], { changes: ["A", "B"] })
    await h.done("E")
    await until("what came of E", () => then().length === 3, long)
    assert.deepEqual(then()[2]!.apart?.map((x) => [[...x.tasks].sort(), x.by?.task]), [[[h.id("A"), h.id("B")].sort(), h.id("E")]])
    // D's is brought in meanwhile, so what E made isn't what the branch waits for.
    h.db.prepare("UPDATE copies SET ended = 'merged', now = (SELECT at FROM taken_changes WHERE chat = copies.chat LIMIT 1) WHERE chat = ?").run(h.id("D"))
    const group = h.db.prepare("SELECT together FROM tasks WHERE chat = ?").get(h.id("E"))!.together as string
    assert.deepEqual(apartIn(h.db, group).map((x) => [x.by?.task, x.by?.came]), [[h.id("D"), true]])
  })

  test("stay known while one of the two can't be compared, also if the other ends once more", async (t) => {
    const h = await kitchen(t)
    await conflict(h, [write("d.txt", "d\n"), () => h.merge("D", "B"), "say D done"])
    const group = h.db.prepare("SELECT together FROM tasks WHERE chat = ?").get(h.id("B"))!.together as string, state = (title: string, s: string) => h.db.prepare("UPDATE tasks SET state = ? WHERE chat = ?").run(s, h.id(title))
    const of = () => apartIn(h.db, group).filter((x) => x.tasks.includes(h.id("A")) && x.tasks.includes(h.id("B"))).map((x) => x.by?.task), ends = () => h.db.prepare("SELECT count(*) AS n FROM task_states WHERE chat = ? AND state = 'done'").get(h.id("B"))!.n as number
    assert.deepEqual(of(), [h.id("D")])
    for (const x of ["A", "D"]) state(x, "stopped")
    const before = ends()
    h.plan("B", ["say Still the same", "say Still the same"])
    await h.a.send(h.ana, h.id("B"), "follow B again")
    await until("its end", () => ends() > before, long)
    for (const x of ["A", "D"]) state(x, "done")
    assert.deepEqual(of(), [h.id("D")])
  })

  test("stay open work while the later task has only one of them, whatever it says", async (t) => {
    const h = await kitchen(t), told = await conflict(h, [write("d.txt", "d\n"), "say Both are in", "say Both are in"])
    assert.match(told, /The changes of these don't go together\. A task that begins after both gets them in one copy, to bring them together there:\n- "B" and "A" in tea\.txt/)
    assert.doesNotMatch(told, /brought together since/)
  })

  test("are open again once one of the two has something newer", async (t) => {
    const h = await kitchen(t)
    await conflict(h, [write("d.txt", "d\n"), () => h.merge("D", "B"), "say D done"])
    const group = h.db.prepare("SELECT together FROM tasks WHERE chat = ?").get(h.id("B"))!.together as string
    assert.equal(apartIn(h.db, group)[0]!.by!.task, h.id("D"))
    h.plan("B", [tea("B again"), "say B again", "say B again, apart"])
    await h.a.send(h.ana, h.id("B"), "follow B again")
    await until("its end", () => h.gave("B").some((x) => x.includes("tea.txt")) && h.gave("B").length > 3 && h.db.prepare("SELECT state FROM tasks WHERE chat = ?").get(h.id("B"))!.state === "done", long)
    assert.deepEqual(apartIn(h.db, group).filter((x) => x.tasks.includes(h.id("A"))).map((x) => x.by), [undefined])
  })
})
