// The household's browsers: everyone who shares a computer gets a turn. Linux only, as the browser is.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import http from "node:http"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Done, Picture } from "@fenir/browser"
import { site } from "../../browser/test/rig.ts"
import { openBrowsing, usualMost } from "../src/browsers.ts"
import { folder, until } from "./helpers.ts"

/** Ana, Ben and Cem, each with a bot of the same name. `part`: what is said while they act. */
async function household(t: TestContext, o: { shared?: boolean; restMs?: number; answerMs?: number; fits?: () => boolean }) {
  const out = await site(t, (q, r) => { if (q.url !== "/slow") r.end(`<h1>Shop</h1><a href="/slow">Slow</a>`) })
  const dir = folder(t), wayOut = () => http.createServer((q, r) => { q.pipe(http.request({ port: out.port, host: "127.0.0.1", path: new URL(q.url!).pathname }, (x) => { r.writeHead(x.statusCode!, x.headers); x.pipe(r) }).on("error", () => r.destroy())) })
  const browsing = openBrowsing({ dir, shared: true, wayOut, most: 2, fits: () => true, ...o })
  t.after(() => browsing.close())
  const of = (space: string) => {
    const parts: unknown[] = [], pictures: Picture[] = []
    const ask = (what: object, signal = new AbortController().signal, to = parts) => browsing.doing(space, { home: [], bot: "nova", chat: `chat-${space}`, ...what }, { signal, part: async (p) => { to.push(p) } })
    return { parts, pictures, ask, act: (act: object, signal?: AbortSignal) => ask({ do: "act", act }, signal) as Promise<Done>, watch: (signal: AbortSignal) => ask({ do: "watch" }, signal, pictures) }
  }
  return { dir, ana: of("ana"), ben: of("ben"), cem: of("cem") }
}
const open = { do: "open", address: "http://shop.test/" }

describe("the household's browsers", { skip: process.platform !== "linux", concurrency: 2, timeout: 120_000, tags: ["browser.turns"] }, () => {
  test("the browser of someone who is asked something isn't the one that makes room", async (t) => {
    const { ana, ben, cem } = await household(t, { restMs: 1000 }), answered = new AbortController()
    await ana.act(open)
    const held = ana.ask({ do: "hold" }, answered.signal)
    await ben.act(open)
    assert.match((await cem.act(open)).page!.text, /Shop/)
    assert.doesNotMatch((await ana.act({ do: "read" })).page!.text, /closed since/)
    assert.match((await ben.act({ do: "read" })).page!.text, /closed since/)
    answered.abort()
    await held
  })

  test("a third person waits, hears so, and gets the browser that has rested", async (t) => {
    const { ana, ben, cem } = await household(t, { restMs: 6000 })
    await Promise.all([ana.act(open), ben.act(open)])
    await Promise.all([ana, ben].map((p) => p.act({ do: "read" }))) // one can have started long before the other, and have rested by now
    const begun = Date.now(), third = cem.act(open)
    await until("word that it waits", () => cem.parts.length)
    // Whoever has theirs goes on meanwhile.
    assert.equal((await ben.act({ do: "read" })).done, "yes")
    assert.match((await third).page!.text, /Shop/)
    assert.ok(Date.now() - begun > 3000, "nobody lost it in the middle of something")
    assert.deepEqual([cem.parts, ana.parts, ben.parts], [[{ waits: "turn" }, { waits: null }], [], []])
    // Ana's is there again with its page, once another has rested.
    assert.match((await ana.act({ do: "read" })).page!.text, /closed since[\s\S]*Shop/)
  })

  test("someone who looks sees that it waits, and one that was given up on takes no turn", async (t) => {
    const { ana, ben, cem } = await household(t, { restMs: 2000 })
    await cem.act(open)
    await ana.act(open)
    await ben.act(open) // which takes Cem's
    const looking = new AbortController(), watched = [ana.watch(looking.signal), ben.watch(looking.signal)]
    await until("both pages", () => ana.pictures.length && ben.pictures.length)
    const gone = new AbortController(), given = cem.act({ do: "read" }, gone.signal), eyes = new AbortController(), seen = cem.watch(eyes.signal)
    await until("a picture that says so", () => cem.pictures.some((p) => p.queued))
    gone.abort()
    assert.match((await given).why!, /stopped/)
    eyes.abort()
    await seen.catch(() => {})
    looking.abort()
    await Promise.all(watched)
    await new Promise((r) => setTimeout(r, 3000))
    // Had it kept its place, one of these would have been stopped for it.
    for (const p of [ana, ben]) assert.doesNotMatch((await p.act({ do: "read" })).page!.text, /closed since/)
  })

  test("one that hangs holds nobody up", async (t) => {
    const { dir, ana, ben, cem } = await household(t, { restMs: 1000, answerMs: 500 })
    await ana.act(open)
    await ben.act(open)
    const pid = Number(execFileSync("pgrep", ["-f", `main.ts ${path.join(dir, "browsers", "ana")} `], { encoding: "utf8" }).trim().split("\n")[0])
    process.kill(pid, "SIGSTOP")
    try { assert.match((await cem.act(open)).page!.text, /Shop/) } finally { process.kill(pid, "SIGCONT") }
  })

  test("the owner says how many run, and without a number the memory decides", async (t) => {
    assert.deepEqual([4, 8, 16, 64].map((gb) => usualMost(gb * 2 ** 30)), [2, 5, 11, 46])
    const { ana, ben, cem } = await household(t, { restMs: 60_000 }), says = (p: typeof ana, atOnce: number | null) => p.ask({ do: "act", act: open, atOnce })
    await ana.act(open)
    await ben.act(open)
    await says(cem, null)
    assert.deepEqual(cem.parts, [])
    await assert.rejects(says(ana, 0))

    // No memory for another, whatever the owner says. The first one starts always.
    let room = false
    const tight = await household(t, { restMs: 5000, fits: () => room })
    await says(tight.ana, null)
    const second = says(tight.ben, null)
    await until("word that it waits", () => tight.ben.parts.length)
    await second
    assert.deepEqual(tight.ben.parts, [{ waits: "turn" }, { waits: null }])
    room = true
    await says(tight.cem, null)
    assert.deepEqual(tight.cem.parts, [])
  })

  test("a computer that is its owner's alone has its own line", async (t) => {
    const { ana, ben, cem } = await household(t, { shared: false, restMs: 15_000 }) // a busy computer takes long to get to the third
    await Promise.all([ana, ben].map((p) => p.act(open)))
    await Promise.all([ana, ben].map((p) => p.act({ do: "read" }))) // one can have started long before the other, and have rested by now
    await cem.act(open)
    assert.deepEqual(cem.parts, [{ waits: "turn" }, { waits: null }])
  })
})
