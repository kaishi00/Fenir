// The search services, against what they answered for real.
import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { drawn } from "../src/web/firecrawl.ts"
import { parallel, searxng, type Service } from "../src/web/search.ts"
import { fair } from "../src/web/tool.ts"
import { events, hits, json, result, services, type Answers } from "./search-services.ts"

const s = { goal: "Find out when to sow beans", words: ["sow beans outdoors month", "bean sowing calendar"] }, never = new AbortController().signal
const why = (x: Service, session?: string): Promise<string> => x.search(s, never, session).then(() => "", (e: Error) => e.message)
const found = [
  { address: "https://beans.example/sow", title: "When to sow beans", text: "Sow them from the middle of May.\n\nNot before the last frost.", date: "2026-04-02" },
  { address: "https://garden.example/calendar", title: "garden.example", text: "A calendar for the garden." },
]
async function open(t: TestContext) { const it = await services(t); return { it, free: parallel(undefined, { at: it.parallelAt, ms: 1000 }), paid: parallel("a-key", { at: it.parallelAt, ms: 1000 }), own: searxng(`${it.base}/searx`, { ms: 1000 }) } }

test("Parallel's answer is found in every form that it may come in", { tags: ["web.search"] }, async (t) => {
  const { it, free } = await open(t), all = JSON.stringify(result(1)), half = all.indexOf(",") + 1, note = JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { x: 1 } })
  const forms: Record<string, Answers> = {
    "an event": (_, r) => events(r).end(`event: message\ndata: ${all}\n\n`), "with other lines": (_, r) => events(r).end(`: hello\r\n\r\nid: 7\r\ndata: ${note}\r\n\r\nretry: 100\r\nevent: message\r\ndata:${all}\r\n\r\n`),
    "over several lines": (_, r) => events(r).end(`data: ${all.slice(0, half)}\ndata: ${all.slice(half)}\n\n`), "after others, in pieces": async (_, r) => { events(r); for (const part of `data: ${note}\n\ndata: {"id":2,"result":{}}\n\ndata: ${all}\n\n`.match(/[^]{1,99}/g)!) await new Promise((next) => r.write(part, next)); r.end() },
    "a stream that stays open": (_, r) => events(r).write(`data: ${all}\n\n`), "without an end": (_, r) => events(r).end(`data: ${all}`),
    "plain JSON": (_, r) => json(r, 200, result(1)), "only as text": (_, r) => { const { structuredContent: _s, ...rest } = result(1).result; json(r, 200, { jsonrpc: "2.0", id: 1, result: rest }) },
  }
  for (const [form, answers] of Object.entries(forms)) { it.parallel = answers; assert.deepEqual(await free.search(s, never), { hits: found, session: "session_1" }, form) }
  it.parallel = (_, r) => json(r, 200, result(1, [])); assert.deepEqual((await free.search(s, never)).hits, [])
  it.parallel = (_, r) => json(r, 200, result(1, [{ url: "javascript:x" }, { title: "No address" }, null, { ...hits[0], url: "https://BEANS.example/sow#top" }])); assert.deepEqual((await free.search(s, never)).hits, [found[0]])
})

test("what is sent is the bot's words and nothing else, and only without a key the session", { tags: ["web.search"] }, async (t) => {
  const { it, free, paid, own } = await open(t)
  await free.search(s, never); await free.search(s, never, "session_1"); await paid.search(s, never, "session_1"); await own.search(s, never)
  const sent = (more = {}) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "web_search", arguments: { objective: s.goal, search_queries: s.words, ...more } } })
  assert.deepEqual(it.asked.map((q) => q.body), [sent(), sent({ session_id: "session_1" }), sent(), undefined])
  assert.deepEqual(it.asked.map((q) => q.headers.authorization), [undefined, undefined, "Bearer a-key", undefined])
  assert.equal(it.asked[3]!.path, "/searx/search?q=sow+beans+outdoors+month&format=json")
  for (const q of it.asked) { assert.equal(q.headers["user-agent"], "Fenir"); assert.deepEqual(Object.keys(q.headers).filter((h) => /cookie|referer|origin|forwarded|session/.test(h)), []) }
  assert.deepEqual([free.sent(s), own.sent(s)], [[s.goal, ...s.words].join("\n"), s.words[0]])
  assert.equal((await paid.search(s, never)).session, undefined)
})

test("what a service refuses is said in its own words, and what never comes ends", { tags: ["web.search"] }, async (t) => {
  const { it, free, paid, own } = await open(t), limit = { error: { code: -32000, message: "You've hit the free-tier <b>rate limit." } }
  const cases: [Answers, Service, RegExp][] = [
    [(_, r) => json(r, 429, limit, { "retry-after": "503" }), free, /^Parallel doesn't take more searches for now: “You've hit the free-tier \(b>rate limit\.”\. A key of their own/], [(_, r) => json(r, 429, limit), paid, /for now: “[^”]+”\.$/],
    [(_, r) => json(r, 401, { code: 16, message: "Invalid API key (C.1)" }), paid, /^Parallel refused the key: “Invalid API key \(C\.1\)”\.$/], [(_, r) => r.writeHead(502).end("<html>"), free, /^Parallel answered with the error 502\.$/],
    [(_, r) => json(r, 200, { jsonrpc: "2.0", id: 1, result: { isError: true, content: [{ type: "text", text: "Unknown session." }] } }), free, /^Parallel refused this: “Unknown session\.”\.$/], [(_, r) => json(r, 200, { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Bad" } }), free, /^Parallel refused this: “Bad”\.$/],
    [(_, r) => r.writeHead(200).end("Hello"), free, /can't be read/], [(_, r) => events(r).end("data: nonsense\n\n"), free, /can't be read/], [(_, r) => r.writeHead(200, { "content-type": "application/json" }).end("x".repeat(3 * 2 ** 20)), free, /far more than an answer/],
    [() => {}, free, /^Parallel didn't answer within 1 seconds\. This may have counted/], [(_, r) => events(r).write(": still here\n\n"), free, /didn't answer/], [(_, r) => r.destroy(), free, /^Parallel couldn't be reached\.$/], [(_, r) => r.writeHead(302, { location: `${it.base}/mcp` }).end(), paid, /couldn't be reached/],
  ]
  for (const [answers, by, says] of cases) { it.parallel = answers; assert.match(await why(by), says) }
  assert.equal(it.asked.length, cases.length) // nothing is asked twice
  const others: [Answers, RegExp][] = [
    [(_, r) => r.writeHead(403).end(), /"json" to "formats"/], [(_, r) => r.writeHead(500).end(), /^SearXNG answered with the error 500\.$/], [(_, r) => r.end("<html>"), /can't be read/], [() => {}, /^SearXNG didn't answer/],
    [(_, r) => json(r, 200, { results: [], unresponsive_engines: [["one", "timeout"], ["two", "CAPTCHA"]] }), /^None of SearXNG's engines answered: “one, two”\.$/], [(_, r) => r.writeHead(301, { location: `${it.base}/searx/search?q=x` }).end(), /couldn't be reached/],
  ]
  for (const [answers, says] of others) { it.searxng = answers; assert.match(await why(own), says) }
  it.searxng = (_, r) => json(r, 200, { results: [], unresponsive_engines: [] })
  assert.deepEqual(await own.search(s, never), { hits: [] })
  const stop = new AbortController(), waits = assert.rejects(own.search(s, stop.signal), { name: "AbortError" })
  stop.abort(); await waits
})

test("Firecrawl's answer counts only with the address where it ended, and an older one is asked as it was", async (t) => {
  const { it } = await open(t), at = "https://beans.example/", draw = () => drawn(it.base, at, never, 1000), why = () => draw().then(() => "", (e: Error) => e.message)
  assert.deepEqual([(await draw()).address, (await draw()).links, (await draw()).title], [at, ["https://beans.example/on"], "Drawn"])
  const says = it.firecrawl
  it.firecrawl = (_, r) => json(r, 200, { data: { markdown: "[A](https://a.example/Bean_(plant)) [B](https://a.example/b)", metadata: { url: at } } })
  assert.deepEqual((await draw()).links, ["https://a.example/Bean_(plant)", "https://a.example/b"])
  it.firecrawl = (q, r) => { if (q.path === "/v2/scrape") r.writeHead(404).end(); else says(q, r) }
  assert.equal((await draw()).address, at)
  for (const [metadata, reason] of [[{ sourceURL: at }, /didn't say which address/], [{ url: at, statusCode: 404 }, /error 404/]] as const) { it.firecrawl = (_, r) => json(r, 200, { success: true, data: { markdown: "x", metadata } }); assert.match(await why(), reason) }
  it.firecrawl = (_, r) => json(r, 500, { success: false }); assert.match(await why(), /error 500/)
  it.firecrawl = (_, r) => r.end("x"); assert.match(await why(), /can't be read/)
  it.firecrawl = () => {}; assert.match(await why(), /didn't answer/)
})

test("results share the room, and what a short one leaves goes to the others", () => {
  assert.equal(fair([10, 20], 100), Infinity)
  assert.equal(fair([10, 100, 200], 110), 50)
  assert.equal(fair([100, 100], 0), 0)
})
