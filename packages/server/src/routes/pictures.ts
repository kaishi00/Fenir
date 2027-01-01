// The pictures that people give their bots. The app makes them small before they come here.
import { bad, id, isColor, largestMoving, largestStill } from "@fenir/protocol"
import { route, Stream, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

/** The body is the bytes themselves: `still` of them are the picture that stands still, and the rest, if any, the one that moves. `id`: of this change, and of the picture. The app makes it, so that asking again changes nothing. `color`: its strongest one, as "#rrggbb". */
route("bot-picture-put", "PUT", "/v1/bots/:bot/picture", (c) => {
  const a = account(c), color = c.query.get("color"), all = c.body as Buffer, still = /^[1-9]\d{0,9}$/.test(c.query.get("still") ?? "") ? Number(c.query.get("still")) : bad("still has to be a number")
  if (color !== null && !isColor(color)) bad("color has to be like #a9b6ff")
  if (still > all.length) bad("this isn't all of it")
  return { bot: c.chats.pictureBot(a, c.params.bot!, id(c.query.get("id")), { still: all.subarray(0, still), moving: still < all.length ? all.subarray(still) : null, color }) }
}, largestStill + largestMoving, "bytes")
route("bot-picture-remove", "DELETE", "/v1/bots/:bot/picture", (c) => ({ bot: c.chats.pictureBot(account(c), c.params.bot!, id(c.query.get("id"))) }))
/** `moving=true`: the one that moves. The app keeps both itself, so that they go when the person signs out. */
route("bot-picture", "GET", "/v1/bots/:bot/picture/:picture", (c) => {
  const { type, bytes } = c.chats.picture(account(c), c.params.bot!, c.params.picture!, c.query.get("moving") === "true")
  return new Stream((res) => {
    res.writeHead(200, { "content-type": type, "content-length": bytes.length, "content-disposition": "attachment", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin" })
    res.end(bytes)
  })
})
