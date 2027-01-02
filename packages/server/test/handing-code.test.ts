import { pathToFileURL } from "node:url"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import type { Bot } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { model } from "./app.ts"
import { g, home, write } from "./coding.ts"

// What the person lets each bot do with commands counts for a repository's tasks too, and so for those that one bot hands to another.
describe("a bot hands work on code to another one", { tags: ["bot.hand-over", "code.ask"] }, () => {
  const push = { name: "repository", input: { do: "push" } }
  /** Nova works in the kitchen for the first bot. */
  async function two(t: TestContext, first: Bot["commands"], hers: Bot["commands"]) {
    const h = await home(t, { level: first }), { a, ana, chat, repository } = h, own = (await a.bots(ana))[0]!, nova = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })).bot as Bot, db = a.db(ana)
    db.prepare("UPDATE bots SET commands = ? WHERE id = ?").run(hers, nova.id)
    await h.add()
    g(h.dir, "remote", "add", "origin", pathToFileURL(h.dir).href)
    g(h.dir, "remote", "set-url", "--push", "origin", "https://localhost:1/kitchen")
    let n = 0
    const hand = async (title: string, where: string = "kitchen") => {
      a.ai.next.push({ name: "start_task", input: { title, goal: "Say hello", bot: "Nova", repository: where } })
      await a.send(ana, chat, `Hand over number ${++n}`)
      const said = (await a.answered(ana, chat)).text
      return { said, task: db.prepare("SELECT id FROM chats WHERE title = ? AND bot = ?").get(title, nova.id)?.id as string | undefined }
    }
    return { h, a, ana, chat, db, own, nova, hand, repository }
  }

  test("only as far as both may, with questions that name both, and \"always\" for these two alone", async (t) => {
    const { h, own, hand, db } = await two(t, "ask", "trusted")
    h.steps.push(write("a.txt", "a\n"), push)
    const { task } = await hand("Tea"), q = await h.open(task!)
    assert.deepEqual([q.of, q.giver, q.title.startsWith(`For ${own.name}, Nova wants to push its changes to kitchen`)], ["push", own.id, true])
    await h.say(q, "always")
    await h.ended(task!)
    assert.deepEqual(db.prepare("SELECT of, giver FROM allowed").all().map((x) => ({ ...x })), [{ of: "push", giver: own.id }])
    assert.equal((await h.of(task!)).code?.name, "kitchen")
    h.steps.push(write("b.txt", "b\n"), push)
    const next = await hand("More tea")
    await h.ended(next.task!)
    assert.deepEqual(await h.cards("approval", next.task!).then((all) => all.filter((x) => x.answer === "open")), [])
  })

  test("not at all where one of them may run no commands, unless the person made an exception", async (t) => {
    const { h, a, ana, own, nova, hand } = await two(t, "off", "contained")
    await a.ok(ana, "PATCH", `/v1/bots/${nova.id}`, { web: true })
    await a.ok(ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "web" }) // so that there is something that it can hand over
    const before = await hand("Before")
    assert.match(before.said, /Nova can't work in repositories for you/)
    assert.equal(before.task, undefined)
    await a.ok(ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "commands" })
    h.steps.push(write("a.txt", "a\n"))
    const { task } = await hand("After")
    await until("the file", () => h.results(task!).some((r) => /Made a\.txt/.test(r)))
    await h.ended(task!)
    assert.deepEqual((await h.of(task!)).allowed, ["commands"])
  })
})
