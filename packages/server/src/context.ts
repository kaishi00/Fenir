// What a model is told: who it is, and the chat it answers in. Nothing else
// enters a request. The same chat always gives the same request, and the next
// one starts with all of it, so that a provider can reuse what it has read.
import type { Message as Said, Request } from "@fenir/engine"
import type { Chat, Count, Message, ModelRef } from "@fenir/protocol"
import type { Db } from "./storage.ts"
import { estimate } from "./tokens.ts"

/** For every bot, so it says only what holds for all of them. It is paid for in every request. */
const core = `You are a personal assistant in Fenir, an app that runs on a server in the person's own home.

- Answer in the language the person writes in, unless they ask for another.
- Say what they need and stop. Give a short question a short answer, and go into detail when they ask or the matter needs it.
- Write Markdown. The app shows it formatted. Use lists, tables and headings only where they help.
- You see this conversation and nothing else: no other chats, files, calendar, web or devices, and not today's date. You can't do anything outside it, such as setting a reminder. If they need that, say so instead of pretending.
- Say when you aren't sure. Never make up facts, sources or quotes.
- An earlier answer of yours can end in the middle, because it was stopped or the connection broke. The person saw it as far as it goes.`

const systemOf = (bot: string) => `${core}\n\nYour name is ${bot}.`

type Row = { id: string; sender: Message["from"]; text: string; kept: string | null; count: string | null; since: string | null; account: string | null; model: string | null }
/** `size`: our estimate. `row`: an answer's. */
type Part = { id: string; said: Said; size: number; row?: Row }

/** Tokens that stay free for the answer. */
const forAnswer = (context: number) => Math.min(8192, Math.floor(context / 4))
/** How much of the room a Bot Chat's messages take after some were left out. The rest is for what comes, so that each request goes on from the one before for a while. */
const refill = 0.75

export type Fit = Omit<Request, "model"> & {
  /** Ours, of all that is sent, by what the provider counted before. */
  estimate: number
  /** The first message that is sent, if that isn't the chat's first. */
  since?: string
  /** What is too long for the model. Then it can't be sent. */
  full?: "chat" | "message"
}

/** What a request is made of. `last`: the last answer that a model was asked for, also when nothing came. */
function read(db: Db, chat: string, all: boolean): { parts: Part[]; last: Row | undefined } {
  const parts: Part[] = []
  let answer: Row | undefined, last: Row | undefined
  const put = () => {
    if (answer) parts.push({ id: answer.id, said: answer.kept === null ? { from: "model", text: answer.text } : { from: "model", kept: answer.kept }, size: estimate(answer.text), row: answer })
    answer = undefined
  }
  // Asking again puts a second answer behind one question. Only the last with something to read counts.
  for (const m of db.prepare("SELECT id, sender, text, kept, count, since, account, model FROM messages WHERE chat = ? ORDER BY created").iterate(chat) as Iterable<Row>) {
    if (m.sender === "model") {
      if (m.count !== null) last = m
      if (m.text || (!answer && m.kept !== null)) answer = m
      continue
    }
    put()
    parts.push({ id: m.id, said: { from: "person", text: m.text }, size: estimate(m.text) })
  }
  if (all) put()
  return { parts, last }
}

/** How many tokens the messages from one on take, with the system prompt, and where the last request to this model began. */
function sizes(system: number, { parts, last }: ReturnType<typeof read>, ref: ModelRef): { from(i: number): number; since: number } {
  const rest = [0] // what comes from each one on, from the end
  for (const p of parts.toReversed()) rest.push(rest.at(-1)! + p.size)
  const after = (i: number) => rest[parts.length - i]!, start = (r: Row | undefined) => Math.max(0, parts.findIndex((p) => p.id === r?.since))
  const same = (r: Row | undefined) => r?.account === ref.account && r.model === ref.model
  const since = same(last) ? start(last) : 0 // another model has read nothing yet, so it gets as much as fits
  const counted = parts.findLastIndex((p) => p.row?.count && (JSON.parse(p.row.count) as Count).kind === "final")
  if (counted < 0) return { from: (i) => system + after(i), since }
  // What the provider last counted says how far off our estimates are. For the same model it is also right for all that it covers.
  // What was said back can't be compared, since it holds thoughts that nobody sees.
  const row = parts[counted]!.row!, { tokens } = JSON.parse(row.count!) as Extract<Count, { kind: "final" }>, begin = start(row)
  const off = Math.max(1, tokens.input / (system + after(begin) - after(counted)))
  return { from: (i) => (same(row) && i === begin ? tokens.input + tokens.output + Math.ceil(off * after(counted + 1)) : Math.ceil(off * (system + after(i)))), since }
}

/**
 * The request that answers the last thing the person said in a chat. A session goes along whole or not at all. A
 * Bot Chat has to go on, so when it no longer fits into `context`, the model gets its newest messages.
 */
export function contextOf(db: Db, chat: string, bot: { name: string; kind: Chat["kind"] }, ref: ModelRef, context: number | null = null): Fit {
  const system = systemOf(bot.name), all = read(db, chat, false), { parts } = all, size = sizes(estimate(system), all, ref)
  const given = (i: number, full?: Fit["full"]): Fit => ({
    system, messages: parts.slice(i).map((p) => p.said), tools: [], estimate: size.from(i),
    ...(i ? { since: parts[i]!.id } : {}), ...(full ? { full } : {}),
  })
  const room = context === null ? Infinity : context - forAnswer(context)
  if (size.from(0) <= room) return given(0)
  if (bot.kind === "bot-chat" && size.since && size.from(size.since) <= room) return given(size.since)
  const newest = Math.max(0, parts.length - 1) // an empty chat has only the instructions
  if (size.from(newest) > room) return given(0, "message")
  if (bot.kind === "session") return given(0, "chat")
  const start = parts.findIndex((p, i) => p.said.from === "person" && size.from(i) <= refill * room)
  return given(start < 0 ? newest : start)
}

/** Whether a chat can go on with a model that has room for `context`. */
export function fits(db: Db, chat: string, bot: { name: string; kind: Chat["kind"] }, ref: ModelRef, context: number | null): boolean {
  if (context === null || bot.kind === "bot-chat") return true
  return sizes(estimate(systemOf(bot.name)), read(db, chat, true), ref).from(0) <= context - forAnswer(context)
}
