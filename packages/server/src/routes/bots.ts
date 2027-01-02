// A person's bots, what they wrote about themselves, and their answers to what a bot suggests.
import { bad, commandLevels, faceColors, id, list, object, oneOf, parseChoice, shapes, text, yeses, type Fields } from "@fenir/protocol"
import { mayLet, onlyOwners } from "../admin.ts"
import type { About } from "../bots.ts"
import { mayChoose, mayRun } from "../command-tool.ts"
import { Refused } from "../commands.ts"
import { route, type Context } from "../http.ts"
import type { Access } from "../storage.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }
const yes = (x: unknown, what: string): boolean => (typeof x === "boolean" ? x : bad(what))
const maybe = <K extends string>(b: Fields, ...names: K[]): { [N in K]?: string } => Object.fromEntries(names.flatMap((n) => (b[n] === undefined ? [] : [[n, text(b[n], n)]]))) as { [N in K]?: string }

function aboutIn(b: Fields): About {
  const face = b.face === undefined || b.face === null ? b.face : object(b.face, "face"), shape = face && oneOf(face.shape, "shape", shapes)
  return {
    ...maybe(b, "name", "personality", "instructions"),
    ...(face === undefined ? {} : { face: face && { shape: shape!, color: face.color === null ? null : oneOf(face.color, "color", faceColors) } }),
    ...(b.notices === undefined ? {} : { notices: yes(b.notices, "notices") }),
    ...(b.web === undefined ? {} : { web: yes(b.web, "web") }),
    ...(b.browser === undefined ? {} : { browser: yes(b.browser, "browser") }),
    ...(b.commands === undefined ? {} : { commands: oneOf(b.commands, "commands", commandLevels) }),
    ...(b.administers === undefined ? {} : { administers: yes(b.administers, "administers") }),
    ...(b.model === undefined ? {} : { model: parseChoice(b.model) }),
    ...(b.taskModel === undefined ? {} : { taskModel: b.taskModel === null ? null : parseChoice(b.taskModel) }),
  }
}

function checkModels(c: Context, a: Access, { model, taskModel }: About): void {
  if (model) c.models.check(a, model)
  if (!taskModel) return
  if (!c.models.find(a, taskModel)) throw new Refused("This model isn't there any more. Choose another one.")
  c.models.check(a, taskModel)
}

route("bots", "GET", "/v1/bots", (c) => ({ bots: c.chats.bots(account(c)) }))
/** How many bytes a change of the long texts may bring. The app also sends what was there before. */
const longest = 1 << 24
/** The app makes its ID. Asked again, there is still one, as it is by then. */
route("bot-make", "POST", "/v1/bots", (c) => {
  const a = account(c), b = object(c.body, "body"), about = aboutIn(b)
  checkModels(c, a, about)
  if (about.commands) mayChoose(c.server, c.pairing, a, about.commands)
  if (about.administers && !mayLet(c.server, a)) throw new Refused(onlyOwners)
  const bot = c.chats.makeBot(a, id(b.id), { ...about, name: text(b.name, "name") })
  for (const m of [about.model, about.taskModel]) if (m) c.pins.used(a, m)
  return { bot }
}, longest)
/** `was`: the texts as they were when the person began. If one was changed since, somewhere else, it is refused. */
route("bot-change", "PATCH", "/v1/bots/:bot", (c) => {
  const a = account(c), b = object(c.body, "body"), about = aboutIn(b)
  if (!Object.keys(about).length) bad("nothing to change")
  checkModels(c, a, about)
  if (about.commands) mayChoose(c.server, c.pairing, a, about.commands)
  if (about.administers && !mayLet(c.server, a)) throw new Refused(onlyOwners)
  const { commands } = c.chats.bot(a, c.params.bot!), bot = c.chats.changeBot(a, c.params.bot!, about, maybe(object(b.was ?? {}, "was"), "personality", "instructions"))
  if (bot.commands !== commands) c.approvals.withdrawOf(a, bot.id, ["command", "site", "machine", "repository", "push", "merge", "older", "doubt"]) // a yes would be for what it may no longer do in that way
  if (bot.commands !== commands && bot.commands !== "trusted") c.commands.narrow(a, bot.id, bot.commands)
  c.commands.lookAgainAt(a)
  if (about.administers === false) c.approvals.withdrawOf(a, bot.id, ["access"])
  if (about.browser === false) { c.approvals.withdrawOf(a, bot.id, ["file", "browser", "at-browser"]); c.browser.off(a, bot.id) }
  for (const m of [about.model, about.taskModel]) if (m) c.pins.used(a, m)
  return { bot }
}, longest)
/** `bots`: the person's own, as they want to see them everywhere. The whole order, so that asking twice changes nothing. */
route("bots-order", "PUT", "/v1/bots/order", (c) => ({ bots: c.chats.orderBots(account(c), list(object(c.body, "body").bots, "bots", (x) => id(x, "bot"))) }))
/** With all that is its own. `name`: what the person typed, which has to be the bot's. */
route("bot-remove", "DELETE", "/v1/bots/:bot", async (c) => {
  const a = account(c), name = text(object(c.body, "body").name, "name")
  c.chats.mayRemoveBot(a, c.params.bot!, name)
  await c.memory.empty(a, c.params.bot!)
  const browsed = c.chats.browsed(a, c.params.bot!)
  for (const chat of c.chats.removeBot(a, c.params.bot!, name)) c.answers.drop(a, chat)
  c.tasks.next(a) // another bot's can have waited for one of its own
  if (browsed) c.browser.gone(a, true) // its profile has sign-ins
})
/** What each message to a bot carries beside its own texts, so that an app can say what those add and how much room they leave. `chat`: for that one, which can have another model. `account` and `model`: for a bot that isn't made yet. */
route("room", "GET", "/v1/room", (c) => {
  const a = account(c), chat = c.query.get("chat"), to = c.query.get("account"), model = c.query.get("model")
  if (chat !== null) return { bots: c.answers.carried(a, { chat }) }
  if (to === null || model === null) return { bots: c.answers.carried(a) }
  return { bots: c.answers.carried(a, { to: { account: to, model } }) } // nothing, if they have no such model
})
route("bot-versions", "GET", "/v1/bots/:bot/versions", (c) => c.chats.versions(account(c), c.params.bot!))

route("profile", "GET", "/v1/profile", (c) => ({ text: c.profile.get(account(c)) }))
route("profile-change", "PUT", "/v1/profile", (c) => { const { text: now, was } = maybe(object(c.body, "body"), "text", "was"); return { text: c.profile.put(account(c), text(now, "text"), was) } }, longest)
route("profile-versions", "GET", "/v1/profile/versions", (c) => ({ versions: c.profile.versions(account(c)) }))
/** `line`: as the person changed it. `anew`: also if what it was to replace isn't there any more. */
route("suggestion", "POST", "/v1/suggestions/:id", (c) => {
  const b = object(c.body, "body")
  return c.profile.answer(account(c), c.params.id!, { add: yes(b.add, "add"), ...maybe(b, "line"), ...(b.anew === undefined ? {} : { anew: yes(b.anew, "anew") }) })
})

/** The person's answer to what a bot asked before it did it. It counts once. */
route("approval", "POST", "/v1/approvals/:approval", (c) => ({ approval: c.approvals.answer(account(c), c.params.approval!, oneOf(object(c.body, "body").answer, "answer", [...yeses, "declined"])) }))
/** What a bot may do without asking, until it is taken back. `browser`: whether this person's bots can have one here. `commands`: what they can be allowed with commands here. `administer`: whether one can be allowed to administer Fenir. */
route("bot-allowed", "GET", "/v1/bots/:bot/allowed", (c) => { const a = account(c); const { levels, why } = mayRun(c.server, c.commands, c.pairing, a); return { allowed: c.approvals.always(a, c.params.bot!), browser: c.browser.there(a), commands: levels, administer: mayLet(c.server, a), ...(why === undefined ? {} : { boxed: why }) } })
route("bot-allowed-remove", "DELETE", "/v1/bots/:bot/allowed", (c) => {
  const b = object(c.body, "body")
  c.approvals.takeBack(account(c), c.params.bot!, text(b.of, "of"), text(b.value, "value"), b.giver === undefined ? null : id(b.giver, "giver"))
})
