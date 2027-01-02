// Tasks that work in a repository, with the runner that does it on Fenir's own computer.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { describe, test } from "node:test"
import { until, windows } from "../../runner/test/helpers.ts"

import { namesPlace } from "../src/code/adding.ts"
import { day, g, home, write } from "./coding.ts"

const skip = windows && "its commands are for a Unix shell"

describe("a repository", { skip }, () => {
  test("is added once, by its folder, and can be changed and removed", { tags: ["code.repository"] }, async (t) => {
    const h = await home(t), r = await h.add({ sites: ["https://Example.org/x", "registry.npmjs.org"], setup: " true " })
    assert.deepEqual({ ...r, created: 0 }, { id: h.repository, name: "kitchen", folder: fs.realpathSync.native(h.dir), address: null, base: "main", remote: null, setup: "true", sites: ["example.org", "registry.npmjs.org"], files: [], keeps: 14, created: 0 })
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

  test("one that only answers a question hears that files are gone, and leaves the set-up to the work itself", { tags: ["code.rebuilt"] }, async (t) => {
    const h = await home(t, { setup: "echo again >> .git/count" }), read = { name: "read_file", input: { path: "a.txt" } }
    await h.add()
    // Two for one thing, so that they can ask each other.
    for (const title of ["Knows", "Asks"]) h.a.ai.next.push({ name: "start_task", input: { title, goal: "Say hello", then: "Tell them", ...(title === "Knows" ? { repository: "kitchen" } : {}) } })
    await h.a.send(h.ana, h.chat, "Do these")
    const of = async (title: string): Promise<string | undefined> => (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.find((x: { title: string }) => x.title === title)?.id
    await until("both", async () => await of("Knows") && await of("Asks"))
    const task = (await of("Knows"))!, asks = (await of("Asks"))!
    for (const x of [task, asks]) await h.ended(x)
    await h.more(task, write("a.txt", "a\n"))
    await until("the file", () => h.results(task).some((r) => /Made a\.txt/.test(r)))
    await h.ended(task)
    h.clock.ahead = 15 * day
    await h.restart()
    await until("its copy to go", () => !fs.existsSync(h.work(task)))
    const ran = () => h.a.db(h.ana).prepare("SELECT count(*) AS n FROM commands WHERE chat = ?").get(task)!.n, before = ran()
    await h.more(asks, { name: "others", input: { to: ["Knows"], ask: true, say: "What is in it?" } }, read, read, { name: "others", input: { answer: true, say: "a" } })
    await until("what it read", () => h.results(task).filter((r) => /Lines 1/.test(r)).length === 2)
    const [first, second] = h.results(task).filter((r) => /Lines 1/.test(r))
    assert.match(first!, /^Your copy was made again/)
    assert.match(second!, /^Lines 1 to 1/)
    assert.equal(ran(), before)
    await until("the answer", () => h.results(task).includes("It has your answer."))
    await until("the one that asked", async () => (await h.of(asks)).state === "done" && h.results(asks).length >= 3)
    await h.more(task, read)
    await until("the set-up", () => h.results(task).some((r) => /^The set-up command of this repository has run.*\n\nLines 1/s.test(r)))
  })

  test("a set-up command goes on when Fenir stops", { tags: ["code.copy"] }, async (t) => {
    const h = await home(t, { setup: "echo begun >> .git/count; sleep 4; echo done >> .git/count" }), count = () => { try { return fs.readFileSync(path.join(h.work(task), ".git", "count"), "utf8") } catch { return "" } }
    await h.add()
    const task = await h.task({ name: "read_file", input: { path: "tea.txt" } })
    await until("it to begin", () => count() === "begun\n")
    await h.a.stop()
    await until("it to end", () => count() === "begun\ndone\n")
    await h.a.start()
    assert.equal(h.a.db(h.ana).prepare("SELECT stop FROM commands WHERE chat = ?").get(task)!.stop, 0) // its runner isn't told to end it
  })

  test("stays as long as the person said that one nobody uses stays", { tags: ["code.rebuilt"] }, async (t) => {
    const h = await home(t), keep = (keeps: number | null) => h.a.call(h.ana, "PATCH", `/v1/repositories/${h.repository}`, { keeps })
    assert.equal((await h.add()).keeps, 14)
    const task = await h.task(write("a.txt", "a\n"))
    await h.ended(task)
    assert.deepEqual([(await keep(0)).status, (await keep(-1)).status], [409, 400])
    assert.equal((await keep(null)).body.repository.keeps, null)
    h.clock.ahead = 400 * day
    await h.restart()
    await new Promise((f) => setTimeout(f, 500))
    assert.ok(fs.existsSync(path.join(h.work(task), "a.txt")))
    await keep(30)
    await h.restart()
    await until("its copy to go", () => !fs.existsSync(h.work(task)))
    await h.more(task, { name: "read_file", input: { path: "a.txt" } })
    await until("the answer", () => h.results(task).some((r) => /^Your copy was made again\..*Git ignores.*\n\nLines 1 to 1 of 1/s.test(r)))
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

  test("one whose bot asks before commands is set up in the box, since the bot can have changed what that runs", { tags: ["code.copy", "code.planted"] }, async (t) => {
    for (const [level, is] of [["ask", "contained"], ["trusted", "trusted"]] as const) {
      const h = await home(t, { level, setup: "echo ready" })
      await h.add()
      const task = await h.task({ name: "read_file", input: { path: "tea.txt" } })
      await h.ended(task)
      assert.deepEqual(h.a.db(h.ana).prepare("SELECT command ->> 'level' AS level, command ->> 'web' AS web FROM commands WHERE chat = ?").all(task).map((c) => [c.level, c.web]), [[is, level === "ask" ? 1 : null]]) // the web as for the bot's other commands
      assert.deepEqual(await h.cards("approval", task), [])
    }
  })

  test("the set-up command of anyone but the owner runs as long as the owner lets their commands run, or until it ends", { tags: ["work.household"] }, async (t) => {
    const h = await home(t, { role: "member", folders: true }), { ana, a } = h, hour = 3600_000, began: unknown[] = []
    a.person("Olga", "owner")
    a.db(ana).prepare("INSERT INTO repositories (id, name, folder, base, setup, sites, files, created) VALUES (?, 'kitchen', ?, 'main', 'echo ready', '[]', '[]', 1)").run(h.repository, h.dir) // a member has only addresses, and there is none here to get one from
    for (const hours of [1, 9, 8760, null]) {
      a.server.changeSetting("portion", JSON.stringify({ hours }))
      const task = await h.task({ name: "run", input: { command: "echo x" } })
      await h.ended(task)
      const c = a.db(ana).prepare("SELECT command, outcome FROM commands WHERE chat = ? AND part = -1").get(task)
      began.push(c && (JSON.parse(c.command as string) as { timeoutMs?: number }).timeoutMs)
    }
    assert.deepEqual(began, [hour, 9 * hour, 8760 * hour, undefined])
  })

  test("all its changes can be saved, however many and in whatever they are written", { tags: ["code.good"] }, async (t) => {
    const h = await home(t, { role: "member" }), { ana, a } = h
    a.db(ana).prepare("INSERT INTO repositories (id, name, address, base, setup, sites, files, created) VALUES (?, 'kitchen', 'https://example.invalid/x', 'main', '', '[]', '[]', 1)").run(h.repository)
    const store = path.join(h.at, "code", ana.space, `${h.repository}.git`), latin = Buffer.from([0x54, 0xe9, 0x0a])
    fs.mkdirSync(path.dirname(store), { recursive: true })
    g(h.at, "clone", "-q", "--bare", h.dir, store)
    g(store, "update-ref", "refs/base/main", "main")
    const work = path.join(h.at, "theirs")
    g(h.at, "clone", "-q", store, work)
    fs.writeFileSync(path.join(work, "latin.txt"), latin)
    fs.writeFileSync(path.join(work, "long.txt"), "a line of the long one\n".repeat(900_000)) // about 20 MB
    g(work, "add", ".")
    g(work, "commit", "-q", "-m", "Long")
    g(work, "push", "-q", "origin", "HEAD:refs/heads/theirs")
    const task = randomUUID(), now = g(work, "rev-parse", "HEAD")
    await a.ok(ana, "POST", "/v1/tasks", { id: task, from: h.chat, goal: "Say hello", repository: h.repository })
    const get = (of: string, state = now) => fetch(`${a.base}/v1/tasks/${of}/patch?now=${state}`, { headers: { authorization: `Bearer ${ana.secret}` } })
    const res = await get(task), patch = Buffer.from(await res.arrayBuffer())
    assert.deepEqual([res.status, res.headers.get("content-disposition"), res.headers.get("x-content-type-options")], [200, 'attachment; filename="changes.patch"', "nosniff"])
    assert.ok(patch.length > 20_000_000)
    const fresh = path.join(h.at, "fresh"), file = path.join(h.at, "all.patch")
    fs.writeFileSync(file, patch)
    g(h.at, "clone", "-q", h.dir, fresh)
    g(fresh, "apply", file)
    assert.deepEqual(fs.readFileSync(path.join(fresh, "latin.txt")), latin)
    assert.equal(fs.statSync(path.join(fresh, "long.txt")).size, fs.statSync(path.join(work, "long.txt")).size)
    assert.ok((await get(task, "0".repeat(40))).status >= 400, "a state that isn't there is said before anything is sent")
    assert.equal((await get(randomUUID())).status, 404)
  })

  test("a chat that isn't one has none of its tools, and a bot starts one by the repository's name", { tags: ["code.copy"] }, async (t) => {
    const h = await home(t), names = () => h.a.ai.asked.at(-1)!.tools!.map((x) => x.name), start = () => JSON.stringify(h.a.ai.asked.at(-1)!.tools!.find((x) => x.name === "start_task"))
    await h.a.send(h.ana, h.chat, "Hello")
    await h.a.answered(h.ana, h.chat)
    assert.match(start(), /Only to change code: the folder or address of its Git repository\. One made in this chat you work on here"/)
    await h.add()
    await h.a.send(h.ana, h.chat, "Hello")
    await h.a.answered(h.ana, h.chat)
    assert.match(start(), /Only to change code: kitchen, or the folder or address of another Git repository\. One made in this chat/)
    for (const name of ["read_file", "edit_file", "write_file", "search_files", "repository"]) assert.ok(!names().includes(name), name)
    h.a.ai.next.push({ name: "start_task", input: { title: "Tea", goal: "Say hello", repository: "kitchen" } })
    await h.a.send(h.ana, h.chat, "Do it")
    await until("the task", async () => (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.length === 1)
    assert.equal((await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks[0].task.code.repository, h.repository)
  })
})

describe("a bot that is to work in a repository which isn't there yet", { tags: ["code.add"] }, () => {
  const start = (repository: string) => ({ name: "start_task", input: { title: "Tea", goal: "Say hello", repository } })
  const all = async (h: Awaited<ReturnType<typeof home>>) => (await h.a.ok(h.ana, "GET", "/v1/repositories")).repositories.map((r: { name: string }) => r.name)
  const begun = (h: Awaited<ReturnType<typeof home>>, n = 1) => until("the task", async () => (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.length === n)

  test("adds it without a question if the person wrote its folder, and uses it from then on however it is written", async (t) => {
    const h = await home(t)
    h.a.ai.next.push(start(h.dir))
    await h.a.send(h.ana, h.chat, `Please make tea in ${h.dir}.`)
    await begun(h)
    assert.deepEqual([await all(h), (await h.cards("approval", h.chat)).length], [["kitchen"], 0])
    const link = path.join(path.dirname(h.dir), "other-way")
    if (!windows) fs.symlinkSync(h.dir, link)
    for (const [i, as] of [`${h.dir}/`, "Kitchen", ...(windows ? [] : [link])].entries()) { // not named in this one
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
    assert.match((await m.a.answered(m.ana, m.chat)).text, /Only Fenir's owner can add a folder[^]+What you made in this chat you can work on here[^]+give the address/)
    assert.equal((await m.cards("approval", m.chat)).length, 0)
  })

  test("one that a bot made in its chat is refused at once, with what works instead", async (t) => {
    for (const level of ["ask", "contained", "trusted"] as const) {
      const h = await home(t, { level }), made = path.join(h.at, "jobs", h.ana.space, h.chat, "work", "twice")
      fs.mkdirSync(made, { recursive: true })
      g(made, "init", "-q", "-b", "main")
      g(made, "commit", "-q", "--allow-empty", "-m", "Begin")
      await h.add()
      h.a.ai.next.push(start(made))
      await h.a.send(h.ana, h.chat, "Fix it in two tasks")
      const { text } = await h.a.answered(h.ana, h.chat)
      assert.match(text, /in Fenir's own storage[^]+Nothing was started\. What you made in this chat you can work on here[^]+one of kitchen, or the address of a repository[^]+or a folder of the person's outside[^]+begins from what is committed/)
      // Nobody is asked for a yes that couldn't change it.
      assert.deepEqual([await all(h), (await h.cards("approval", h.chat)).length, (await h.a.ok(h.ana, "GET", "/v1/tasks")).tasks.length], [["kitchen"], 0, 0])
    }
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

describe("a task whose newest code can't be had", { tags: ["code.newest"] }, () => {
  const nowhere = (h: Awaited<ReturnType<typeof home>>) => { g(h.dir, "remote", "add", "origin", pathToFileURL(`${h.dir}-gone`).href) }
  const first = [write("a.txt", "a\n")]

  test("waits for the person, and begins from an older state only once they say so", async (t) => {
    const h = await home(t, { level: "trusted" })
    nowhere(h)
    await h.add()
    const task = await h.task(...first), q = await h.open(task)
    assert.deepEqual([q.of, q.may, q.value], ["older", ["once"], pathToFileURL(`${h.dir}-gone`).href])
    assert.match(q.command!, /ends with: Begin/)
    assert.deepEqual([(await h.of(task)).state, (await h.of(task)).why], ["waiting", "approval"])
    assert.ok(!fs.existsSync(h.work(task)))
    await h.say(q, "once")
    await h.ended(task)
    assert.ok(fs.existsSync(path.join(h.work(task), "a.txt")))
    assert.match(h.results(task)[0]!, /origin\/main can be older/)
    assert.equal((await h.cards("approval", task)).length, 1)
  })

  test("begins from the newest after all if it can be had by then", async (t) => {
    const h = await home(t)
    nowhere(h)
    await h.add()
    const task = await h.task(...first), q = await h.open(task)
    g(h.dir, "clone", "-q", "--bare", h.dir, `${h.dir}-gone`)
    await h.say(q, "once")
    await h.ended(task)
    assert.doesNotMatch(h.results(task)[0]!, /older/)
  })

  test("goes on by itself once the newest can be had, and takes the question back", async (t) => {
    const h = await home(t, { newestAgainMs: 100 })
    nowhere(h)
    await h.add()
    const task = await h.task(...first), q = await h.open(task)
    assert.match(q.command!, /Fenir tries again by itself/)
    await new Promise((f) => setTimeout(f, 500)) // it was tried more than once, and the question stays
    assert.equal((await h.open(task)).id, q.id)
    g(h.dir, "clone", "-q", "--bare", h.dir, `${h.dir}-gone`)
    assert.equal((await h.ended(task)).state, "done")
    assert.ok(fs.existsSync(path.join(h.work(task), "a.txt")))
    assert.doesNotMatch(h.results(task)[0]!, /older/)
    assert.deepEqual((await h.cards("approval", task)).map((x) => x.answer), ["withdrawn"])
  })

  test("goes on by itself after a restart, too", async (t) => {
    const h = await home(t, { newestAgainMs: 300 })
    nowhere(h)
    await h.add()
    const task = await h.task(...first)
    await h.open(task)
    await h.restart()
    h.steps.push(...first)
    g(h.dir, "clone", "-q", "--bare", h.dir, `${h.dir}-gone`)
    await h.ended(task)
    assert.ok(fs.existsSync(path.join(h.work(task), "a.txt")))
    assert.match(h.results(task)[0]!, /could be had meanwhile/)
    assert.equal((await h.cards("approval", task)).length, 1)
  })

  test("after a restart, what one person can have again makes only their own copy and takes back only their own question", async (t) => {
    const h = await home(t, { role: "member", folders: true, newestAgainMs: 200 }), { ana, a } = h, ben = a.person("Ben"), dir = `${h.dir}-ben`, task = randomUUID(), repository = randomUUID()
    a.person("Olga", "owner")
    nowhere(h)
    g(h.at, "clone", "-q", h.dir, dir)
    g(dir, "remote", "set-url", "origin", pathToFileURL(`${dir}-gone`).href)
    for (const [who, id, folder] of [[ana, h.repository, h.dir], [ben, repository, dir]] as const) a.db(who).prepare("INSERT INTO repositories (id, name, folder, base, setup, sites, files, created) VALUES (?, 'kitchen', ?, 'main', '', '[]', '[]', 1)").run(id, folder)
    a.db(ben).prepare("UPDATE bots SET commands = 'contained'").run()
    const mine = await h.task(...first)
    await h.open(mine)
    h.steps.push(...first)
    await a.ok(ben, "POST", "/v1/tasks", { id: task, from: await a.chat(ben), goal: "Say hello", title: "His tea", repository })
    const asked = (of: typeof ana) => a.db(of).prepare("SELECT answer FROM approvals WHERE of = 'older'").all().map((x) => x.answer), made = (of: typeof ana) => a.db(of).prepare("SELECT state FROM copies").all().map((x) => x.state)
    await until("his question", () => asked(ben).length === 1)
    await h.restart()
    h.steps.push(...first)
    g(h.dir, "clone", "-q", "--bare", h.dir, `${dir}-gone`)
    await until("his to go on", () => asked(ben)[0] === "withdrawn" && made(ben)[0] === "there")
    await new Promise((f) => setTimeout(f, 1000)) // hers was tried again meanwhile
    assert.deepEqual([asked(ana), made(ana), (await h.of(mine)).state], [[null], ["new"], "waiting"])
    assert.ok(!fs.existsSync(h.work(mine)) && fs.existsSync(path.join(h.at, "jobs", ben.space, task, "work")))
  })

  test("a no keeps it waiting and trying, and nobody is asked again", { tags: ["code.newest"] }, async (t) => {
    const h = await home(t, { newestAgainMs: 100 })
    nowhere(h)
    await h.add()
    const task = await h.task(...first, ...first), q = await h.open(task)
    await h.say(q, "declined")
    await new Promise((f) => setTimeout(f, 500)) // it was tried more than once
    assert.deepEqual([(await h.open(task)).id, (await h.of(task)).state, (await h.of(task)).why, h.results(task).filter((r) => r && r !== "null").length], [q.id, "waiting", "approval", 0])
    assert.ok(!fs.existsSync(h.work(task)))
    g(h.dir, "clone", "-q", "--bare", h.dir, `${h.dir}-gone`)
    assert.equal((await h.ended(task)).state, "done")
    assert.ok(fs.existsSync(path.join(h.work(task), "a.txt")))
    assert.doesNotMatch(h.results(task)[0]!, /older/)
    assert.deepEqual((await h.cards("approval", task)).map((x) => x.answer), ["withdrawn"])
  })

  test("after a no it still waits once Fenir was restarted, and begins once the person says so", { tags: ["code.newest"] }, async (t) => {
    const h = await home(t)
    nowhere(h)
    await h.add()
    const task = await h.task(...first), q = await h.open(task)
    await h.say(q, "declined")
    await h.restart()
    h.steps.push(...first)
    assert.equal((await h.open(task)).id, q.id)
    await h.say(q, "declined")
    assert.equal((await h.of(task)).state, "waiting")
    await h.say(q, "once")
    await h.ended(task)
    assert.ok(fs.existsSync(path.join(h.work(task), "a.txt")))
  })

  test("after a no the person can still stop it", async (t) => {
    const h = await home(t, { newestAgainMs: 100 })
    nowhere(h)
    await h.add()
    const task = await h.task(...first), q = await h.open(task)
    await h.say(q, "declined")
    assert.equal((await h.of(task)).state, "waiting")
    await h.a.ok(h.ana, "POST", `/v1/tasks/${task}/stop`)
    assert.equal((await h.ended(task)).state, "stopped")
    g(h.dir, "clone", "-q", "--bare", h.dir, `${h.dir}-gone`)
    await new Promise((f) => setTimeout(f, 500))
    // A try that was under way at the stop can still have made the copy. Nothing is done in it.
    assert.ok(!fs.existsSync(path.join(h.work(task), "a.txt")))
    assert.equal((await h.of(task)).state, "stopped")
    assert.deepEqual((await h.cards("approval", task)).map((x) => x.answer), ["withdrawn"])
  })

  test("the question outlives a restart", async (t) => {
    const h = await home(t)
    nowhere(h)
    await h.add()
    const task = await h.task(...first), q = await h.open(task)
    await h.restart()
    h.steps.push(...first)
    await h.say(q, "once")
    await h.ended(task)
    assert.ok(fs.existsSync(path.join(h.work(task), "a.txt")))
    assert.equal((await h.cards("approval", task)).length, 1)
  })

  test("several that need the copy at once ask once", async (t) => {
    const h = await home(t), { ask } = h.a.ai
    nowhere(h)
    await h.add()
    let asked = false
    h.a.ai.ask = async (r) => {
      if (asked || !r.system.includes("# The task") || !r.tools.length) return ask(r)
      asked = true
      return { text: "", calls: [{ id: "r1", name: "read_file", input: { path: "tea.txt" } }, { id: "r2", name: "search_files", input: {} }], tokens: { input: 20, output: 5, cached: 0 }, cut: false, kept: "{}" }
    }
    const task = await h.task()
    await h.say(await h.open(task), "once")
    await h.ended(task)
    assert.equal((await h.cards("approval", task)).length, 1)
    assert.match(h.results(task).join("\n"), /Lines 1 to 2[^]*tea\.txt/)
  })
})

describe("a bot that wants to bring its changes in", () => {
  test("asks each time, for exactly what is there then", { tags: ["code.ask"] }, async (t) => {
    const h = await home(t)
    await h.add()
    const merge = { name: "repository", input: { do: "merge", title: "Tea" } }, task = await h.task(write("a.txt", "a\n"), merge), q = await h.open(task)
    assert.deepEqual([q.of, q.may], ["merge", ["once"]])
    assert.deepEqual([(await h.of(task)).state, (await h.of(task)).why], ["waiting", "approval"])
    assert.ok(!fs.existsSync(path.join(h.dir, "a.txt")))
    await h.say(q, "once")
    await h.ended(task)
    assert.equal(fs.readFileSync(path.join(h.dir, "a.txt"), "utf8").replace("\r", ""), "a\n")
    assert.match(h.results(task)[1]!, /in main now/)
    await h.more(task, write("a.txt", "b\n"), merge)
    await h.say(await h.open(task), "declined")
    await until("the answer", () => h.results(task).some((r) => /said no/.test(r)))
    assert.equal(fs.readFileSync(path.join(h.dir, "a.txt"), "utf8").replace("\r", ""), "a\n")
  })

  test("the question outlives a restart, and the yes is for what was asked", { tags: ["code.ask"] }, async (t) => {
    const h = await home(t)
    await h.add()
    const merge = { name: "repository", input: { do: "merge", title: "Tea" } }, task = await h.task(write("a.txt", "a\n"), merge), q = await h.open(task)
    await h.restart()
    h.steps.push(merge)
    await h.say(q, "once")
    await h.ended(task)
    assert.equal(fs.readFileSync(path.join(h.dir, "a.txt"), "utf8").replace("\r", ""), "a\n")
    assert.equal((await h.cards("approval", task)).length, 1)
  })

  test("what was looked at before more came isn't brought in", { tags: ["code.good"] }, async (t) => {
    const h = await home(t)
    await h.add()
    const task = await h.task(write("a.txt", "a\n"))
    await h.ended(task)
    const before = await h.changes(task)
    await h.more(task, write("b.txt", "b\n"))
    await until("the second part", () => h.results(task).some((r) => /Made b\.txt/.test(r)))
    await h.ended(task)
    const late = await h.hand(task, "bring", before.now)
    assert.deepEqual([late.status, late.body.error], [409, "It was changed since then, so nothing was done. Look at what is there now."])
    assert.ok(!fs.existsSync(path.join(h.dir, "a.txt")))
    assert.equal((await h.changes(task)).end, null)
    assert.equal((await h.hand(task, "bring", (await h.changes(task)).now)).status, 200)
    assert.ok(fs.existsSync(path.join(h.dir, "b.txt")))
  })

  test("says where a push really goes, and a yes to one thing isn't one to another", { tags: ["code.ask", "code.push"] }, async (t) => {
    const h = await home(t), to = "https://localhost:1/theirs", push = { name: "repository", input: { do: "push" } }
    await h.add()
    g(h.dir, "remote", "add", "origin", pathToFileURL(h.dir).href)
    g(h.dir, "remote", "set-url", "--push", "origin", "https://localhost:1/mine") // it had none when it was added
    g(h.dir, "remote", "set-url", "--push", "origin", to)
    const task = await h.task(write("a.txt", "a\n"), push, { name: "repository", input: { do: "pull_request", title: "Tea" } }), q = await h.open(task)
    assert.deepEqual([q.of, q.value], ["push", to])
    // It goes elsewhere by the time of the yes.
    g(h.dir, "remote", "set-url", "--push", "origin", "https://localhost:1/other")
    await h.say(q, "once")
    await until("the next question", async () => (await h.cards("approval", task)).length === 2)
    assert.match(h.results(task).join("\n"), /is pushed to https:\/\/localhost:1\/other now, which isn't what was asked about/)
    const next = await h.open(task)
    assert.deepEqual([next.value, /open a pull request/.test(next.title)], ["https://localhost:1/other", true])
    await h.say(next, "declined")
    await h.ended(task)
  })

  test("nothing goes out, and nothing is asked, once commands were turned off while it got ready", { tags: ["code.ask"] }, async (t) => {
    for (const level of ["contained", "trusted"] as const) {
      const h = await home(t, { level, setup: "sleep 2" })
      g(h.dir, "remote", "add", "origin", pathToFileURL(h.dir).href)
      g(h.dir, "remote", "set-url", "--push", "origin", "https://localhost:1/mine")
      await h.add()
      const { bot } = h.a.db(h.ana).prepare("SELECT bot FROM chats WHERE id = ?").get(h.chat)!
      if (level === "contained") h.a.db(h.ana).prepare("INSERT INTO allowed (bot, of, value, title, at) VALUES (?, 'push', 'https://localhost:1/mine', 'x', 1)").run(bot!)
      const task = await h.task(write("a.txt", "a\n"))
      await h.ended(task)
      assert.equal((await h.a.call(h.ana, "DELETE", `/v1/chats/${task}/commands/files`)).status, 200) // so that it is set up once more
      await h.more(task, { name: "repository", input: { do: "push" } })
      await until("the set-up", () => h.a.db(h.ana).prepare("SELECT 1 FROM commands WHERE chat = ? AND state <> 'settled'").get(task))
      await h.a.ok(h.ana, "PATCH", `/v1/bots/${bot}`, { commands: "off" })
      await h.ended(task)
      assert.deepEqual(await h.cards("approval", task), [])
      assert.match(h.results(task).join("\n"), /was changed meanwhile, so nothing was done/)
    }
  })

  test("a question about a push goes when the bot's setting changes", { tags: ["code.ask"] }, async (t) => {
    const h = await home(t)
    g(h.dir, "remote", "add", "origin", pathToFileURL(h.dir).href)
    g(h.dir, "remote", "set-url", "--push", "origin", "https://localhost:1/mine")
    await h.add()
    const task = await h.task(write("a.txt", "a\n"), { name: "repository", input: { do: "push" } }), q = await h.open(task)
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.a.db(h.ana).prepare("SELECT bot FROM chats WHERE id = ?").get(task)!.bot}`, { commands: "off" })
    await h.say(q, "once").catch(() => {}) // too late
    await h.ended(task)
    assert.equal(h.a.db(h.ana).prepare("SELECT answer FROM approvals WHERE id = ?").get(q.id)!.answer, "withdrawn")
    assert.match(h.results(task).join("\n"), /so nothing was done/)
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
