// How far into the home a browser goes is its bot's own, and only the owner's bots get there at all.
import assert from "node:assert/strict"
import { once } from "node:events"
import http from "node:http"
import net, { type AddressInfo } from "node:net"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { openHome, openReach, openWayOut, type Reach } from "../packages/home/src/index.ts"
import { folder } from "../packages/runner/test/helpers.ts"
import { openBrowsing } from "../packages/runner/src/browsers.ts"
import { openReaches } from "../packages/server/src/browser-reach.ts"
import { openServer } from "../packages/server/src/storage.ts"

const linux = { skip: process.platform !== "linux", tags: ["household.isolation"], timeout: 60_000 }, all: Reach = { home: "all", administer: true }

/** A service at home, and a runner with the real filter. `opens`: whether the filter of one bot's browser, by who and which, lets it through to that. */
async function home(t: TestContext, shared: boolean) {
  const service = http.createServer((_, r) => r.end("the NAS")).listen(0, "127.0.0.1")
  await once(service, "listening")
  const port = (service.address() as AddressInfo).port, filters: net.Server[] = []
  const browsing = openBrowsing({ dir: folder(t), shared, wayOut: (networks, far) => {
    const f = openWayOut(openReach(openHome({ networks }), { reach: far, fenir: () => far().fenir, here: true }))
    filters.push(f)
    return f
  } })
  t.after(async () => { await browsing.close(); service.closeAllConnections(); service.close() })
  const ask = (space: string, bot: string, reach: object, what = "turn") => browsing.doing(space, { do: what, bot, chat: `chat-${space}`, home: [], reach }, { signal: new AbortController().signal, part: async () => {} })
  const opens = async (nth: number, to = port) => {
    const s = net.connect(filters[nth]!.address() as string)
    s.write(`CONNECT 127.0.0.1:${to} HTTP/1.1\r\n\r\n`)
    const [said] = await once(s, "data")
    return { yes: String(said).startsWith("HTTP/1.1 200"), ended: once(s, "close"), close: () => s.destroy() }
  }
  return { port, ask, opens, filters }
}
const reachOf = (reach: Reach, at: number, port = 1) => ({ ...reach, run: "one", at, fenir: { port, doors: [], addresses: [] } })

test("a member's and a guest's bot is kept out of the home, even if it was saved for them that it isn't", { tags: linux.tags }, (t) => {
  const server = openServer(path.join(folder(t), "server"))
  t.after(() => server.close())
  const reaches = openReaches(server, { saved: () => all, port: () => 8420, doors: () => [] })
  const of = (role: "owner" | "member" | "guest") => { const p = server.addPerson(role, role), { home, administer } = reaches(server.access(p, server.personalSpace(p)), "nova"); return { home, administer } }
  assert.deepEqual([of("owner"), of("member"), of("guest")], [all, { home: "closed", administer: false }, { home: "closed", administer: false }])
})

test("a computer that the household shares opens the home for nobody, whatever it is told", linux, async (t) => {
  const { ask, opens, port } = await home(t, true)
  await ask("ben", "nova", reachOf(all, 1, port))
  assert.equal((await opens(0)).yes, false)
  await ask("ben", "nova", reachOf(all, 2), "reach")
  assert.equal((await opens(0)).yes, false)
})

test("two bots that use browsers at once keep what each was given, and what is taken back is gone at once", linux, async (t) => {
  const { ask, opens, filters } = await home(t, false)
  await ask("ana", "nova", reachOf({ home: "all", administer: false }, 1))
  await ask("ana", "atlas", reachOf({ home: "closed", administer: false }, 2))
  assert.equal(filters.length, 2)
  const novas = await opens(0)
  assert.deepEqual([novas.yes, (await opens(1)).yes], [true, false])
  await ask("ana", "nova", reachOf({ home: "closed", administer: false }, 4), "reach")
  await novas.ended
  // Said before that, but it arrives later.
  await ask("ana", "nova", reachOf(all, 3))
  assert.deepEqual([(await opens(0)).yes, (await opens(1)).yes], [false, false])
  assert.equal(filters.length, 2)
  // A server that started again counts from the start, and what it says is newer.
  await ask("ana", "nova", reachOf(all, 5))
  assert.equal((await opens(0)).yes, true)
  await ask("ana", "nova", { ...reachOf({ home: "closed", administer: false }, 1), run: "two" }, "reach")
  assert.equal((await opens(0)).yes, false)
})
