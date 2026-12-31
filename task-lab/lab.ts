// One group of tasks through Fenir's own server, with one layout and one model for the tasks. See wire.mjs for what is changed.
//   node lab.ts --fenir <code> --out <folder> --most <tokens> --do record --group coding [--brief]
//   node lab.ts … --do run --group coding --layout today|group|fork [--worker gpt-6-luna] [--start together|apart] [--name a]
//   node lab.ts … --do probe
// The access token comes in on the first line of stdin and is only kept in memory and in the throwaway server's sealed store. --dry plays the model.
import fs from "node:fs"; import path from "node:path"; import { randomUUID } from "node:crypto"; import { spawnSync } from "node:child_process"; import { parseArgs } from "node:util"; import { pathToFileURL } from "node:url"
import { groups } from "./scripts.mjs"; import { checks, pages, search } from "./pages.mjs"; import { endOf, laidOut, openWire, size, taskOf } from "./wire.mjs"
const { values: v } = parseArgs({ options: { fenir: { type: "string" }, out: { type: "string" }, most: { type: "string", default: "100000" }, do: { type: "string" }, group: { type: "string", default: "coding" }, layout: { type: "string", default: "today" }, worker: { type: "string" }, main: { type: "string", default: "gpt-6.2-sol" }, start: { type: "string", default: "together" }, name: { type: "string", default: "" }, brief: { type: "boolean", default: false }, dry: { type: "boolean", default: false }, only: { type: "string" }, take: { type: "string", default: "" } } })
const here = import.meta.dirname, out = path.resolve(v.out!), log = path.join(out, "requests.jsonl"), g = (groups as any)[v.group!], n: number = g.n
fs.mkdirSync(out, { recursive: true })
const spentBefore = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").reduce((s, l) => { const r = JSON.parse(l); return s + (r.input ?? 0) + (r.output ?? 0) }, 0) : 0
const token = v.dry ? "dry" : fs.readFileSync(0, "utf8").split("\n")[0]!.trim()
if (!token) throw new Error("No token.")
const at = (f: string) => pathToFileURL(path.join(v.fenir!, f)).href, { app } = await import(at("packages/server/test/app.ts")), { says, words } = await import(at("packages/server/test/openai.ts"))
const afters: (() => unknown)[] = [], t: any = { after: (f: () => unknown) => afters.push(f), diagnostic() {}, name: "lab" }
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const w = openWire({ log, most: Number(v.most), spent: spentBefore })
w.models = async () => new Response(JSON.stringify({ models: [...new Set([v.main!, v.worker ?? v.main!])].map((slug) => ({ slug, visibility: "list", display_name: slug })) }), { headers: { "content-type": "application/json" } })

// ---- the tools, which work only in throwaway folders and on made-up pages
const inCode = v.group !== "research", source = v.group === "hard" ? "hard" : "code", mods = v.group === "hard" ? ["filter", "merge", "settle", "dates"] : ["parse", "categorize", "split", "recurring", "budget", "report"], each = v.group === "hard" ? 8 : 6, checkFile = `checks/${v.group === "hard" ? "hard" : "run"}.mjs`
const homes = new Map<string, string>(), work = path.join(out, "work", `${v.group}-${v.name || v.do}-${v.layout}-${v.worker ?? "same"}-${v.start}`); fs.rmSync(work, { recursive: true, force: true })
function home(chat: string): string { let d = homes.get(chat); if (!d) { d = path.join(work, chat.slice(0, 8)); fs.cpSync(path.join(here, source), d, { recursive: true }); homes.set(chat, d) } return d }
function inside(chat: string, name: unknown): string { const d = home(chat), f = path.resolve(d, String(name)); if (!f.startsWith(d + path.sep)) throw new Error("That is outside the project."); return f }
const s = (description: string) => ({ type: "string", description }), object = (properties: object, required = Object.keys(properties)) => ({ type: "object", properties, required })
const tool = (name: string, description: string, input: object, run: (chat: string, i: any) => string, more: object = {}) => ({ name, description, input, work: true, ...more, async run(_: unknown, chat: string, i: any) { try { return { text: run(chat, i) } } catch (e) { return { text: `That didn't work: ${(e as Error).message}`, failed: true } } } })
const coding = [
  tool("read_file", "Reads a file of the project, or lists a folder.", object({ path: s("From the project's folder, such as src/money.js or .") }), (c, i) => { const f = inside(c, path.join(i.path, i.path === "." ? "package.json" : "")), p = i.path === "." ? path.dirname(f) : f; return fs.statSync(p).isDirectory() ? fs.readdirSync(p, { recursive: true }).sort().join("\n") : fs.readFileSync(p, "utf8") }, { looks: true }),
  tool("write_file", "Writes a whole file of the project.", object({ path: s("Such as src/money.js"), text: s("All of it") }), (c, i) => { const f = inside(c, i.path); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, i.text); return `Written, ${i.text.split("\n").length} lines.` }),
  tool("run_tests", "Runs the project's tests and says what failed.", object({ file: s("Only this one, such as test/money.test.js") }, []), (c, i) => { const d = home(c), all = i.file ? [path.relative(d, inside(c, i.file))] : fs.readdirSync(path.join(d, "test")).map((f) => `test/${f}`); return all.map((f) => { const r = locked(d, [f]); return `${f}: ${r.status === 0 ? "passed" : "FAILED"}\n${(r.stdout + r.stderr).replaceAll(d, ".").split("\n").filter((l) => r.status !== 0 || /^ℹ (tests|pass|fail)/.test(l)).join("\n").slice(0, 5000)}` }).join("\n") }),
]
/** Code that a model wrote gets one folder to read and nothing else: no network, no other program, no environment. */
function locked(dir: string, args: string[], also: string[] = []) { return spawnSync(process.execPath, ["--permission", `--allow-fs-read=${fs.realpathSync(dir)}`, ...also.map((x) => `--allow-fs-read=${x}`), ...args], { cwd: fs.realpathSync(dir), env: {}, encoding: "utf8", timeout: 20_000, maxBuffer: 1e7 }) }
const research = [
  tool("search_pages", "Searches the travel pages. Gives ids, titles and how they begin.", object({ query: s("A few words") }), (_, i) => search(String(i.query)), { looks: true, outside: true }),
  tool("open_page", "Opens one of the travel pages.", object({ id: s("Its id, such as trains-may") }), (_, i) => { const p = (pages as any)[i.id]; if (!p) throw new Error("There is no such page."); return `# ${p[0]}\n\n${p[1]}` }, { looks: true, outside: true }),
]

// ---- one server with one person and one chat
const day0 = Date.UTC(2027, 3, 26, 9), t0 = Date.now()
async function open() {
  const a = await app(t, { memory: true, now: () => day0 + (Date.now() - t0), tools: inCode ? coding : research }), ana = a.person("Ana", "owner")
  const sealed = a.server.secrets.seal(JSON.stringify({ type: "oauth", access: token, refresh: "none", expires: Date.now() + 1e9, clientId: "c" }), `sign-in/${ana.space}/openai`)
  a.db(ana).prepare("INSERT INTO sign_ins (provider, sealed) VALUES ('openai', ?)").run(sealed)
  const chat = await a.chat(ana)
  await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { account: "chatgpt", model: v.main } })
  return { a, ana, chat }
}
const file = (kind: string) => path.join(out, `recorded-${v.group}-${kind}${v.take}.json`), load = (kind: string) => JSON.parse(fs.readFileSync(file(kind), "utf8"))
const briefField = { type: "string", description: "With the first of several tasks that you start for one thing: all that every one of them needs to know, such as decisions, corrections and rules. Each gets it word for word before its own goal, so say in the goals only what is that task's own. With the others: empty" }
/** The request that starts the tasks, with a field more in start_task. */
function withBrief(b: any): any { for (const x of [b, ...b.input]) for (const t of x.tools ?? []) if (t.name === "start_task") { t.parameters.properties = { brief: briefField, ...t.parameters.properties }; t.parameters.required = ["brief", ...t.parameters.required ?? []] } return b }
const startsIn = (raw: string) => (endOf(raw)?.output ?? []).filter((o: any) => o.type === "function_call" && o.name === "start_task")

/** Some chats give nearly the same one with each task. The first holds for all. */
const briefOf = (r: any): string => r.starts.find((x: any) => x.brief)?.brief ?? ""
/** What every task of the coding group reads first, given with the brief. */
const docs = () => [v.group === "hard" ? "docs/EXTENSIONS.md" : "docs/ARCHITECTURE.md", "src/money.js", "test/money.test.js"].map((f) => `\n\n## The file ${f}, as it is now\n\n${fs.readFileSync(path.join(here, source, f), "utf8")}`).join("")

async function record() {
  // What was planned is the same for both ways of handing over: with --brief, only the last message is answered anew.
  const kind = v.brief ? "brief" : "today", planned: string[] = v.brief ? load("today").chat : [], chatRaw: string[] = []
  let k = 0, last = false
  const { a, ana, chat } = await open()
  w.plan = () => ({ who: "chat", note: { run: `record-${kind}`, group: v.group } })
  w.replay = (body: any, task: any) => (task ? says([words("Not now.")]) : !last && v.brief ? planned[k++] : undefined)
  w.onRaw = (_g: any, _b: any, raw: string, task: any) => { if (!task) chatRaw.push(raw) }
  const plannedN: number[] = []
  for (const [i, text] of g.says.entries()) {
    last = i === g.says.length - 1
    if (last && v.brief) { const old = w.replay; w.replay = (b: any, x: any) => { if (!x) withBrief(b); return old(b, x) } }
    await a.send(ana, chat, text)
    if (last) { // it can start them in one answer or one after the other
      const t1 = performance.now(), so = () => chatRaw.slice(plannedN.at(-1)).filter(endOf), count = () => so().reduce((k, r) => k + startsIn(r).length, 0)
      for (let i = 0; i < 1200 && count() < n; i++) { await pause(250); const x = so().at(-1); if (x && !(endOf(x).output ?? []).some((o: any) => o.type === "function_call")) break }
      console.log(`${count()} of ${n} tasks started in ${so().filter((r) => startsIn(r).length).length} answers, ${Math.round((performance.now() - t1) / 1000)} s`); await pause(v.dry ? 300 : 2000); break
    }
    const m = await a.answered(ana, chat); if (m.state !== "done") throw new Error(`The chat: ${m.state} ${m.problem}`)
    plannedN.push(chatRaw.length)
  }
  const at = chatRaw.findLastIndex((r) => endOf(r) && startsIn(r).length), starts = chatRaw.slice(plannedN.at(-1), at + 1).flatMap(startsIn).slice(0, n)
  if (starts.length !== n || (v.brief && !starts.some((x: any) => JSON.parse(x.arguments).brief?.length > 200))) throw new Error(`Not usable: ${starts.length} of ${n} tasks. ${JSON.stringify(starts.map((x: any) => x.arguments))}`)
  fs.writeFileSync(file(kind), JSON.stringify({ chat: chatRaw.slice(0, plannedN.at(-1)), start: chatRaw.slice(plannedN.at(-1), at + 1), starts: starts.map((x: any) => JSON.parse(x.arguments)) }, null, 1))
  console.log(kind, starts.length, "tasks", starts.map((x: any) => x.arguments.length).join(" "))
}

/** The same group again, with the chat's answers as they were recorded, up to where the tasks begin. */
async function run() {
  const layout = v.layout!, r = load(layout === "today" ? "today" : "brief"), canned: string[] = [...r.chat, ...r.start], note = { take: v.take || "1", run: `${v.name}${layout}/${v.worker ?? "same"}/${v.start}`, group: v.group }
  const brief = briefOf(r) + (layout === "docs" ? docs() : ""), key = randomUUID().replaceAll("-", "")
  let k = 0, parent: any, warm: Promise<void> | undefined, firstDone!: () => void, first: string | undefined; const oneRead = new Promise<void>((ok) => { firstDone = ok }), begun = performance.now(); let started = 0
  const { a, ana, chat } = await open()
  w.plan = (_b: any, task: any) => (task ? { who: "task", layout, model: v.worker, parent, brief, key, note, done: () => { if (task.goal === first) firstDone() } } : { who: "chat", note })
  w.replay = (b: any, task: any) => {
    if (task || k >= canned.length) return undefined
    if (startsIn(canned[k]!).length && !parent) parent = structuredClone(b), started = performance.now()
    return canned[k++]
  }
  w.before = async (_b: any, task: any) => {
    if (!task) return
    if (layout === "fork" && !v.dry) await (warm ??= warmUp(parent, note)) // as it is in life, where the chat has just asked this
    if (v.start === "apart") { if (first === undefined) first = task.goal; else if (task.goal !== first) await oneRead }
  }
  for (const [i, text] of g.says.entries()) {
    await a.send(ana, chat, text)
    if (i < g.says.length - 1) { const m = await a.answered(ana, chat); if (m.state !== "done") throw new Error(`The chat: ${m.state} ${m.problem}`) }
  }
  const all = () => a.db(ana).prepare("SELECT t.chat, t.state, t.why, c.title FROM tasks t JOIN chats c ON c.id = t.chat ORDER BY t.nr").all() as any[]
  let end: any, since = 0 // when all had ended without a word from the chat after it
  for (let i = 0; i < 2400; i++) { await pause(500); const ts = all(); if (ts.length >= r.starts.length && ts.every((x) => !["running", "queued"].includes(x.state))) { const m = (await a.messages(ana, chat)).at(-1); if ((m.from === "model" && m.state !== "writing") || w.stopped || !r.starts.some((x: any) => x.then) || performance.now() - (since ||= performance.now()) > 20_000) { end = m; break } else since ||= performance.now() } }
  const took = Math.round(lastEnd(a, ana) - started), results: any[] = []
  // Where the chat doesn't go on by itself, the person asks. Its own answer is what they get of all this.
  if (!w.stopped && end?.from !== "model") { await a.send(ana, chat, inCode ? "All tasks have ended. What came of them, in a few lines?" : "All tasks have ended. Give me the plan for the weekend now, on one screen."); for (let i = 0; i < 480; i++) { await pause(500); end = (await a.messages(ana, chat)).at(-1); if (end.from === "model" && end.state !== "writing") break } }
  const extra = all().slice(r.starts.length).map((x) => x.title)
  for (const x of all().slice(0, r.starts.length)) {
    const said = (a.db(ana).prepare("SELECT text FROM messages WHERE chat = ? AND sender = 'model' AND text <> '' ORDER BY created DESC LIMIT 1").get(x.chat)?.text ?? "") as string
    results.push({ title: x.title, state: x.state, why: x.why, steps: a.db(ana).prepare("SELECT count(*) AS n FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.call IS NOT NULL").get(x.chat).n, ...grade(x, said, results.length), said })
  }
  const right = results.reduce((s, x) => s + x.right, 0), of = results.reduce((s, x) => s + x.of, 0)
  fs.appendFileSync(path.join(out, "results.jsonl"), `${JSON.stringify({ ...note, took, right, of, extra, plan: planOf(end?.text ?? ""), results, end: end?.text })}\n`)
  console.log(note.run, note.group, `${right}/${of}`, v.group === "research" ? `plan ${planOf(end?.text ?? "").right}/18` : "", extra.length ? `extra: ${extra.join(", ")}` : "", `${Math.round(took / 1000)} s`, results.map((x) => `${x.what}:${x.right}/${x.of} ${x.state}${x.why ? `(${x.why})` : ""} ${x.steps}`).join(", "), `spent ${w.spent}`)
  for (const x of results) if (x.missed.length) console.log("  ", x.what, x.missed.join(" | "))
}
function planOf(text: string) { const missed = Object.values(checks as any).flatMap((c: any) => Object.entries(c.must as Record<string, RegExp>).filter(([, re]) => !re.test(text)).map(([k]) => k)); return { right: 18 - missed.length, missed } }
/** When the last task ended, by this clock. */
function lastEnd(a: any, ana: any): number { const at = Number(a.db(ana).prepare("SELECT max(ended) AS at FROM tasks").get().at ?? 0); return at ? at - day0 + t0 - performance.timeOrigin : performance.now() }
function grade(x: any, said: string, i: number) {
  let what = "?", got: Record<string, true | string> = {}
  if (inCode) {
    const d = homes.get(x.chat); what = (d && mods.find((m) => fs.existsSync(path.join(d, "src", `${m}.js`)))) ?? mods.find((m) => new RegExp(m, "i").test(x.title)) ?? mods[i]!
    const r = locked(d ?? home(x.chat), [path.join(fs.realpathSync(here), checkFile), fs.realpathSync(d ?? home(x.chat)), what], [path.join(fs.realpathSync(here), checkFile)])
    try { got = JSON.parse(r.stdout) } catch { got = { "the checks ran": r.stderr.slice(0, 200) } }
    if (Object.keys(got).length < each) got = Object.fromEntries(Array.from({ length: each }, (_, j) => [`check ${j + 1}`, "no module"]))
  } else {
    what = Object.keys(checks).find((k) => (checks as any)[k].fits.test(x.title)) ?? Object.keys(checks)[i]!
    for (const [k, re] of Object.entries((checks as any)[what].must as Record<string, RegExp>)) got[k] = re.test(said) || "missing"
  }
  const all = Object.entries(got); return { what, of: all.length, right: all.filter(([, r]) => r === true).length, missed: all.filter(([, r]) => r !== true).map(([k, r]) => `${k}: ${r}`) }
}
const real = globalThis.fetch
async function ask(body: any, note: object, who = "probe"): Promise<any> { try { return await asked(body, note, who) } catch (e) { return { status: 0, raw: `no answer: ${(e as Error).message}` } } }
async function asked(body: any, note: object, who: string): Promise<any> { // through the same wire, so that it is counted
  const id = randomUUID(); w.asks.set(id, { who, layout: "today", note })
  const res = await real("https://api.openai.com/v1/responses", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "user-agent": "fenir", "x-lab": id, ...(body.prompt_cache_key ? { "session-id": body.prompt_cache_key } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) }), raw = await res.text()
  return { status: res.status, raw, end: endOf(raw) }
}
/** Has the provider read what the chat had asked when it started the tasks. Its answer isn't used. */
async function warmUp(parent: any, note: object): Promise<void> { const { end, status, raw } = v.dry ? { end: undefined, status: 200, raw: "" } as any : await ask(parent, { ...note, warm: true }, "chat"); if (status !== 200) throw new Error(`Warming up: ${status} ${raw.slice(0, 200)}`); void end }

/** Only the beginnings: who finds what whom has read. Each asks for one word. */
async function probe() {
  const lines: string[] = [], one = async (what: string, body: any) => { const t1 = performance.now(), { end, status, raw } = await ask({ ...body, tool_choice: "none" }, { run: "probe", what }), u = end?.usage, l = `${what}: ${status} in ${u?.input_tokens} read ${u?.input_tokens_details?.cached_tokens} written ${u?.input_tokens_details?.cache_write_tokens} ${Math.round(performance.now() - t1)} ms${status === 200 ? "" : ` ${raw.slice(0, 300)}`}`; lines.push(l); console.log(l); return end }
  const bodies = JSON.parse(fs.readFileSync(path.join(out, `bodies-${v.group}.json`), "utf8")) as { parent: any; tasks: any[]; brief: string }, short = { reasoning: { effort: "low" } }
  const fresh = (b: any, word: string) => { const c = structuredClone(b), d = c.input.find((i: any) => i.role === "developer" && typeof i.content === "string"); d.content = `${word}\n${d.content}`; return c } // so that nothing is found from an earlier probe
  const only = v.only?.split(",")
  for (const model of [v.main!, ...(v.worker ? [v.worker] : [])]) for (const layout of ["today", "group", "group-own-keys", "docs", "fork"]) {
    if (only && !only.includes(layout)) continue
    if (layout === "fork" && model !== v.main) continue
    for (const start of ["together", "apart"]) {
      const word = randomUUID().slice(0, 8), key = randomUUID().replaceAll("-", ""), parent = { ...fresh(bodies.parent, word), prompt_cache_key: key }
      const all = bodies.tasks.slice(0, 3).map((b) => { const x = laidOut(layout === "fork" ? b : fresh(b, word), { layout: layout.split("-")[0], model, parent, brief: bodies.brief + (layout === "docs" ? docs() : ""), key } as any); return { ...x, ...short, ...(layout === "today" || layout === "group-own-keys" ? { prompt_cache_key: randomUUID().replaceAll("-", "") } : {}) } })
      if (layout === "fork") await one(`${model} ${layout} ${start} parent`, { ...parent, model, ...short })
      if (start === "together") await Promise.all(all.map((b, i) => one(`${model} ${layout} ${start} ${i + 1}`, b))); else for (const [i, b] of all.entries()) await one(`${model} ${layout} ${start} ${i + 1}`, b)
    }
  }
  fs.appendFileSync(path.join(out, "probe.txt"), `${lines.join("\n")}\n`)
}
/** The first requests of a group, as Fenir makes them, for the probe. Nothing is sent. */
async function bodies() {
  const r = load("brief"), canned = [...r.chat, ...r.start]; let k = 0, parent: any; const tasks: any[] = [], { a, ana, chat } = await open()
  w.replay = (b: any, task: any) => { if (task) { if (!tasks.some((x) => taskOf(x)!.goal === task.goal)) tasks.push(structuredClone(b)); return says([words("ok")]) } if (k < canned.length) { if (startsIn(canned[k]!).length) parent ??= structuredClone(b); return canned[k++] } return says([words("ok")]) }
  for (const [i, text] of g.says.entries()) { await a.send(ana, chat, text); if (i < g.says.length - 1) await a.answered(ana, chat) }
  for (let i = 0; i < 60 && tasks.length < r.starts.length; i++) await pause(250)
  fs.writeFileSync(path.join(out, `bodies-${v.group}.json`), JSON.stringify({ parent, tasks, brief: briefOf(r) }))
  const b = briefOf(r); for (const layout of ["today", "group", "fork"]) console.log(layout, tasks.map((x) => size(laidOut(x, { layout, parent, brief: b, key: "k" } as any))).join(" "))
  console.log("parent", size(parent), "brief", size(b))
}
/** What the plan offers. */
async function models() { delete w.models; const r = await real("https://api.openai.com/v1/models", { headers: { authorization: `Bearer ${token}`, "user-agent": "fenir" } }), b: any = await r.json(); console.log(r.status, (b.models ?? []).map((m: any) => `${m.slug}(${m.visibility}, usual effort ${m.default_reasoning_level})`).join(" "), [...r.headers].filter(([k]) => /limit|usage|quota|codex|plan|credit/i.test(k)).join(" ")) }
if (v.dry) (await import("./dry.mjs")).play(w, { says, words, here, group: v.group, n })
await ({ record, run, probe, bodies, models } as any)[v.do!]()
for (const f of afters.reverse()) await f()
process.exit(0)
