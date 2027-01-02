// What a bot follows up on by itself, and whether it does.
import { bad, integer, object, oneOf, parseChoice } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

/** `all`: also those that are closed. */
route("follows", "GET", "/v1/bots/:bot/follows", (c) => { const a = account(c), bot = c.params.bot!; return { ...c.follows.list(a, bot, c.query.get("all") === "true"), ...c.wakes.of(a, bot) } })
/** `model`: with which one it looks, null for its own. `plan`: whether it may use a plan for that. */
route("follows-turn", "PUT", "/v1/bots/:bot/follows", (c) => {
  const { on, model, plan } = object(c.body, "body"), a = account(c), bot = c.params.bot!, turn = on === undefined || typeof on === "boolean" ? on : bad("on"), choice = model === undefined || model === null ? model : parseChoice(model)
  if (choice) c.models.check(a, choice)
  if (choice !== undefined || plan !== undefined) c.wakes.choose(a, bot, { ...(choice === undefined ? {} : { model: choice }), ...(plan === undefined ? {} : { plan: typeof plan === "boolean" ? plan : bad("plan") }) })
  const all = turn === undefined ? c.follows.list(a, bot) : c.follows.turn(a, bot, turn)
  c.wakes.changed(a)
  return { ...all, ...c.wakes.of(a, bot) }
})
/** `version`: what it was when the person looked at it. If it is another by now, nothing changes. */
route("follow-answer", "POST", "/v1/follows/:follow/answer", (c) => {
  const b = object(c.body, "body")
  const a = account(c), follow = c.follows.answer(a, c.params.follow!, oneOf(b.what, "what", ["dismiss", "reopen"]), b.version === undefined ? undefined : integer(b.version, "version"))
  c.wakes.changed(a)
  return { follow }
})
