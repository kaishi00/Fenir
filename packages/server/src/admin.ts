// What a bot can do about Fenir itself, if its person is Fenir's owner and turned that on for it: see how Fenir is,
// read its log and change some settings. It is one list, `does`, with three ways in: the tool `fenir` in a chat, the
// address /v1/admin, and the command `fenir admin` (admin-cli.ts), which asks that address. docs/administration.md
// explains it.
// Nothing here gives a bot more than it has. What bots may do, home networks, people, sign-ins and keys stay with the
// person, in the app, so they aren't in the list. And it says nothing of what is in other bots' chats.
// A command gets a key of its own, which opens only /v1/admin and only while the command runs. It is never anyone's
// session. Whoever comes in, the person's role and the bot's switch are looked up again each time.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { adminSettings, efforts, webServices, type Choice, type Command, type Did } from "@fenir/protocol"
import type { Accounts } from "./accounts.ts"
import type { Tool } from "./answers.ts"
import { addDid, type Chats } from "./chats.ts"
import { Refused, type Commands } from "./commands.ts"
import type { Log } from "./log.ts"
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
/** Who asks: a bot, in an answer that is being written or through a command that came from one. */
type Who = { a: Access; bot: string; message: string }
type Setting = (typeof adminSettings)[number]

const isOwner = (server: Server, a: Access) => server.db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role === "owner"
/** Whether this bot may administer Fenir now. The one place that says so. */
export const mayAdminister = (server: Server, a: Access, bot: string): boolean =>
  isOwner(server, a) && server.personalSpace(a.person) === a.space && server.space(a).prepare("SELECT administers FROM bots WHERE id = ?").get(bot)?.administers === 1
/** Whether this person can allow it to a bot of theirs. */
export const mayLet = isOwner
export const onlyOwners = "Only the bots of Fenir's owner can administer Fenir."

const off = "This bot may not administer Fenir. Fenir's owner can change that in the bot's settings."
const aboutKey = "command-key", day = 86_400_000

const number = (x: unknown, what: string, usual: number, most = Number.MAX_SAFE_INTEGER): number => {
  if (x === undefined || x === null || x === "") return usual
  const n = Number(x)
  if (!Number.isSafeInteger(n) || n < 1 || n > most) throw new Refused(`"${what}" is a whole number from 1${most === Number.MAX_SAFE_INTEGER ? "" : ` to ${most}`}.`)
  return n
}
const word = (x: unknown, what: string): string => { if (typeof x !== "string" || !x.trim() || x.length > 500) throw new Refused(`"${what}" is missing.`); return x.trim() }
const maybe = (x: unknown, what: string) => (x === undefined || x === null || x === "" ? undefined : word(x, what))
/** `none`: there is no limit. */
const orNone = (x: unknown, least = 1): number | null => { if (x === "none") return null; const n = number(x, "value", 0); if (n < least) throw new Refused(`"value" is none, or a whole number from ${least}.`); return n }
const yes = (x: unknown, what: string): boolean => (x === true || x === "true" ? true : x === false || x === "false" ? false : (() => { throw new Refused(`"${what}" is true or false.`) })())

/** That of a release. One that runs from its source has none. */
const version = (): string => { try { return String(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", "release.json"), "utf8")).version) } catch { return "from its source" } }

export function openAdmin(server: Server, chats: Chats, has: { commands: Pick<Commands, "connection" | "preparing">; accounts: Pick<Accounts, "list">; models: Models; reader: () => Pick<Reader, "model" | "choose">; pins: () => Pick<Pins, "used">; web: () => WebSettings; meaning: Meaning; updates: Updates; tasks: Pick<Tasks, "list" | "allow" | "budget">; shares: Pick<Shares, "of" | "set"> }, o: { log?: Pick<Log, "read"> | undefined; now?: (() => number) | undefined } = {}) {
  const now = o.now ?? Date.now, began = now(), iso = (at: unknown) => new Date(Number(at)).toISOString()
  const nameOf = (a: Access, c: Choice | { account: string; model: string } | null) => c === null ? "none" : `${c.account}/${c.model}${"effort" in c && c.effort ? `, effort ${c.effort}` : ""}${"fast" in c && c.fast ? ", fast" : ""}`
  const signal = () => AbortSignal.timeout(60_000)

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
  const settings: Record<Setting, { says: string; of?: "bot"; long?: true; is(a: Access, bot: string): string; to(a: Access, bot: string, input: Input): Promise<void> | void }> = {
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
      to: (a, _, input) => has.web().change(a.person, { on: yes(input.value, "value") }, signal()),
    },
    searches_a_day: {
      says: "How often each person's bots may search a day, or none for no limit",
      is: (a) => say(has.web().state(a.person).limit),
      to: (a, _, input) => has.web().change(a.person, { limit: orNone(word(input.value, "value")) }, signal()),
    },
    tasks_at_once: { says: "How many of the person's tasks run at once, up to 1000", is: (a) => String(tasksOf(a).atOnce), to: (a, _, input) => has.tasks.allow(a, number(word(input.value, "value"), "value", 1, 1000)) },
    task_tokens: { says: "How many tokens a task may use, or none for no limit", is: (a) => say(tasksOf(a).one), to: (a, _, input) => has.tasks.budget(a, { one: orNone(word(input.value, "value"), 1000) }) },
    task_tokens_together: { says: "The same for tasks that belong together", is: (a) => say(tasksOf(a).together), to: (a, _, input) => has.tasks.budget(a, { together: orNone(word(input.value, "value"), 1000) }) },
    shared_limit: {
      says: "How many tokens `person` may use of `account`, a model account that is shared, in `days` days (30 if left out), or none for no limit",
      is: sharedLimits,
      to(a, _, input) {
        const named = word(input.account, "account"), name = word(input.person, "person"), tokens = orNone(word(input.value, "value")), days = number(input.days, "days", 30, 366)
        const accounts = has.accounts.list(a).filter((x) => x.id === named || x.name === named), person = server.db.prepare("SELECT id FROM people WHERE lower(name) = lower(?) AND id <> ?").all(name, a.person)
        if (accounts.length !== 1) throw new Refused(`There is no one account called ${named}. \`status\` lists them, with their IDs.`)
        if (person.length !== 1) throw new Refused(`There is no one else called ${name} here.`)
        const account = accounts[0]!.id, is = has.shares.of(a, account), id = person[0]!.id as string
        if (!is) throw new Refused(`${named} isn't shared with anyone.`)
        has.shares.set(a, account, undefined, { limits: [...is.limits.filter((l) => l.person !== id), ...(tokens === null ? [] : [{ person: id, tokens, days }])] })
        has.updates.tell("models")
      },
    },
    bot_name: { of: "bot", says: "What a bot is called", is: (a, bot) => chats.bot(a, bot).name, to: (a, bot, input) => { chats.changeBot(a, bot, { name: word(input.value, "value") }) } },
    bot_personality: text("personality", "How a bot talks. The whole text. Earlier versions stay in its profile"),
    bot_instructions: text("instructions", "What a bot always keeps to. The whole text. Earlier versions stay in its profile"),
    search_service: {
      says: `What everyone's bots search the web with: ${webServices.join(" or ")}. It is tried first`,
      is: (a) => has.web().state(a.person).service,
      async to(a, _, input) {
        const service = webServices.find((s) => s === input.value)
        if (!service) throw new Refused(`"value" is ${webServices.join(" or ")}.`)
        await has.web().change(a.person, { service }, signal())
      },
    },
    search_by_meaning: {
      says: "Whether everyone's bots also find memories by what they mean: true or false. false deletes its files, true downloads them again",
      is: () => String(has.meaning.state().on),
      to: (a, _, input) => has.meaning.allow(a.person, yes(input.value, "value")),
    },
  }

  const does: Record<string, { says: string; takes: Record<string, string>; run(w: Who, input: Input): unknown }> = {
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
    problems: {
      says: "What went wrong lately in answers, commands and schedules of this person's bots, without what was said", takes: { days: "How many days back, 7 if left out", most: "How many of each, 30 if left out" },
      run({ a }, input) {
        const db = server.space(a), since = now() - number(input.days, "days", 7) * day, most = number(input.most, "most", 30)
        return {
          answers: db.prepare("SELECT b.name AS bot, m.chat, m.created, m.state, m.problem, m.account, m.model FROM messages m JOIN chats c ON c.id = m.chat JOIN bots b ON b.id = c.bot WHERE m.sender = 'model' AND m.problem IS NOT NULL AND m.created > ? ORDER BY m.created DESC LIMIT ?").all(since, most).map((r) => ({ ...r, created: iso(r.created) })),
          commands: db.prepare("SELECT b.name AS bot, m.chat, m.created, m.outcome FROM commands m JOIN chats c ON c.id = m.chat JOIN bots b ON b.id = c.bot WHERE m.outcome ->> 'kind' IN ('unknown', 'refused') AND m.created > ? ORDER BY m.created DESC LIMIT ?").all(since, most).map((r) => ({ ...r, created: iso(r.created), outcome: JSON.parse(r.outcome as string) })),
          schedules: db.prepare("SELECT b.name AS bot, s.id, s.state, s.fails AS failed_in_a_row FROM schedules s JOIN bots b ON b.id = s.bot WHERE s.fails > 0 LIMIT ?").all(most),
        }
      },
    },
    logs: {
      says: "The last lines of Fenir's own log", takes: { lines: "How many, 50 if left out. A command can take the whole log", words: "Only lines that have this in them" },
      run(_, input) {
        const lines = number(input.lines, "lines", 50), words = maybe(input.words, "words")
        if (!o.log) throw new Refused("This Fenir keeps no log.")
        return { lines: o.log.read({ lines, words }) }
      },
    },
    models: {
      says: "The models there are, and accounts whose list couldn't be read", takes: {},
      async run({ a }) {
        const { models, problems, loading } = await has.models.list(a)
        return { models: models.map((m) => ({ model: nameOf(a, m.ref), name: m.name, from: m.accountName, ...(m.efforts.length ? { efforts: m.efforts } : {}), ...(m.fast ? { fast: true } : {}) })), problems, loading }
      },
    },
    settings: {
      says: "The settings that `set` changes, as they are now, and what only the person can change", takes: {},
      run({ a, bot }) {
        return {
          can_change: adminSettings.map((name) => ({ name, value: settings[name].is(a, bot), about: settings[name].says })),
          only_the_person: {
            about: "They change these in the app: a bot's in its profile, the rest in Settings. Tell them what to change and why. What bots may do, home networks, people, sign-ins and keys are theirs.",
            bots: chats.bots(a).map((b) => ({ name: b.name, model: nameOf(a, b.model), web: b.web, browser: b.browser, commands: b.commands, administers: b.administers })),
          },
        }
      },
    },
    set: {
      says: "Changes a setting. It counts at once, and the person sees it under the answer", takes: { name: `One of ${adminSettings.join(", ")}`, value: "What it is to be", bot: "For model and bot_…: another bot, by its name", person: "For shared_limit", account: "For shared_limit", days: "For shared_limit", effort: "For model and task_model", fast: "For model and task_model: true or false" },
      async run({ a, bot: own, message }, input) {
        const name = adminSettings.find((n) => n === input.name), other = maybe(input.bot, "bot")
        if (!name) throw new Refused(`"name" is one of ${adminSettings.join(", ")}. Everything else is the person's to change, in the app.`)
        if (other !== undefined && !settings[name].of) throw new Refused('"bot" is only for model, task_model and what begins with bot_.')
        const bot = other === undefined ? own : botCalled(a, other).id, was = settings[name].is(a, bot)
        await settings[name].to(a, bot, input)
        const is = settings[name].is(a, bot)
        if (is !== was) {
          const db = chats.open(a), id = randomUUID()
          transaction(db, () => {
            db.prepare("INSERT INTO admin_changes (id, message, name, bot, was, became, created) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, message, name, settings[name].of ? bot : null, settings[name].long ? "" : was, settings[name].long ? "" : is, now())
            addDid(db, message, { kind: "administered", id })
          })
          chats.saved(a.space)
        }
        return { name, was, now: is, ...(settings[name].of ? { bot: chats.bot(a, bot).name } : {}), ...(name === "model" ? { counts: "From the next message on, in chats without a model of their own" } : {}) }
      },
    },
  }
  chats.showsDid("administered", (a, id): Did | undefined => {
    const r = chats.open(a).prepare("SELECT c.name, c.was, c.became, c.bot, b.name AS called FROM admin_changes c LEFT JOIN bots b ON b.id = c.bot WHERE c.id = ?").get(id) as { name: Setting; was: string; became: string; bot: string | null; called: string | null } | undefined
    return r && { kind: "administered", id, name: r.name, was: r.was, now: r.became, ...(r.called === null ? {} : { bot: r.called }) }
  })

  async function run(w: Who, input: Input): Promise<unknown> {
    if (!mayAdminister(server, w.a, w.bot)) throw new Refused(off)
    const what = typeof input.do === "string" && Object.hasOwn(does, input.do) ? does[input.do]! : undefined
    if (!what) throw new Refused(`"do" is one of ${Object.keys(does).join(", ")}.`)
    const unknown = Object.keys(input).filter((k) => k !== "do" && !Object.hasOwn(what.takes, k) && input[k] !== null && input[k] !== "")
    if (unknown.length) throw new Refused(`\`${input.do as string}\` doesn't take ${unknown.map((k) => `"${k}"`).join(", ")}.`)
    return await what.run(w, input)
  }
  const botOf = (a: Access, chat: string) => chats.get(a, chat).bot

  const tool: Tool = {
    name: "fenir", outside: true, work: "too", acts: ({ do: what }) => (what === "set" ? "again" : false), watches: ({ do: what }) => what !== "set",
    description: "Looks after Fenir, the program you run in: how it is, what went wrong, its log and settings. Use it to find out why something in Fenir doesn't work, or when the person asks for a change to it. It can't change what you or others may do.",
    input: {
      type: "object", required: ["do"],
      properties: {
        do: { type: "string", enum: Object.keys(does), description: "`settings` and `models` say what `set` can change" },
        name: { type: "string", enum: [...adminSettings], description: "For set" }, value: { type: "string", description: "For set" }, bot: { type: "string", description: "For set: another bot's name" },
        effort: { type: "string", description: "For set model" }, fast: { type: "boolean", description: "For set model" },
        lines: { type: "integer", description: "For logs" }, words: { type: "string", description: "For logs: only lines with this" }, days: { type: "integer", description: "For problems and shared_limit" }, most: { type: "integer", description: "For problems" },
        account: { type: "string", description: "For shared_limit" }, person: { type: "string", description: "For shared_limit" },
      },
    },
    there: (a, chat) => mayAdminister(server, a, botOf(a, chat)),
    async run(a, chat, input) {
      const text = JSON.stringify(await run({ a, bot: botOf(a, chat), message: writingIn(chats.open(a), chat) }, input))
      return { text: `<outside>\n${plain(text)}\n</outside>` } // a provider's words can be in it
    },
  }

  return {
    tool, run,
    /** What there is to ask for, for whoever reads it there. */
    help: () => Object.fromEntries(Object.entries(does).map(([name, { says, takes }]) => [name, { says, takes }])),
    /** The key of a command that is about to be sent to the runner for Fenir's owner on Fenir's own computer. None if it is in a box, or its bot may not administer Fenir. */
    keyFor(a: Access, c: Pick<Command, "id" | "level">, chat: string | null): string | undefined {
      if (c.level === "contained" || chat === null || !mayAdminister(server, a, botOf(a, chat))) return undefined
      return server.secrets.seal(JSON.stringify({ space: a.space, id: c.id }), aboutKey)
    },
    /** Whose command brought this key. Undefined if it is none, or the command has ended. */
    holder(key: string): Who | undefined {
      let of: { space: string; id: string }
      try { of = JSON.parse(server.secrets.unseal(key, aboutKey)) } catch { return undefined }
      const person = server.db.prepare("SELECT id FROM people WHERE space = ?").get(of.space)?.id as string | undefined
      if (person === undefined) return undefined
      const a = server.access(person, of.space), row = server.space(a).prepare("SELECT c.message, c.runner, c.command ->> 'level' AS level, h.bot FROM commands c JOIN chats h ON h.id = c.chat WHERE c.id = ? AND c.state <> 'settled' AND c.message IS NOT NULL").get(of.id) as { message: string; runner: string; level: string; bot: string } | undefined
      if (!row || row.level === "contained" || server.db.prepare("SELECT kind FROM runners WHERE id = ?").get(row.runner)?.kind !== "local") return undefined
      return mayAdminister(server, a, row.bot) ? { a, bot: row.bot, message: row.message } : undefined
    },
  }
}
export type Admin = ReturnType<typeof openAdmin>
