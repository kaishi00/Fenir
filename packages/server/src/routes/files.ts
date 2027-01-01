// A person's files: adding, listing, getting and deleting them.
import fs from "node:fs"
import { pipeline } from "node:stream"
import { bad, id, integer, largestPiece, object, text } from "@fenir/protocol"
import { onlyToSave, route, Stream, type Context } from "../http.ts"
import { NotFound } from "../storage.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("files", "GET", "/v1/files", (c) => c.kept.list(account(c), c.query.get("words") ?? undefined, c.query.get("before") ?? undefined))
/** `size`: how many bytes it has. They come after this, in pieces. `smallOf`: a picture of theirs, for the copy that models get of it. */
route("file-begin", "POST", "/v1/files", (c) => { const a = account(c), b = object(c.body, "body"); return { file: c.kept.begin(a, id(b.id), text(b.name, "name"), integer(b.size, "size"), b.smallOf === undefined ? null : id(b.smallOf, "smallOf")) } })
route("file", "GET", "/v1/files/:file", (c) => ({ file: c.kept.get(account(c), c.params.file!) }))
/** The body is the bytes themselves. `at`: where in the file they begin. If something is missing before them, the answer says how far it is, in `has`. */
route("file-bytes", "PUT", "/v1/files/:file/bytes", async (c) => {
  const a = account(c), at = /^\d{1,12}$/.test(c.query.get("at") ?? "") ? Number(c.query.get("at")) : bad("at has to be a number")
  return { file: await c.kept.put(a, c.params.file!, at, c.body as Buffer) }
}, largestPiece, "bytes")
/** The bytes of one. `headers`: what is said of them besides that nothing in them may act here. */
const bytesOf = async (file: string, size: number, headers: Record<string, string>) => {
  const from = await fs.promises.open(file)
  return new Stream((res) => {
    res.writeHead(200, { "content-length": size, ...onlyToSave, ...headers })
    pipeline(from.createReadStream(), res, () => {}) // whoever left doesn't get the rest
  }, () => void from.close())
}
/** Always to save it, never to open it here: a page or a drawing in it could act as the person. */
route("file-content", "GET", "/v1/files/:file/content", (c) => {
  const f = c.kept.content(account(c), c.params.file!), name = encodeURIComponent(f.name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`)
  return bytesOf(f.file, f.size, { "content-type": f.type, "content-disposition": `attachment; filename*=UTF-8''${name}` })
})
/** A picture as it is shown: small, always a JPEG, and without where it was taken. */
route("file-picture", "GET", "/v1/files/:file/picture", (c) => { const f = c.kept.picture(account(c), c.params.file!); return bytesOf(f.file, f.size, { "content-type": "image/jpeg", "content-disposition": "attachment" }) })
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

/** How much each person's files take. The owner sees everyone's, and nothing else of them. */
route("space", "GET", "/v1/space", (c) => ({ people: c.kept.space(account(c)) }))
route("space-limit", "PUT", "/v1/space", (c) => {
  const a = account(c), b = object(c.body, "body")
  c.kept.limit(a, id(b.person, "person"), b.limit === null ? null : integer(b.limit, "limit"))
  return { people: c.kept.space(a) }
})
