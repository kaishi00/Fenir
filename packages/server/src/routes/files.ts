// A person's files: adding, listing, getting and deleting them.
import fs from "node:fs"
import { pipeline } from "node:stream"
import { bad, id, integer, largestPiece, list, object, text } from "@fenir/protocol"
import { onlyToSave, route, Stream, type Context } from "../http.ts"
import { NotFound } from "../storage.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("files", "GET", "/v1/files", (c) => c.kept.list(account(c), c.query.get("words") ?? undefined, c.query.get("before") ?? undefined))
/** `size`: how many bytes it has. They come after this, in pieces. `smallOf`: a picture of theirs, for the copy that models get of it. `voice`: they are speaking it into the app now. */
route("file-begin", "POST", "/v1/files", (c) => { const a = account(c), b = object(c.body, "body"); return { file: c.kept.begin(a, id(b.id), text(b.name, "name"), integer(b.size, "size"), b.smallOf === undefined ? null : id(b.smallOf, "smallOf"), b.voice === true) } })
/** Has a recording heard again, as `language` if the person says which. Null: they go on without it. */
route("file-said", "GET", "/v1/files/:file/heard", (c) => ({ text: c.kept.said(account(c), c.params.file!) }))
route("file-hear", "PUT", "/v1/files/:file/heard", (c) => { const a = account(c), { language } = object(c.body, "body"); return { file: c.kept.hearAgain(a, c.params.file!, language == null ? language as null | undefined : text(language, "language")) } })
route("file", "GET", "/v1/files/:file", (c) => ({ file: c.kept.get(account(c), c.params.file!) }))
/** The body is the bytes themselves. `at`: where in the file they begin. If something is missing before them, the answer says how far it is, in `has`. */
route("file-bytes", "PUT", "/v1/files/:file/bytes", async (c) => {
  const a = account(c), at = /^\d{1,12}$/.test(c.query.get("at") ?? "") ? Number(c.query.get("at")) : bad("at has to be a number")
  return { file: await c.kept.put(a, c.params.file!, at, c.body as Buffer) }
}, largestPiece, "bytes")
/** The part that is asked for, or undefined for all of it. Null: there is no such part. A player asks for one after the other, and for others when one jumps. */
function partOf(asked: string | undefined, size: number): { start: number; end: number } | null | undefined {
  const [, from, to] = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(asked ?? "") ?? []
  if (from === undefined || (!from && !to)) return undefined
  const start = from ? Number(from) : Math.max(0, size - Number(to)), end = from && to ? Math.min(Number(to), size - 1) : size - 1
  return start >= size || end < start ? from && to && Number(to) < start ? undefined : null : { start, end }
}
/** The bytes of one. `headers`: what is said of them besides that nothing in them may act here. */
const bytesOf = async (file: string, size: number, headers: Record<string, string>, asked?: string) => {
  const part = partOf(asked, size), from = await fs.promises.open(file), said = { "accept-ranges": "bytes", ...onlyToSave, ...headers }
  return new Stream((res) => {
    if (part === null) { void from.close(); return void res.writeHead(416, { ...said, "content-range": `bytes */${size}` }).end() }
    res.writeHead(part ? 206 : 200, { ...said, "content-length": part ? part.end - part.start + 1 : size, ...(part ? { "content-range": `bytes ${part.start}-${part.end}/${size}` } : {}) })
    pipeline(from.createReadStream(part ?? {}), res, () => {}) // whoever left doesn't get the rest
  }, () => void from.close())
}
/** To save it, never to open it as a page here: one could act as the person. Sound and video play from it. */
route("file-content", "GET", "/v1/files/:file/content", (c) => {
  const f = c.kept.content(account(c), c.params.file!), name = encodeURIComponent(f.name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`)
  return bytesOf(f.file, f.size, { "content-type": f.type, "content-disposition": `attachment; filename*=UTF-8''${name}` }, c.range)
})
/** A picture as it is shown. Of one that a person added it is small, always a JPEG, and without where it was taken. */
route("file-picture", "GET", "/v1/files/:file/picture", (c) => { const f = c.kept.picture(account(c), c.params.file!); return bytesOf(f.file, f.size, { "content-type": f.type, "content-disposition": "attachment" }) })
/** What a bot wrote for one that it made, for showing it. */
route("file-text", "GET", "/v1/files/:file/text", (c) => c.kept.source(account(c), c.params.file!))
/** The same as a page, for a frame in the app. Nothing in it runs, it gets nothing from anywhere, and it isn't of Fenir's own site there. */
route("file-page", "GET", "/v1/files/:file/page", (c) => {
  const { source, text } = c.kept.source(account(c), c.params.file!), { name } = c.kept.get(account(c), c.params.file!)
  if (source !== "page") throw new NotFound()
  const data = Buffer.from(text), drawing = /\.svg$/i.test(name)
  return new Stream((res) => void res.writeHead(200, {
    "content-length": data.length, "content-type": drawing ? "image/svg+xml" : "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-dns-prefetch-control": "off", "cross-origin-resource-policy": "same-origin",
    "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
  }).end(data), () => {})
})
/** Lets another of the person's bots read it, or takes that back. */
route("file-give", "PUT", "/v1/files/:file/bots/:bot", (c) => ({ file: c.kept.give(account(c), c.params.file!, c.params.bot!) }))
route("file-take-back", "DELETE", "/v1/files/:file/bots/:bot", (c) => ({ file: c.kept.takeBack(account(c), c.params.file!, c.params.bot!) }))
route("file-remove", "DELETE", "/v1/files/:file", (c) => { c.kept.remove(account(c), c.params.file!) })

/** How much each person's files take, how large one can be, and how much memory reading it may take. The owner sees everyone's, and nothing else of them. */
route("space", "GET", "/v1/space", (c) => c.kept.space(account(c)))
route("space-limit", "PUT", "/v1/space", (c) => {
  const a = account(c), b = object(c.body, "body")
  if (b.largest !== undefined) {
    const l = object(b.largest, "largest"), bytes = (n: "file" | "media") => (l[n] === undefined ? {} : { [n]: l[n] === null ? null : integer(l[n], n) })
    c.kept.setLargest(a, { ...bytes("file"), ...bytes("media") })
  }
  if (b.memory !== undefined) c.kept.setMemory(a, b.memory === null ? null : integer(b.memory, "memory"))
  if (b.whole !== undefined) c.kept.setWhole(a, typeof b.whole === "boolean" ? b.whole : bad("whole"))
  if (b.person !== undefined || (b.largest === undefined && b.memory === undefined && b.whole === undefined)) c.kept.limit(a, id(b.person, "person"), b.limit === null ? null : integer(b.limit, "limit"))
  return c.kept.space(a)
})

/** Hearing recordings: whether it is on, which languages this person speaks, how much memory has to be free for a further recording, and whether models that hear get the sound. */
route("hearing", "GET", "/v1/hearing", (c) => c.hearing.state(c.person()))
route("hearing-set", "PUT", "/v1/hearing", async (c) => {
  const person = c.person(), b = object(c.body, "body")
  if ([b.mine, b.on, b.keeps, b.sounds].filter((x) => x !== undefined).length > 1) bad("body") // each by itself, so that none is changed when the other can't be
  if (b.mine !== undefined) c.hearing.speaks(person, list(b.mine, "mine", (l) => text(l, "language")))
  if (b.keeps !== undefined) c.hearing.keep(person, b.keeps === null ? null : integer(b.keeps, "keeps", 1))
  if (b.sounds !== undefined) c.hearing.letSounds(person, typeof b.sounds === "boolean" ? b.sounds : bad("sounds"))
  if (b.on !== undefined) {
    await c.hearing.allow(person, typeof b.on === "boolean" ? b.on : bad("on"))
    if (b.on) void c.kept.sounds()
  }
  return c.hearing.state(person)
})
