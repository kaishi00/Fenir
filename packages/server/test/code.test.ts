// Tasks that work in a repository, with the runner that does it on Fenir's own computer.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { until, windows } from "../../runner/test/helpers.ts"

import { namesPlace } from "../src/code/adding.ts"
import { day, g, home, write } from "./coding.ts"

const skip = windows && "its commands are for a Unix shell"

describe("a repository", { skip }, () => {
  test("is added once, by its folder, and can be changed and removed", { tags: ["code.repository"] }, async (t) => {
    const h = await home(t), r = await h.add({ sites: ["https://Example.org/x", "registry.npmjs.org"], setup: " true " })
    assert.deepEqual({ ...r, created: 0 }, { id: h.repository, name: "kitchen", folder: fs.realpathSync.native(h.dir), address: null, base: "main", remote: null, setup: "true", sites: ["example.org", "registry.npmjs.org"], files: [], created: 0 })
    assert.deepEqual(await h.add({ name: "other" }), r)
    assert.equal((await h.a.call(h.ana, "POST", "/v1/repositories", { id: randomUUID(), folder: h.dir })).status, 409, "the name is taken")
    assert.equal((await h.a.call(h.ana, "POST", "/v1/repositories", { id: randomUUID(), folder: h.at })).status, 409)
    assert.equal((await h.a.call(h.ana, "PATCH", `/v1/repositories/${h.repository}`, { base: "nothing" })).status, 409)
    assert.equal((await h.a.ok(h.ana, "PATCH", `/v1/repositories/${h.repository}`, { name: "Tea", files: [".env"] })).repository.name, "Tea")
    for (const file of ["../x", "/etc/passwd", "~/.ssh/id", "a/../../b"]) assert.equal((await h.a.call(h.ana, "PATCH", `/v1/repositories/${h.repository}`, { files: [file] })).status, 409, file)
    const task = await h.task(write("a.txt", "a\n"))
    await h.ended(task)
    await h.a.ok(h.ana, "DELETE", `/v1/repositories/${h.repository}`)
    assert.deepEqual((await h.of(task)).code, { repository: null, name: "Tea", branch: (await h.of(task)).code!.branch })
    assert.equal((await h.a.call(h.ana, "GET", `/v1/tasks/${task}/changes`)).status, 409)
    await until("its copies to go", () => !fs.existsSync(h.work(task)) && !fs.readdirSync(path.join(h.at, "code", h.ana.space)).length)
    assert.ok(fs.existsSync(path.join(h.dir, "tea.txt")))
  })
})

describe("a task in a repository", { skip }, () => {
  test("works in a copy that was set up, and its changes come in after \"Looks good\"", { tags: ["code.copy", "code.good", "code.files"] }, async (t) => {
    const h = await home(t, { setup: "echo ready > .set-up; echo .set-up >> .git/info/exclude" })
    await h.add()
    const task = await h.task({ name: "read_file", input: { path: "tea.txt" } }, { name: "edit_file", input: { path: "tea.txt", old: "two", new: "2" } }, { name: "run", input: { command: "cat .set-up tea.txt" } }, { name: "search_files", input: { text: "^2" } })
    assert.equal((await h.ended(task)).state, "done")
    const [read, edit, run, search] = h.results(task)
    assert.match(read!, /^The set-up command of this repository has run: echo ready.*\n\nLines 1 to 2 of 2\n<outside>\n1\tone\n2\ttwo\n<\/outside>$/)
    assert.equal(edit, "Changed tea.txt at line 2.")
    assert.match(run!, /ready\none\n2/)
    assert.match(search!, /tea\.txt:2:2/)
    assert.deepEqual((await h.cards("edited", task)).map((d) => d.files), [["tea.txt"]])
    assert.match(JSON.stringify(h.a.ai.asked.find((r) => JSON.stringify(r).includes("full copy of"))), /You work in a full copy of \\?"kitchen/)
    const all = await h.changes(task)
    assert.deepEqual([all.files, all.end, all.can, all.loose], [[{ path: "tea.txt", how: "changed", added: 1, removed: 1 }], null, ["bring"], true])
    assert.match((await h.a.ok(h.ana, "GET", `/v1/tasks/${task}/patch?now=${all.now}&path=tea.txt`)).patch, /-two\n\+2/)
    assert.equal(fs.readFileSync(path.join(h.dir, "tea.txt"), "utf8"), "one\ntwo\n")
    assert.equal((await h.hand(task, "push", all.now)).status, 409)
    assert.deepEqual((await h.hand(task, "bring", all.now)).body, { handed: { into: "main" } })
    assert.equal(fs.readFileSync(path.join(h.dir, "tea.txt"), "utf8"), "one\n2\n")
    assert.equal((await h.changes(task)).end, "brought")
    // What comes next begins from the newest state, with what the person did meanwhile.
    fs.writeFileSync(path.join(h.dir, "mine.txt"), "mine\n")
    g(h.dir, "add", ".")
    g(h.dir, "commit", "-q", "-m", "Mine")
    await h.more(task, write("b.txt", "b\n"))
    await until("the second part", async () => fs.existsSync(path.join(h.work(task), "b.txt")))
    await h.ended(task)
    assert.ok(fs.existsSync(path.join(h.work(task), "mine.txt")))
    assert.deepEqual((await h.changes(task)).files.map((f) => f.path), ["b.txt"])
  })

  test("goes on with all its changes after its copy was cleared", { tags: ["code.rebuilt"] }, async (t) => {
    const h = await home(t, { setup: "echo again >> .git/count" })
    await h.add()
    const task = await h.task(write("a.txt", "a\n"), { name: "run", input: { command: "git add . && git commit -qm A && echo b > b.txt" } })
    await h.ended(task)
    const before = await h.changes(task)
    h.clock.ahead = 13 * day
    await h.a.stop(); await h.a.start()
    h.clock.ahead = 15 * day
    await h.restart()
    await until("its copy to go", () => !fs.existsSync(h.work(task)))
    assert.deepEqual(await h.changes(task), before)
    await h.more(task, { name: "run", input: { command: "git log --format=%s -1; git status --porcelain; cat .git/count" } })
    await until("the answer", async () => h.results(task).length >= 5)
    assert.match(h.results(task).at(-2)!, /The set-up command.*\n\nexit 0\n<outside>\nA\n\?\? b\.txt\nagain\s*<\/outside>/s)
  })

  test("keeps its changes when the person clears its files", { tags: ["code.rebuilt", "work.clear"] }, async (t) => {
    const h = await home(t), clear = () => h.a.call(h.ana, "DELETE", `/v1/chats/${task}/commands/files`)
    await h.add()
    const task = await h.task(write("a.txt", "a\n"), { name: "run", input: { command: "echo b > b.txt" } })
    await h.ended(task)
    const before = await h.changes(task)
    fs.writeFileSync(path.join(h.work(task), "c.txt"), "c\n") // not taken over yet
    assert.equal((await clear()).status, 200)
    assert.ok(!fs.existsSync(h.work(task)))
    assert.deepEqual([before.files, (await h.changes(task)).files].map((x) => x.map((f) => f.path)), [["a.txt", "b.txt"], ["a.txt", "b.txt", "c.txt"]])
    await h.more(task, { name: "run", input: { command: "cat a.txt b.txt c.txt" } })
    await until("the answer", async () => /a\s+b\s+c/.test(h.results(task).join()))
    await h.more(task, { name: "run", input: { command: "sleep 30" } })
    await until("the command", async () => (await h.cards("command", task)).at(-1)?.state === "running")
    assert.equal((await clear()).status, 409)
    assert.ok(fs.existsSync(path.join(h.work(task), "c.txt")))
    await h.a.ok(h.ana, "POST", `/v1/tasks/${task}/stop`)
  })

  test("a set-up command that fails is told to the bot, and isn't run again", { tags: ["code.copy"] }, async (t) => {
    const h = await home(t, { setup: "echo no such thing; exit 4" })
    await h.add()
    const task = await h.task({ name: "search_files", input: {} }, { name: "search_files", input: {} })
    await h.ended(task)
    assert.match(h.results(task)[0]!, /failed with exit 4, and isn't run again by itself\. It printed:\n<outside>\nno such thing\n<\/outside>\n\n1 found/)
    assert.match(h.results(task)[1]!, /^1 found/)
  })

  test("a chat that isn't one has none of its tools, and a bot starts one by the repository's name", { tags: ["code.copy"] }, async (t) => {
    const h = await home(t), names = () => h.a.ai.asked.at(-1)!.tools!.map((x) => x.name), start = () => JSON.stringify(h.a.ai.asked.at(-1)!.tools!.find((x) => x.name === "start_task"))
    await h.a.send(h.ana, h.chat, "Hello")
    await h.a.answered(h.ana, h.chat)
    assert.match(start(), /Only to change code: the folder or address of its Git repository"/)
    await h.add()
    await h.a.send(h.ana, h.chat, "Hello")
    await h.a.answered(h.ana, h.chat)
    assert.match(start(), /Only to change code: kitchen, or the folder or address of another Git repository"/)
    for (const name of ["read_file", "edit_file", "write_file", "search_files", "repository"]) assert.ok(!names().includes(name), name)
    h.a.ai.next.push({ name: "start_task", input: { title: "Tea", goal: "Say hello", repository: "kitchen" } })
    await h.a.send(h.ana, h.chat, "Do it")
    await until("the task", async () => (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.length === 1)
    assert.equal((await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks[0].task.code.repository, h.repository)
  })
})

describe("a bot that is to work in a repository which isn't there yet", { skip, tags: ["code.add"] }, () => {
  const start = (repository: string) => ({ name: "start_task", input: { title: "Tea", goal: "Say hello", repository } })
  const all = async (h: Awaited<ReturnType<typeof home>>) => (await h.a.ok(h.ana, "GET", "/v1/repositories")).repositories.map((r: { name: string }) => r.name)
  const begun = (h: Awaited<ReturnType<typeof home>>, n = 1) => until("the task", async () => (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.length === n)

  test("adds it without a question if the person wrote its folder, and uses it from then on however it is written", async (t) => {
    const h = await home(t)
    h.a.ai.next.push(start(h.dir))
    await h.a.send(h.ana, h.chat, `Please make tea in ${h.dir}.`)
    await begun(h)
    assert.deepEqual([await all(h), (await h.cards("approval", h.chat)).length], [["kitchen"], 0])
    for (const [i, as] of [`${h.dir}/`, "Kitchen"].entries()) { // not named in this one
      const other = await h.a.chat(h.ana)
      h.a.ai.next.push(start(as))
      await h.a.send(h.ana, other, "Once more")
      await begun(h, i + 2)
      assert.equal((await h.cards("approval", other)).length, 0)
    }
    assert.deepEqual([await all(h), (await h.cards("approval", h.chat)).length], [["kitchen"], 0])
  })

  test("asks about one that only the bot names, and a no or a message leaves it alone", async (t) => {
    const h = await home(t)
    for (const no of ["declined", "message"] as const) {
      h.a.ai.next.push(start(h.dir))
      await h.a.send(h.ana, h.chat, "Make tea in my kitchen repository")
      const q = await h.open(h.chat)
      assert.deepEqual([q.of, q.value, q.may, await all(h)], ["repository", h.dir, ["once"], []])
      if (no === "declined") await h.say(q, "declined")
      else await h.a.send(h.ana, h.chat, "Yes, do that")
      await until("its end", async () => (await h.cards("approval", h.chat)).every((x) => x.answer !== "open"))
      await h.a.answered(h.ana, h.chat)
      assert.deepEqual([await all(h), (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.length], [[], 0])
    }
    h.a.ai.next.push(start(h.dir))
    await h.a.send(h.ana, h.chat, "Again")
    await h.say(await h.open(h.chat), "once")
    await begun(h)
    assert.deepEqual(await all(h), ["kitchen"])
  })

  test("needs no yes where the person lets the bot do everything without asking", async (t) => {
    const h = await home(t, { level: "trusted" })
    h.a.ai.next.push(start(h.dir))
    await h.a.send(h.ana, h.chat, "Make tea")
    await begun(h)
    assert.equal((await h.cards("approval", h.chat)).length, 0)
  })

  test("says what is missing when it can't be one, and a member has no folders there", async (t) => {
    const h = await home(t), said = async (x: string) => { h.a.ai.next.push(start(x)); await h.a.send(h.ana, h.chat, `Use ${x}`); return (await h.a.answered(h.ana, h.chat)).text }
    assert.match(await said("pantry"), /There is no repository "pantry"/)
    assert.match(await said(path.join(h.dir, "..", "nowhere")), /There is no such folder/)
    assert.deepEqual(await all(h), [])
    const m = await home(t, { role: "member" })
    m.a.ai.next.push(start(m.dir))
    await m.a.send(m.ana, m.chat, `Use ${m.dir}`)
    assert.match((await m.a.answered(m.ana, m.chat)).text, /Only Fenir's owner can add a folder/)
    assert.equal((await m.cards("approval", m.chat)).length, 0)
  })

  test("only the whole folder or address in the person's words counts", () => {
    const hub = "https://github.com/ana/kitchen"
    for (const [text, place, is] of [
      ["Work in ~/code/kitchen, please", "~/code/kitchen", true], ["Work in ~/code/kitchen.", "~/code/kitchen/", true], ["Work in `/srv/kitchen/`", "/srv/kitchen", true], ["C:\\dev\\kitchen it is", "C:\\dev\\kitchen", true],
      ["Work in ~/code/kitchen-2", "~/code/kitchen", false], ["Work in ~/code/kitchen/old", "~/code/kitchen", false], ["Work in ~/code", "~/code/kitchen", false], ["Look at /srv/kitchen", "/kitchen", false], ["this and/or that", "/", false], ["/home/ana/x", "~", false], ["~/code/kitchen.old", "~/code/kitchen", false],
      ["See https://github.com/ana/kitchen", hub, true], ["github.com/Ana/Kitchen please", hub, true], ["git@github.com:ana/kitchen.git", hub, true], [hub, "git@github.com:ana/kitchen.git", true], [`${hub}/pull/3`, hub, true], [`(${hub}).`, `${hub}.git`, true],
      [`${hub}-2`, hub, false], ["notgithub.com/ana/kitchen", hub, false], ["https://evil.example/github.com/ana/kitchen", hub, false], ["ana/kitchen", hub, false], ["https://git.example.org/a/b/c", "https://git.example.org/a/b", false], ["https://git.example.org/a/b", "https://git.example.org/a/b", true], ["ssh://git@nas:2222/a/b", "ssh://git@nas:2222/a/b", true],
    ] as const) assert.equal(namesPlace(text, place), is, `${place} in ${text}`)
  })
})

describe("a bot that wants to bring its changes in", { skip }, () => {
  test("asks each time, for exactly what is there then", { tags: ["code.ask"] }, async (t) => {
    const h = await home(t)
    await h.add()
    const merge = { name: "repository", input: { do: "merge", title: "Tea" } }, task = await h.task(write("a.txt", "a\n"), merge), q = await h.open(task)
    assert.deepEqual([q.of, q.may], ["merge", ["once"]])
    assert.deepEqual([(await h.of(task)).state, (await h.of(task)).why], ["waiting", "approval"])
    assert.ok(!fs.existsSync(path.join(h.dir, "a.txt")))
    await h.say(q, "once")
    await h.ended(task)
    assert.equal(fs.readFileSync(path.join(h.dir, "a.txt"), "utf8"), "a\n")
    assert.match(h.results(task)[1]!, /in main now/)
    await h.more(task, write("a.txt", "b\n"), merge)
    await h.say(await h.open(task), "declined")
    await until("the answer", () => h.results(task).some((r) => /said no/.test(r)))
    assert.equal(fs.readFileSync(path.join(h.dir, "a.txt"), "utf8"), "a\n")
  })

  test("the question outlives a restart, and the yes is for what was asked", { tags: ["code.ask"] }, async (t) => {
    const h = await home(t)
    await h.add()
    const merge = { name: "repository", input: { do: "merge", title: "Tea" } }, task = await h.task(write("a.txt", "a\n"), merge), q = await h.open(task)
    await h.restart()
    h.steps.push(merge)
    await h.say(q, "once")
    await h.ended(task)
    assert.equal(fs.readFileSync(path.join(h.dir, "a.txt"), "utf8"), "a\n")
    assert.equal((await h.cards("approval", task)).length, 1)
  })

  test("one that is trusted doesn't ask", { tags: ["code.ask"] }, async (t) => {
    const h = await home(t, { level: "trusted" })
    await h.add()
    const task = await h.task(write("a.txt", "a\n"), { name: "repository", input: { do: "merge" } })
    await h.ended(task)
    assert.deepEqual(await h.cards("approval", task), [])
    assert.ok(fs.existsSync(path.join(h.dir, "a.txt")))
  })

  test("someone who isn't the owner has no folders here, and brings nothing in", { tags: ["code.ask"] }, async (t) => {
    const h = await home(t, { role: "member" })
    assert.equal((await h.a.call(h.ana, "POST", "/v1/repositories", { id: h.repository, folder: h.dir })).status, 409)
    for (const address of ["http://192.168.1.1/x", "git@github.com:a/b.git", "/etc", "https://localhost/a/b"]) assert.equal((await h.a.call(h.ana, "POST", "/v1/repositories", { id: h.repository, address })).status, 409, address)
    assert.equal((await h.a.call(h.ana, "POST", "/v1/repositories", { id: h.repository, address: "https://example.org/x", sites: ["printer"] })).status, 409)
  })
})
