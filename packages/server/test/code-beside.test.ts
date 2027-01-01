// Tasks that work in one repository at the same time, or one after the other: with what each begins, and what it hears of the others.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { until } from "../../runner/test/helpers.ts"
import { leftOut } from "../src/code/beside.ts"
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
