// A person's files: adding, listing, getting and deleting them.
import fs from "node:fs"
import { pipeline } from "node:stream"
import { bad, id, integer, largestPiece, object, text } from "@fenir/protocol"
import { route, Stream, type Context } from "../http.ts"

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
/** Always to save it, never to open it here: a page or a drawing in it could act as the person. */
route("file-content", "GET", "/v1/files/:file/content", async (c) => {
  const f = c.kept.content(account(c), c.params.file!), from = await fs.promises.open(f.file)
  return new Stream((res) => {
    const name = encodeURIComponent(f.name).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`)
    res.writeHead(200, {
      "content-type": f.type, "content-length": f.size, "content-disposition": `attachment; filename*=UTF-8''${name}`, "cache-control": "no-store",
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin",
    })
    pipeline(from.createReadStream(), res, () => {}) // whoever left doesn't get the rest
  }, () => void from.close())
})
route("file-remove", "DELETE", "/v1/files/:file", (c) => { c.kept.remove(account(c), c.params.file!) })

/** How much each person's files take. The owner sees everyone's, and nothing else of them. */
route("space", "GET", "/v1/space", (c) => ({ people: c.kept.space(account(c)) }))
route("space-limit", "PUT", "/v1/space", (c) => {
  const a = account(c), b = object(c.body, "body")
  c.kept.limit(a, id(b.person, "person"), b.limit === null ? null : integer(b.limit, "limit"))
  return { people: c.kept.space(a) }
})
