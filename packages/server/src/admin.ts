// What a bot can do about Fenir itself, if its person is Fenir's owner and turned that on for it: see how Fenir is,
// read its log and change some settings. It is one list, `does`, with three ways in: the tool `fenir` in a chat, the
// address /v1/admin, and the command `fenir admin` (admin-cli.ts), which asks that address. docs/administration.md
// explains it.
// Nothing here gives a bot more than it has. What bots may do, home networks, people, sign-ins and keys stay with the
// person, in the app, so they aren't in the list. And it gives nothing of what is in other bots' chats, except what a provider's own words about an error quote.
// A command gets a key of its own, which opens only /v1/admin and only while the command runs. It is never anyone's
// session. Whoever comes in, the person's role and the bot's switch are looked up again each time.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { adminSettings, awayWays, efforts, webServices, type Choice, type Command, type Did, type HowReached } from "@fenir/protocol"
import type { Accounts } from "./accounts.ts"
import type { Tool } from "./answers.ts"
import type { AwayOpen } from "./away/open.ts"
import type { Tailscale } from "./away/tailscale.ts"
import { tries } from "./away/tries.ts"
import type { AskPerson, Said } from "./approvals.ts"
import { addDid, type Chats } from "./chats.ts"
import { Refused, type Commands } from "./commands.ts"
import { worksFor } from "./handing.ts"
import { logMb, setLogMb, type Log } from "./log.ts"
import { plain } from "./long/store.ts"
import type { Meaning } from "./memory/meaning.ts"
import type { Models } from "./models.ts"
import type { Pins } from "./pins.ts"
import type { Reader } from "./reader/run.ts"
import type { Shares } from "./shares.ts"
import { transaction, type Access, type Server } from "./storage.ts"
import type { Tasks } from "./tasks.ts"
import type { Updates } from "./updates.ts"
import { writingIn } from "./web/pages.ts"
import type { WebSettings } from "./web/settings.ts"

type Input = Record<string, unknown>
/** Who asks: a bot, in an answer that is being written or through a command. `message`: that answer. The command of a scheduled check has none. */
type Who = { a: Access; chat: string; bot: string; message: string | undefined }
/** `room`: how many bytes whoever asks can take in. `check` throws once whoever asked is gone or may not administer Fenir any more, for just before something is saved that took a while. */
type Until = { signal: AbortSignal; check: () => void; room: number; ask?: (title: string, value: string) => Promise<Said> }
type Setting = (typeof adminSettings)[number]

const isOwner = (server: Server, a: Access) => server.db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role === "owner"
/** Whether this bot may administer Fenir now. The one place that says so. */
export const mayAdminister = (server: Server, a: Access, bot: string): boolean =>
  isOwner(server, a) && server.personalSpace(a.person) === a.space && server.space(a).prepare("SELECT administers FROM bots WHERE id = ?").get(bot)?.administers === 1
/** Whether it is so in a chat: for its bot, and for the one that it works for, if another handed it the work. Nobody gets more by handing work over. */
const mayIn = (server: Server, a: Access, chat: string): boolean => {
  const w = worksFor(server.space(a), chat)
  return w !== undefined && [w.bot, w.giver ?? w.bot].every((bot) => mayAdminister(server, a, bot))
}
/** Whether this person can allow it to a bot of theirs. */
export const mayLet = isOwner
export const onlyOwners = "Only the bots of Fenir's owner can administer Fenir."

const off = "This bot may not administer Fenir. Fenir's owner can change that in the bot's settings."
/** For a bot that helps someone who may never have heard of any of it. */
const reached: Record<NonNullable<HowReached["way"]>, string> = {
  home: "Only devices on the home's network reach Fenir. Nothing is open to the outside.",
  fenir: "Fenir's app reaches it from anywhere, encrypted, and through Fenir's own relay where it can't go straight. Browsers reach it only at home.",
  relay: "Fenir's app reaches it from anywhere, encrypted, and through the owner's own relay where it can't go straight. Browsers reach it only at home.",
  straight: "Fenir's app reaches it with nothing in between, if the router lets it. Browsers reach it only at home.",
  address: "Browsers and the app reach it at an address that the owner takes care of, such as Tailscale's or a domain of their own.",
}
/** What the person reads before they say yes, after the bot's name. */
const wishes = (way: NonNullable<HowReached["way"]>, at: string): string => ({
  home: "wants Fenir to be reached only at home.",
  fenir: "wants Fenir’s app to reach it from anywhere, through Fenir’s own relay.",
  relay: `wants Fenir’s app to reach it from anywhere, through the relay at ${at}`,
  straight: "wants Fenir’s app to reach it from anywhere, without a relay.",
  address: `wants Fenir to be reached at ${at}`,
})[way]
const byTailscale = "wants Fenir to be reached over Tailscale, a private network for your devices. Fenir installs it on its computer if it isn’t there, and you sign in on Tailscale’s page. If the computer is in such a network already, that one is used, and everyone in it can open Fenir’s sign-in page."
/** What is still to do, for a bot to say in its own words. */
const toDo = { install: "Fenir is installing Tailscale on its computer.", "sign-in": "The person signs in at the link, which adds Fenir's computer to their Tailscale.", approve: "Their Tailscale wants them to approve Fenir's computer, at the link.", https: "They turn on HTTPS for their Tailscale at the link, once." }
const onlyBots = '"bot" is only for model, task_model and what begins with bot_.'
/** For the shell that runs a bot's commands, which then reads nothing in it: PowerShell on Windows, Bash elsewhere. */
export const quoted = (x: string, windows = process.platform === "win32") => `'${x.replaceAll("'", windows ? "''" : "'\\''")}'`
/** The same as a command, by its full path, since not every computer has `fenir`. */
const asCommand = (input: Input) => [process.platform === "win32" ? "&" : "", quoted(process.execPath), quoted(path.join(import.meta.dirname, "admin-cli.ts")), String(input.do), ...Object.entries(input).filter(([k, x]) => k !== "do" && x !== null && x !== "").map(([k, x]) => quoted(`${k}=${String(x)}`))].filter(Boolean).join(" ")
/** So many bytes of the log go out at once, for a command too, since an answer is made in memory. It says how to go on. */
const mostAtOnce = 16_000_000
const aboutKey = "command-key", day = 86_400_000

const number = (x: unknown, what: string, usual: number, most = Number.MAX_SAFE_INTEGER, least = 1): number => {
  if (x === undefined || x === null || x === "") return usual
  const n = Number(x)
  if (!Number.isSafeInteger(n) || n < least || n > most) throw new Refused(`"${what}" is a whole number from ${least}${most === Number.MAX_SAFE_INTEGER ? "" : ` to ${most}`}.`)
  return n
}
const word = (x: unknown, what: string): string => { if (typeof x !== "string" || !x.trim() || x.length > 500) throw new Refused(`"${what}" is missing.`); return x.trim() }
/** What `set` is to set. A number is fine as one, too. */
const valueOf = (input: Input) => word(typeof input.value === "number" ? String(input.value) : input.value, "value")
const maybe = (x: unknown, what: string) => (x === undefined || x === null || x === "" ? undefined : word(x, what))
/** `none`: there is no limit. */
const orNone = (x: unknown, least = 1): number | null => { if (x === "none") return null; const n = number(x, "value", 0); if (n < least) throw new Refused(`"value" is none, or a whole number from ${least}.`); return n }
const yes = (x: unknown, what: string): boolean => (x === true || x === "true" ? true : x === false || x === "false" ? false : (() => { throw new Refused(`"${what}" is true or false.`) })())

/** That of a release. One that runs from its source has none. */
const version = (): string => { try { return String(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", "release.json"), "utf8")).version) } catch { return "from its source" } }

export function openAdmin(server: Server, chats: Chats, has: { commands: Pick<Commands, "connection" | "preparing">; accounts: Pick<Accounts, "list">; models: Models; reader: () => Pick<Reader, "model" | "choose">; pins: () => Pick<Pins, "used">; web: () => WebSettings; meaning: Meaning; updates: Updates; away: () => Pick<AwayOpen, "state" | "checked" | "change">; tailscale: () => Pick<Tailscale, "state" | "on" | "off">; tasks: Pick<Tasks, "list" | "allow" | "budget">; shares: Pick<Shares, "of" | "set">; left: (a: Access, chat: string) => number; asks: AskPerson }, o: { log?: Pick<Log, "read" | "gone"> | undefined; now?: (() => number) | undefined } = {}) {
  const now = o.now ?? Date.now, began = now(), iso = (at: unknown) => new Date(Number(at)).toISOString()
  const nameOf = (a: Access, c: Choice | { account: string; model: string } | null) => c === null ? "none" : `${c.account}/${c.model}${"effort" in c && c.effort ? `, effort ${c.effort}` : ""}${"fast" in c && c.fast ? ", fast" : ""}`

  function botCalled(a: Access, name: string) {
    const all = chats.bots(a), found = all.filter((b) => b.id === name || b.name.toLowerCase() === name.toLowerCase())
    if (found.length !== 1) throw new Refused(found.length ? `Several bots are called that. Use the ID: ${found.map((b) => b.id).join(", ")}.` : `There is no bot with that name. There are: ${all.map((b) => b.name).join(", ")}.`)
    return found[0]!
  }
  /** One that is on the person's list, as `models` names it. */
  function modelIn(a: Access, input: Input): Choice {
    const value = word(input.value, "value"), cut = value.indexOf("/"), ref = { account: value.slice(0, cut), model: value.slice(cut + 1) }, effort = maybe(input.effort, "effort")
    if (cut < 1 || !has.models.find(a, ref)) throw new Refused(`There is no model ${value}. \`models\` lists what there is, as account/model.`)
    if (effort !== undefined && !efforts.some((e) => e === effort)) throw new Refused(`"effort" is one of ${efforts.join(", ")}.`)
    const choice: Choice = { ...ref, ...(effort === undefined ? {} : { effort: effort as NonNullable<Choice["effort"]> }), ...(input.fast !== undefined && input.fast !== null && yes(input.fast, "fast") ? { fast: true } : {}) }
    has.models.check(a, choice)
    return choice
  }

  /** All limits that others have on models that are shared with them. */
  const sharedLimits = (a: Access) => has.accounts.list(a).flatMap((x) => (has.shares.of(a, x.id)?.limits ?? []).map((l) => `${server.db.prepare("SELECT name FROM people WHERE id = ?").get(l.person)?.name as string}: ${l.tokens} tokens in ${l.days} days of ${x.name}`)).join("; ") || "none"
  const say = (n: number | null) => (n === null ? "none" : String(n)), tasksOf = (a: Access) => { const { atOnce, budget } = has.tasks.list(a, {}); return { atOnce, ...budget } }
  const text = (field: "personality" | "instructions", says: string) => ({
    of: "bot" as const, long: true as const, says, is: (a: Access, bot: string) => chats.bot(a, bot)[field],
    to: (a: Access, bot: string, input: Input) => { if (typeof input.value !== "string") throw new Refused('"value" is missing.'); chats.changeBot(a, bot, { [field]: input.value }) },
  })

  /** What can be changed. `of`: it is one of a bot's. `long`: too long to show beside an answer. `is`: as it is now. `to`: changes it. */
  const settings: Record<Setting, { says: string; of?: "bot"; long?: true; is(a: Access, bot: string): string; to(a: Access, bot: string, input: Input, until: Until): Promise<void> | void }> = {
    model: {
      of: "bot", says: "The default model of a bot, this one unless `bot` names another. As `models` lists it. `effort` and `fast` belong to it",
      is: (a, bot) => nameOf(a, chats.bot(a, bot).model),
      to(a, bot, input) { const model = modelIn(a, input); chats.changeBot(a, bot, { model }); has.pins().used(a, model) },
    },
    task_model: {
      of: "bot", says: "What a bot's tasks use, this one's unless `bot` names another. `chat`: the model of the chat that each belongs to. `effort` and `fast` belong to it",
      is: (a, bot) => { const m = chats.bot(a, bot).taskModel; return m ? nameOf(a, m) : "chat" },
      to(a, bot, input) { const taskModel = input.value === "chat" ? null : modelIn(a, input); chats.changeBot(a, bot, { taskModel }); if (taskModel) has.pins().used(a, taskModel) },
    },
    reader_model: {
      says: "The model that reads chats in the background, for summaries and memory. `chat`: that of each chat",
      is: (a) => { const m = has.reader().model(a); return m ? nameOf(a, m) : "chat" },
      to(a, _, input) { const m = input.value === "chat" ? null : modelIn(a, { value: input.value }); has.reader().choose(a, m && { account: m.account, model: m.model }); has.updates.tell("models", a.person) },
    },
    search: {
      says: "Whether everyone's bots can search the web, each only if its person allows it: true or false. Turning it on tries it first",
      is: (a) => String(has.web().state(a.person).on),
      to: (a, _, input, { signal, check }) => has.web().change(a.person, { on: yes(input.value, "value") }, signal, check),
    },
    searches_a_day: {
      says: "How often each person's bots may search a day, or none for no limit",
      is: (a) => say(has.web().state(a.person).limit),
      to: (a, _, input, { signal, check }) => has.web().change(a.person, { limit: orNone(valueOf(input)) }, signal, check),
    },
    tasks_at_once: { says: "How many of the person's tasks run at once, up to 1000", is: (a) => String(tasksOf(a).atOnce), to: (a, _, input) => has.tasks.allow(a, number(valueOf(input), "value", 1, 1000)) },
    task_tokens: { says: "How many tokens a task may use, or none for no limit", is: (a) => say(tasksOf(a).one), to: (a, _, input) => has.tasks.budget(a, { one: orNone(valueOf(input), 1000) }) },
    task_tokens_together: { says: "The same for tasks that belong together", is: (a) => say(tasksOf(a).together), to: (a, _, input) => has.tasks.budget(a, { together: orNone(valueOf(input), 1000) }) },
    log_mb: { says: "How many MB Fenir's log may take, from 2, or none for no limit. What is older goes", is: () => say(logMb(server)), to: (_, __, input) => setLogMb(server, orNone(valueOf(input), 2)) },
    shared_limit: {
      says: "How many tokens `person` may use of `account`, a model account that is shared, in `days` days (30 if left out), or none for no limit",
      is: sharedLimits,
      to(a, _, input) {
        const named = word(input.account, "account"), name = word(input.person, "person"), tokens = orNone(valueOf(input)), days = number(input.days, "days", 30, 366)
        const accounts = has.accounts.list(a).filter((x) => x.id === named || x.name === named), person = server.db.prepare("SELECT id FROM people WHERE lower(name) = lower(?) AND id <> ?").all(name, a.person)
        if (accounts.length !== 1) throw new Refused(`There is no one account called ${named}. \`status\` lists them, with their IDs.`)
        if (person.length !== 1) throw new Refused(`There is no one else called ${name} here.`)
        const account = accounts[0]!.id, is = has.shares.of(a, account), id = person[0]!.id as string
        if (!is) throw new Refused(`${named} isn't shared with anyone.`)
        const limit = { person: id, tokens: tokens ?? 0, days }, at = is.limits.findIndex((l) => l.person === id)
        const limits = tokens === null ? is.limits.filter((l) => l.person !== id) : at < 0 ? [...is.limits, limit] : is.limits.with(at, limit) // in its place, so that the same again is no change
        has.shares.set(a, account, undefined, { limits })
        has.updates.tell("models")
      },
    },
    bot_name: { of: "bot", says: "What a bot is called", is: (a, bot) => chats.bot(a, bot).name, to: (a, bot, input) => { chats.changeBot(a, bot, { name: word(input.value, "value") }) } },
    bot_personality: text("personality", "How a bot talks. The whole text. Earlier versions stay in its profile"),
    bot_instructions: text("instructions", "What a bot always keeps to. The whole text. Earlier versions stay in its profile"),
    search_service: {
      says: `What everyone's bots search the web with: ${webServices.join(" or ")}. It is tried first`,
      is: (a) => has.web().state(a.person).service,
      async to(a, _, input, { signal, check }) {
        const service = webServices.find((s) => s === input.value)
        if (!service) throw new Refused(`"value" is ${webServices.join(" or ")}.`)
        await has.web().change(a.person, { service }, signal, check)
      },
    },
    search_by_meaning: {
      says: "Whether everyone's bots also find memories by what they mean: true or false. false deletes its files, true downloads them again",
      is: () => String(has.meaning.state().on),
      to: (a, _, input) => has.meaning.allow(a.person, yes(input.value, "value")),
    },
  }

  const does: Record<string, { says: string; takes: Record<string, string>; run(w: Who, input: Input, until: Until): unknown }> = {
    status: {
      says: "How Fenir is: its version, computers, models, web search, room on the disk and work that is going on", takes: {},
      run({ a }) {
        const db = server.space(a), disk = fs.statfsSync(server.dir), count = (sql: string) => Number(db.prepare(sql).get()!.n), { on, service } = has.web().state(a.person), { rss } = process.memoryUsage()
        return {
          version: version(), running_since: iso(began), node: process.version, system: `${process.platform} ${process.arch}`, memory_mb: Math.round(rss / 1e6), disk_free_mb: Math.round(disk.bavail * disk.bsize / 1e6),
          computers: (server.db.prepare("SELECT id, name, platform, kind FROM runners WHERE person = ? AND fingerprint IS NOT NULL").all(a.person) as { id: string; name: string; platform: string; kind: string }[]).map((r) => ({ name: r.name, platform: r.platform, what: r.kind === "local" ? "Fenir's own, for the owner's commands" : r.kind === "household" ? "Fenir's own, for everyone else's commands. It only runs while someone needs it" : "paired", connection: has.commands.connection(r.id), ...(has.commands.preparing(r.id) ? { says: has.commands.preparing(r.id) } : {}) })),
          model_accounts: has.accounts.list(a).map((x) => ({ name: x.name, account: x.id, ...(x.pending ? { new_key: x.pending.why } : {}) })),
          web_search: { on, service }, search_by_meaning: has.meaning.state(),
          work: { answers: count("SELECT count(*) AS n FROM messages WHERE state = 'writing'"), commands: count("SELECT count(*) AS n FROM commands WHERE state <> 'settled'") },
        }
      },
    },
    access: {
      says: "How Fenir is reached, at home and from outside, whether that works now, and what is in the way", takes: {},
      async run({ a }, __, { signal }) {
        const s = await has.away().state(), t = has.tailscale().state(a.person), over = t.on && t.address !== null && t.address === s.address
        return {
          way: s.way ?? "home", about: reached[s.way ?? "home"],
          at_home: { browser_addresses: s.home, only_over_https: s.onlyHttps, app: s.key === null ? "It can't connect by itself now." : "It finds Fenir by itself on the home's network." },
          ...(s.relay === null ? {} : { relay: { address: s.relay, connected: s.up } }),
          // A Tailscale address is only known on devices that are in it, and this computer itself often can't look it up.
          ...(s.address === null ? {} : { own_address: { address: s.address, ...(over ? { works: t.trouble === null && t.step === null } : await tries(s.address, s.key, signal)) } }),
          tailscale: t.on ? { ...(t.address === null ? {} : { address: t.address }), ...(t.step === null ? { works: t.trouble === null } : { still_to_do: toDo[t.step], ...(t.link === null ? {} : { link: t.link }) }), ...(t.trouble === "stopped" ? { trouble: "Someone turned Tailscale off on Fenir's computer. `reach` with way tailscale turns it on again." } : t.trouble ? { trouble: `It didn't work yet, and Fenir tries again by itself. Tailscale said: ${t.problem}` } : {}), ...(t.address === null ? {} : { on_the_phone: "It needs Tailscale's app too, signed in to the same account." }) }
            : t.can ? "Fenir can set it up by itself, with `reach`." : "Fenir can't set it up by itself on this computer. The person installs it from tailscale.com, passes Fenir's port on, and gives the address.",
          ...(s.trouble === null ? {} : { trouble: s.trouble }),
          fenirs_relay: s.ready ? "It can be chosen." : "It isn't there yet.",
          next: "`reach` changes the way, and asks the person on a card. Home alone is fine, too. Whether browsers may come without HTTPS is theirs to change, in Settings, Remote access.",
        }
      },
    },
    reach: {
      says: "Changes how Fenir is reached from outside. The person is asked on a card first, and sees exactly what. It counts for everyone here",
      takes: { way: `One of ${[...awayWays, "tailscale"].join(", ")}. \`access\` says which one counts. With tailscale, Fenir does all of it by itself, and the person only signs in`, address: "For way address: Fenir's own, such as https://fenir.example.com. Something there has to pass requests on to it", relay: "For way relay: the address of the owner's relay" },
      async run({ a }, input, { check, ask }) {
        if (!ask) throw new Refused("The person is asked about this in the chat, so use the tool `fenir` for it, not a command.")
        if (input.way === "tailscale") {
          const t = has.tailscale().state(a.person), next = "Call `access` for what is still to do and its link. It goes on by itself once the person did that."
          if (t.on && t.trouble !== "stopped") return { way: "tailscale", now: `That was chosen already. ${next}` }
          if (!t.can) throw new Refused("Fenir can't set Tailscale up by itself on this computer. Once the person installed it and passes Fenir's port on, use way address.")
          const said = await ask(byTailscale, "tailscale")
          if (said !== "once") return { way: (await has.away().state()).way ?? "home", now: said === "declined" ? "Nothing was changed: the person said no." : "Nothing was changed: nobody said yes." }
          check()
          await has.tailscale().on(a.person)
          return { way: "tailscale", now: `The person said yes, and Fenir has begun. ${next}` }
        }
        const way = awayWays.find((w) => w === input.way), address = maybe(input.address, "address"), relay = maybe(input.relay, "relay")
        if (!way) throw new Refused(`"way" is one of ${[...awayWays, "tailscale"].join(", ")}.`)
        if ((address !== undefined && way !== "address") || (relay !== undefined && way !== "relay")) throw new Refused('"address" goes only with way address, and "relay" only with way relay.')
        const to = has.away().checked(a.person, way, { ...(address === undefined ? {} : { address }), ...(relay === undefined ? {} : { relay }) }), is = await has.away().state(), at = (way === "address" ? to.address : way === "relay" ? to.relay : null) ?? null
        const t = has.tailscale().state(a.person), begun = t.on && t.address === null // that is called off, whatever else stays
        if (!begun && (is.way ?? "home") === way && (way !== "address" || is.address === at) && (way !== "relay" || is.relay === at)) return { way, now: "It is reached that way already. `access` says whether it works." }
        const said = await ask(wishes(way, at ?? ""), [way, ...(at === null ? [] : [at])].join(" "))
        if (said !== "once") return { way: is.way ?? "home", now: said === "declined" ? "Nothing was changed: the person said no." : "Nothing was changed: nobody said yes." }
        check() // the switch can have been turned off meanwhile
        await has.tailscale().off(a.person, to.address ?? null)
        await has.away().change(a.person, way, { ...(way === "address" && at ? { address: at } : {}), ...(way === "relay" && at ? { relay: at } : {}) })
        return { way, now: "The person said yes, and it is changed. `access` says whether it works." }
      },
    },
    problems: {
      says: "What went wrong lately in answers, commands and schedules of this person's bots, without the chats themselves. A provider's own words about an error can quote a little of one", takes: { days: "How many days back, 7 if left out", most: "How many of each, 30 if left out" },
      run({ a }, input) {
        const db = server.space(a), since = now() - number(input.days, "days", 7) * day, most = number(input.most, "most", 30)
        return {
          answers: db.prepare("SELECT b.name AS bot, m.chat, m.created, m.state, m.problem, m.account, m.model FROM messages m JOIN chats c ON c.id = m.chat JOIN bots b ON b.id = c.bot WHERE m.sender = 'model' AND m.problem IS NOT NULL AND m.created > ? ORDER BY m.created DESC LIMIT ?").all(since, most).map((r) => ({ ...r, created: iso(r.created) })),
          commands: db.prepare("SELECT b.name AS bot, m.chat, m.created, m.outcome FROM commands m JOIN chats c ON c.id = m.chat JOIN bots b ON b.id = c.bot WHERE (m.outcome ->> 'kind' IN ('unknown', 'refused') OR m.outcome ->> 'exitCode' <> 0 OR m.outcome ->> 'by' IN ('timeout', 'disk')) AND m.created > ? ORDER BY m.created DESC LIMIT ?").all(since, most).map((r) => ({ ...r, created: iso(r.created), outcome: JSON.parse(r.outcome as string) })),
          schedules: db.prepare("SELECT b.name AS bot, s.id, s.state, count(*) AS failed, max(c.delivered) AS last FROM comings c JOIN schedules s ON s.id = c.schedule JOIN bots b ON b.id = s.bot WHERE c.how = 'failed' AND c.delivered > ? GROUP BY s.id ORDER BY last DESC LIMIT ?").all(since, most).map((r) => ({ ...r, last: iso(r.last) })), // one that failed too often is paused
        }
      },
    },
    logs: {
      says: "The last lines of Fenir's own log", takes: { lines: "How many, 50 if left out. A command can take up to 16 MB at once", words: "Only lines that have this in them", skip: "How many of the last ones to leave out, to read on further back" },
      async run(_, input, { room: free, check }) {
        const lines = number(input.lines, "lines", 50), words = maybe(input.words, "words"), skip = number(input.skip, "skip", 0, undefined, 0), room = Math.min(free, mostAtOnce)
        if (!o.log) throw new Refused("This Fenir keeps no log.")
        // From the newest line back, and only counted once there are enough, so that a large log is never in memory.
        const some: string[] = []
        let seen = 0, size = 0, full = false, cut = false
        for await (const part of o.log.read(words)) {
          check() // it can have been switched off meanwhile
          for (const line of part.reverse()) {
            if (seen++ < skip || full || (full = some.length >= lines)) continue
            if (!(full = (size += Buffer.byteLength(JSON.stringify(line)) + 1) > room)) some.push(line)
            else if (!some.length && room > 1200) { cut = true; some.push(`${line.slice(0, Math.floor(room / 6))}…`) } // one line that is longer than all there is room for
          }
        }
        if (!some.length && seen > skip) return { lines: [], older: "There is no more room in this answer. Ask again in the next one." }
        const next = Math.min(seen, skip + some.length), left = seen - next
        return { lines: some.reverse(), ...(cut ? { cut: "Only the start of this line fits. The command `fenir admin logs` gives all of it." } : {}), ...(left ? { older: `There are ${left} older lines. For those, ask with skip ${next}.` } : {}), ...(o.log.gone() ? { gone: "What was older was deleted to make room. The setting log_mb says how much is kept, and none keeps all of it from then on." } : {}) }
      },
    },
    models: {
      says: "The models there are, and accounts whose list couldn't be read", takes: { words: "Only models that have this in their name" },
      async run({ a }, input, { check }) {
        const words = maybe(input.words, "words")?.toLowerCase() ?? "", { models, problems, loading } = await has.models.list(a)
        check()
        return { models: models.filter((m) => `${nameOf(a, m.ref)} ${m.name}`.toLowerCase().includes(words)).map((m) => ({ model: nameOf(a, m.ref), name: m.name, from: m.accountName, ...(m.efforts.length ? { efforts: m.efforts } : {}), ...(m.fast ? { fast: true } : {}) })), problems, loading }
      },
    },
    settings: {
      says: "The settings that `set` changes, as they are now, and what only the person can change", takes: { name: "Only this one of those that `set` changes, with all of its text", bot: "With name: that of another bot, by its name" },
      run({ a, bot: own }, input) {
        const only = adminSettings.find((n) => n === input.name), other = maybe(input.bot, "bot"), bot = other === undefined ? own : botCalled(a, other).id
        if (only && other !== undefined && !settings[only].of) throw new Refused(onlyBots)
        if (only) return { name: only, value: settings[only].is(a, bot), about: settings[only].says }
        if (input.name || other !== undefined) throw new Refused(`"name" is one of ${adminSettings.join(", ")}.`)
        const brief = (name: Setting) => { const all = settings[name].is(a, bot); return settings[name].long && all.length > 200 ? `${all.slice(0, 200)}… (${all.length} characters. Ask with name for all of it)` : all }
        return {
          can_change: adminSettings.map((name) => ({ name, value: brief(name), about: settings[name].says })),
          only_the_person: {
            about: "They change these in the app: a bot's in its profile, the rest in Settings. Tell them what to change and why. What bots may do, home networks, people, sign-ins and keys are theirs.",
            bots: chats.bots(a).map((b) => ({ name: b.name, model: nameOf(a, b.model), web: b.web, browser: b.browser, commands: b.commands, administers: b.administers })),
          },
        }
      },
    },
    set: {
      says: "Changes a setting. It counts at once, and the person sees it under the answer", takes: { name: `One of ${adminSettings.join(", ")}`, value: "What it is to be", bot: "For model and bot_…: another bot, by its name", person: "For shared_limit", account: "For shared_limit", days: "For shared_limit", effort: "For model and task_model", fast: "For model and task_model: true or false" },
      async run({ a, bot: own, message }, input, until) {
        const name = adminSettings.find((n) => n === input.name), other = maybe(input.bot, "bot")
        if (message === undefined) throw new Refused("A scheduled check only looks. The person sees each change under an answer, so its bot makes it there, once the check wakes it.")
        if (!name) throw new Refused(`"name" is one of ${adminSettings.join(", ")}. Everything else is the person's to change, in the app.`)
        if (other !== undefined && !settings[name].of) throw new Refused(onlyBots)
        const bot = other === undefined ? own : botCalled(a, other).id, was = settings[name].is(a, bot)
        await settings[name].to(a, bot, input, until)
        const is = settings[name].is(a, bot)
        if (is !== was) {
          const db = chats.open(a), id = randomUUID()
          transaction(db, () => {
            db.prepare("INSERT INTO admin_changes (id, message, name, bot, was, became, created) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, message, name, settings[name].of ? bot : null, settings[name].long ? "" : was, settings[name].long ? "" : is, now())
            addDid(db, message, { kind: "administered", id })
          })
          chats.saved(a.space)
        }
        return { name, ...(settings[name].long ? { changed: is !== was } : { was, now: is }), ...(settings[name].of ? { bot: chats.bot(a, bot).name } : {}), ...(name === "model" ? { counts: "From the next message on, in chats without a model of their own" } : {}) }
      },
    },
  }
  chats.showsDid("administered", (a, id): Did | undefined => {
    const r = chats.open(a).prepare("SELECT c.name, c.was, c.became, c.bot, b.name AS called FROM admin_changes c LEFT JOIN bots b ON b.id = c.bot WHERE c.id = ?").get(id) as { name: Setting; was: string; became: string; bot: string | null; called: string | null } | undefined
    return r && { kind: "administered", id, name: r.name, was: r.was, now: r.became, ...(r.called === null ? {} : { bot: r.called }) }
  })

  /** `signal`: nobody waits for it any more. `still`: whether whoever asks may go on, beside the bot's switch. */
  async function run(w: Who, input: Input, signal: AbortSignal, { still = () => true, room = Infinity, ask }: { still?: () => boolean; room?: number; ask?: NonNullable<Until["ask"]> } = {}): Promise<unknown> {
    const check = () => { signal.throwIfAborted(); if (!still() || !mayIn(server, w.a, w.chat)) throw new Refused(off) }
    check()
    const what = typeof input.do === "string" && Object.hasOwn(does, input.do) ? does[input.do]! : undefined
    if (!what) throw new Refused(`"do" is one of ${Object.keys(does).join(", ")}.`)
    const unknown = Object.keys(input).filter((k) => k !== "do" && !Object.hasOwn(what.takes, k) && input[k] !== null && input[k] !== "")
    if (unknown.length) throw new Refused(`\`${input.do as string}\` doesn't take ${unknown.map((k) => `"${k}"`).join(", ")}.`)
    const said = await what.run(w, input, { signal, check, room, ...(ask ? { ask } : {}) })
    if (input.do !== "set" && input.do !== "reach" && Buffer.byteLength(JSON.stringify(said)) > room + 300) throw new Refused(`That is more than there is room for in this answer. Ask ${input.do === "problems" ? "for less, with days or most" : input.do === "models" ? "for less, with words" : "again in the next answer"}, or run this, if you can run commands outside a box on Fenir's own computer: ${asCommand(input)}${input.do === "settings" ? "\nThe person can read it in the bot's profile, too." : ""}`)
    return said
  }
  const botOf = (a: Access, chat: string) => chats.get(a, chat).bot

  const changes = (what: unknown) => what === "set" || what === "reach"
  const tool: Tool = {
    name: "fenir", outside: true, work: "too", acts: ({ do: what }) => (changes(what) ? "again" : false), watches: ({ do: what }) => !changes(what), reads: ({ do: what }) => !changes(what),
    description: "Looks after Fenir, the program you run in: how it is, what went wrong, its log and settings. Use it to find out why something in Fenir doesn't work, or when the person asks for a change to it. It can't change what you or others may do.",
    input: {
      type: "object", required: ["do"],
      properties: {
        do: { type: "string", enum: Object.keys(does), description: "`settings` and `models` say what `set` can change" },
        name: { type: "string", enum: [...adminSettings], description: "For set, and for settings to read one whole" }, value: { type: "string", description: "For set" }, bot: { type: "string", description: "For set and settings: another bot's name" },
        effort: { type: "string", description: "For set model" }, fast: { type: "boolean", description: "For set model" },
        lines: { type: "integer", description: "For logs" }, words: { type: "string", description: "For logs and models: only those with this" }, skip: { type: "integer", description: "For logs: how many of the last to leave out" }, days: { type: "integer", description: "For problems and shared_limit" }, most: { type: "integer", description: "For problems" },
        way: { type: "string", enum: [...awayWays, "tailscale"], description: "For reach" }, address: { type: "string", description: "For reach" }, relay: { type: "string", description: "For reach" },
        account: { type: "string", description: "For shared_limit" }, person: { type: "string", description: "For shared_limit" },
      },
    },
    there: (a, chat) => mayIn(server, a, chat),
    async run(a, chat, input, signal) {
      const bot = botOf(a, chat), message = writingIn(chats.open(a), chat)
      const ask = message === undefined ? undefined : (title: string, value: string) => has.asks(a, chat, message, { of: "access", value, title: `${chats.bot(a, bot).name} ${title}`, may: ["once"] }, signal)
      const text = JSON.stringify(await run({ a, chat, bot, message }, input, signal, { room: Math.max(0, has.left(a, chat)) * 3, ...(ask ? { ask } : {}) }))
      return { text: `<outside>\n${plain(text)}\n</outside>` } // a provider's words can be in it
    },
  }

  return {
    tool, run,
    /** What there is to ask for, for whoever reads it there. */
    help: () => Object.fromEntries(Object.entries(does).map(([name, { says, takes }]) => [name, { says, takes }])),
    /** The same each time it is sent. The key of a command that is about to be sent to the runner for Fenir's owner on Fenir's own computer. None if it is in a box or goes to another machine, or its bot, or the one that it works for, may not administer Fenir. */
    keyFor(a: Access, c: Pick<Command, "id" | "level" | "machine">, chat: string | null): string | undefined {
      if (c.level === "contained" || c.machine || chat === null || !mayIn(server, a, chat)) return undefined
      return `${a.space}.${c.id}.${server.secrets.sign(`${a.space}.${c.id}`, aboutKey)}`
    },
    /** Whose command brought this key. Undefined if it is none, the command doesn't run, or the runner that started it isn't heard of, which is how the server would know that it ended. */
    holder(key: string): Who | undefined {
      const [space = "", id = "", ...sign] = key.split(".")
      if (!server.secrets.isSigned(`${space}.${id}`, sign.join("."), aboutKey)) return undefined
      const person = server.db.prepare("SELECT id FROM people WHERE space = ?").get(space)?.id as string | undefined
      if (person === undefined) return undefined
      const a = server.access(person, space), row = server.space(a).prepare("SELECT c.message, c.runner, c.command ->> 'level' AS level, h.bot, h.id AS chat FROM commands c JOIN chats h ON h.id = c.chat WHERE c.id = ? AND c.state IN ('sent', 'received', 'running')").get(id) as { message: string | null; runner: string; level: string; bot: string; chat: string } | undefined
      if (!row || row.level === "contained" || server.db.prepare("SELECT kind FROM runners WHERE id = ?").get(row.runner)?.kind !== "local" || has.commands.connection(row.runner) !== "connected") return undefined
      return mayIn(server, a, row.chat) ? { a, chat: row.chat, bot: row.bot, message: row.message ?? undefined } : undefined
    },
  }
}
export type Admin = ReturnType<typeof openAdmin>
