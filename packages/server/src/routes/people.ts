// Setting up, joining, signing in, and each person's own devices and password.
import { object, text } from "@fenir/protocol"
import { BadRequest, route, type Context } from "../http.ts"
import type { SignedIn } from "../people.ts"

type Fields = Record<string, unknown>
function oneOf<const T extends string>(x: unknown, what: string, values: readonly T[]): T {
  if (!values.includes(x as T)) throw new BadRequest(`${what} has to be ${values.join(" or ")}`)
  return x as T
}

/** A browser keeps its secret in a cookie that no script can read. Other apps get it in the answer. */
async function signsIn(c: Context, f: (b: Fields) => Promise<SignedIn>) {
  const b = object(c.body, "body"), keep = oneOf(b.keep, "keep", ["cookie", "secret"])
  if (keep === "cookie") c.ownSite() // no other site signs this browser in as someone else
  const { session, secret } = await f(b)
  c.updates.tell("devices", session.person)
  if (c.phone) c.away.knows(c.phone)
  if (keep === "secret") return { person: session.person, session: session.id, secret }
  c.setCookie(secret)
  return { person: session.person, session: session.id }
}

route("house", "GET", "/v1/house", (c) => ({ setUp: c.people.setUpCode() === undefined, ...c.away.here() }))
route("set-up", "POST", "/v1/set-up", async (c) => {
  const answer = await signsIn(c, (b) => c.people.setUp(text(b.code, "code"), text(b.name, "name"), text(b.password, "password"), text(b.device, "device"), c.phone))
  c.updates.tell("people")
  return answer
})
route("join-look", "POST", "/v1/join/look", (c) => c.people.look(text(object(c.body, "body").code, "code")))
route("join", "POST", "/v1/join", async (c) => {
  const answer = await signsIn(c, (b) => c.people.join(text(b.code, "code"), text(b.password, "password"), text(b.device, "device"), c.phone))
  c.updates.tell("people")
  return answer
})
route("sign-in", "POST", "/v1/sign-in", (c) => signsIn(c, (b) =>
  c.people.signIn(text(b.name, "name"), text(b.password, "password"), text(b.device, "device"), c.phone)))
route("sign-out", "DELETE", "/v1/sign-in", (c) => {
  const { id, person } = c.session()
  c.people.end(person, id)
  if (c.cookie) c.setCookie(undefined)
})

route("me", "GET", "/v1/me", (c) => {
  const s = c.session(), { name, role } = c.people.all().find((p) => p.id === s.person)!
  if (c.cookie) c.setCookie(c.cookie) // the 90 days start again, as the session's do
  return { person: s.person, name, role, space: c.server.personalSpace(s.person), session: s.id }
})
route("password", "PUT", "/v1/me/password", (c) => {
  const s = c.session(), b = object(c.body, "body")
  return c.people.changePassword(s, text(b.now, "now"), text(b.next, "next"))
})
route("devices", "GET", "/v1/devices", (c) => ({ devices: c.people.sessions(c.person()) }))
route("device-end", "DELETE", "/v1/devices/:session", (c) => c.people.end(c.person(), c.params.session!))

route("people", "GET", "/v1/people", (c) => { c.person(); return { people: c.people.all() } })
route("invites", "GET", "/v1/invites", (c) => ({ invites: c.people.invites(c.person()) }))
route("invite", "POST", "/v1/invites", (c) => {
  const owner = c.person(), b = object(c.body, "body")
  const made = c.people.invite(owner, text(b.name, "name"), oneOf(b.role, "role", ["member", "guest"]))
  c.updates.tell("people", owner)
  return made
})
route("invite-withdraw", "DELETE", "/v1/invites/:invite", (c) => {
  c.people.withdraw(c.person(), c.params.invite!)
  c.updates.tell("people", c.person())
})
