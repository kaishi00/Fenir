// A bot's own picture on the server: kept, given back, replaced, and gone with its bot.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { largestMoving, largestStill, type Bot } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { app, follow, type App, type Device } from "./app.ts"
import { jpeg, movingPng, png } from "./made.ts"

const ask = async (a: App, d: Device, method: string, at: string, body?: Buffer) => {
  const r = await fetch(a.base + at, { method, headers: { connection: "close", authorization: `Bearer ${d.secret}` }, ...(body ? { body: new Uint8Array(body) } : {}) }), bytes = Buffer.from(await r.arrayBuffer())
  return { status: r.status, type: r.headers.get("content-type"), rules: r.headers.get("content-security-policy"), kept: r.headers.get("cache-control"), bytes, json: () => JSON.parse(bytes.toString()) }
}
const give = (a: App, d: Device, bot: string, id: string, still: Buffer, moving = Buffer.alloc(0)) => ask(a, d, "PUT", `/v1/bots/${bot}/picture?id=${id}&still=${still.length}`, Buffer.concat([still, moving]))
const setup = async (t: TestContext) => { const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana) as [Bot]; return { a, ana, bot } }
const webp = (kind: string) => Buffer.from(`RIFF\x64\0\0\0WEBPVP8X\x0a\0\0\0${"\0".repeat(10)}${kind}\0\0\0\0`, "latin1")

describe("a bot's own picture", { tags: ["bot.picture"] }, () => {
  test("it is kept as it came, still and moving, also after a restart, and its face stays beneath it", async (t) => {
    const { a, ana, bot } = await setup(t), id = randomUUID(), still = jpeg(256, 256), moving = movingPng("waving")
    const { bot: now } = (await give(a, ana, bot.id, id, still, moving)).json()
    assert.deepEqual([now.picture, now.face, now.n > bot.n], [{ id, moves: true }, bot.face, true])
    await a.stop()
    await a.start()
    const seen = await ask(a, ana, "GET", `/v1/bots/${bot.id}/picture/${id}`), moves = await ask(a, ana, "GET", `/v1/bots/${bot.id}/picture/${id}?moving=true`)
    assert.deepEqual([seen.type, moves.type, seen.kept, seen.rules], ["image/jpeg", "image/png", "no-store", "default-src 'none'; sandbox"])
    assert.ok(seen.bytes.equals(still) && moves.bytes.equals(moving))
  })
  test("asking again changes nothing, another one takes its place, and without one it has its face", async (t) => {
    const { a, ana, bot } = await setup(t), one = randomUUID(), two = randomUUID()
    const first = (await give(a, ana, bot.id, one, png("one"), movingPng("one"))).json().bot
    assert.deepEqual((await give(a, ana, bot.id, one, png("one"), movingPng("one"))).json().bot, first)
    assert.deepEqual((await give(a, ana, bot.id, two, webp("VP8 "))).json().bot.picture, { id: two, moves: false })
    for (const at of [one, `${one}?moving=true`, `${two}?moving=true`]) assert.equal((await ask(a, ana, "GET", `/v1/bots/${bot.id}/picture/${at}`)).status, 404)
    assert.equal((await ask(a, ana, "GET", `/v1/bots/${bot.id}/picture/${two}`)).type, "image/webp")
    const gone = `/v1/bots/${bot.id}/picture?id=${randomUUID()}`, bare = await a.ok(ana, "DELETE", gone)
    assert.deepEqual([bare.bot.picture, bare.bot.face], [undefined, bot.face])
    assert.deepEqual(await a.ok(ana, "DELETE", gone), bare)
  })
  test("one that is asked again after its answer was lost leaves what another device did since", async (t) => {
    const { a, ana, bot } = await setup(t), one = randomUUID(), two = randomUUID(), at = `/v1/bots/${bot.id}/picture`, now = async () => (await a.bots(ana))[0]!.picture?.id
    await give(a, ana, bot.id, one, png("one"))
    await give(a, ana, bot.id, two, png("two"))
    assert.equal((await give(a, ana, bot.id, one, png("one"))).json().bot.picture.id, two)
    const gone = randomUUID(), three = randomUUID()
    await a.ok(ana, "DELETE", `${at}?id=${gone}`)
    assert.equal(await now(), undefined)
    assert.equal((await give(a, ana, bot.id, two, png("two"))).json().bot.picture, undefined)
    await give(a, ana, bot.id, three, png("three"))
    await a.ok(ana, "DELETE", `${at}?id=${gone}`)
    assert.equal(await now(), three)
    for (const rest of ["", "?id=../up"]) assert.equal((await ask(a, ana, "DELETE", at + rest)).status, 400)
    assert.equal(await now(), three)
  })
  test("the person's other devices hear of it, and other changes leave it", async (t) => {
    const { a, ana, bot } = await setup(t), id = randomUUID(), other = follow(a.base, ana), sees = () => other.state.bots[bot.id]?.picture?.id
    await other.has("start")
    await give(a, ana, bot.id, id, png("one"))
    await until("the picture", () => sees() === id)
    assert.deepEqual((await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { name: "Kiko", face: null })).bot.picture, { id, moves: false })
    await a.ok(ana, "DELETE", `/v1/bots/${bot.id}/picture?id=${randomUUID()}`)
    await until("the face", () => other.state.bots[bot.id] !== undefined && sees() === undefined)
    await other.cut()
  })
  test("what isn't a picture, is too large, or doesn't move where it should is refused, and nothing changes", async (t) => {
    const { a, ana, bot } = await setup(t), at = `/v1/bots/${bot.id}/picture`, id = randomUUID(), page = Buffer.from("<svg onload=alert(1)>")
    await give(a, ana, bot.id, id, png("there"))
    const other = () => randomUUID()
    for (const [still, moving] of [[page, undefined], [png("x"), page], [png("x"), png("doesn't move")], [movingPng("x"), undefined], [png("x".repeat(largestStill)), undefined], [png("x"), movingPng("x".repeat(largestMoving))]] as const)
      assert.equal((await give(a, ana, bot.id, other(), still, moving)).status, 409)
    for (const rest of ["", `?id=${other()}`, `?id=${other()}&still=0`, `?id=${other()}&still=999`, "?id=../up&still=3"]) assert.equal((await ask(a, ana, "PUT", at + rest, png("x"))).status, 400)
    assert.equal((await give(a, ana, bot.id, other(), Buffer.concat([png("x"), Buffer.alloc(largestStill + largestMoving)]))).status, 400)
    assert.deepEqual((await a.bots(ana))[0]!.picture, { id, moves: false })
  })
  test("its color comes with the bot, and only a color is one", async (t) => {
    const { a, ana, bot } = await setup(t), put = (color: string) => ask(a, ana, "PUT", `/v1/bots/${bot.id}/picture?id=${randomUUID()}&still=${png("x").length}&color=${encodeURIComponent(color)}`, png("x"))
    assert.equal((await put("#ffb27a")).json().bot.picture.color, "#ffb27a")
    for (const no of ["red", "#fff", "#ffb27a;}", "#FFB27A", ""]) assert.equal((await put(no)).status, 400)
    assert.equal((await a.bots(ana))[0]!.picture!.color, "#ffb27a")
    await give(a, ana, bot.id, randomUUID(), png("another"))
    assert.equal((await a.bots(ana))[0]!.picture!.color, undefined)
  })
  test("it goes with its bot", async (t) => {
    const { a, ana } = await setup(t), kiko = a.bot(ana, "Kiko"), id = randomUUID()
    await give(a, ana, kiko.id, id, png("Kiko"), movingPng("Kiko"))
    await a.ok(ana, "DELETE", `/v1/bots/${kiko.id}`, { name: "Kiko" })
    assert.equal((await ask(a, ana, "GET", `/v1/bots/${kiko.id}/picture/${id}`)).status, 404)
    assert.equal(a.db(ana).prepare("SELECT count(*) AS n FROM bot_pictures").get()!.n, 0)
  })
})
