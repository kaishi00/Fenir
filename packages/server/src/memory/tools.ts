// What a bot can do with its memory while it answers. The bot and the chat come
// from the server. What a model says about its sources is checked against what
// the person wrote.
import type { Tool } from "../answers.ts"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import type { Access, Db } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { codeOf, idOf, memoryLine, passageLine, type OldMessage } from "./lines.ts"
import { changedSince } from "./given.ts"
import { withoutSecrets } from "./secrets.ts"
import type { Memory } from "./store.ts"
import { wordsOf } from "./words.ts"

/** Tokens that one search gives at most, and how many of them its memories take if there are messages too. */
const most = 800, mostMemories = 400
const beside = 3, besideLetters = 600

const text = (description: string) => ({ type: "string", description })
const described = {
  search_memory: {
    name: "search_memory", description: "Looks through your memories and your old chats with this person. Use it when they mention something from before that isn't here.",
    input: { type: "object", properties: { words: text("A few words that would be in it"), around: text("Instead: the code of an old message, such as p-1a2b3c4d, to read what was said beside it") } },
  },
  remember: {
    name: "remember",
    description: "Keeps one fact about the person for all your chats with them. Use it when they ask, or say something lasting that will matter later. Not for small talk, secrets or one-time questions, and for health, beliefs or other people's private matters only if they ask. How they want you to talk isn't a fact: do it in this chat, and say you can't keep it yet. If a fact changed, name what it replaces: only what can't be true any more, not what holds for another situation, and not because of something done once. If that isn't clear, keep both.",
    input: {
      type: "object", required: ["text"], properties: {
        text: text("One short fact with its condition: Prefers tea in the evening"), applies: text("The situation it holds for, if not always"), quote: text("The person's exact words that say it"),
        replaces: { type: "array", items: { type: "string" }, description: "Codes of memories, such as m-1a2b3c4d" }, change: text("With replaces: the person's exact words that say it changed"),
      },
    },
  },
}

function given(input: Record<string, unknown>, name: string): string | undefined {
  const v = input[name]
  if (v === undefined || v === null || v === "") return undefined
  if (typeof v !== "string") throw new Refused(`"${name}" has to be a text.`)
  return v
}

/** The answer that is being written in a chat, and from when on its messages are sent. */
const writing = (db: Db, chat: string) => db.prepare(`
  SELECT m.id, coalesce((SELECT created FROM messages WHERE id = m.since), 0) AS start FROM messages m WHERE m.chat = ? AND m.state = 'writing'`).get(chat) as { id: string; start: number } | undefined

/** For comparing words that a model copied, which it does with other quotes and spaces. */
const loose = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[‘’‚′]/g, "'").replace(/[“”„«»″]/g, '"').replace(/\s+/g, " ").trim()
/** The last message of the person in this chat that has these words. */
function saidIn(db: Db, chat: string, words: string | undefined): string | undefined {
  if (words === undefined || !wordsOf(words).length) return undefined
  const look = loose(words)
  for (const m of db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'person' ORDER BY created DESC LIMIT 500").iterate(chat)) if (loose(m.text as string).includes(look)) return m.id as string
  return undefined
}

/** `outside`: whether a tool reads something from outside Fenir. */
export function memoryTools(memory: Memory, chats: Chats, outside: (tool: string) => boolean): Tool[] {
  chats.showsDid("remembered", (a, id) => {
    const m = memory.look(a, id)
    return { kind: "remembered", memory: id, text: m ? m.text : null, undone: false }
  })

  /** What was said right before and after an old message of this bot. */
  function around(a: Access, bot: string, code: string): string {
    const db = chats.open(a), start = idOf("p", code)
    const found = start === undefined ? [] : db.prepare("SELECT m.id, m.chat, m.created FROM messages m JOIN chats c ON c.id = m.chat WHERE m.id >= ?1 AND m.id < ?1 || '~' AND c.bot = ?2 LIMIT 2").all({ 1: start, 2: bot }) as { id: string; chat: string; created: number }[]
    if (found.length !== 1) throw new Refused("There is no passage with this code. Take one that a search gave.")
    const [m] = found, columns = "id AS message, sender AS \"from\", created, text", ended = "chat = ? AND text <> '' AND state IS NOT 'writing'"
    const all = [
      ...db.prepare(`SELECT ${columns} FROM messages WHERE ${ended} AND created <= ? ORDER BY created DESC LIMIT ?`).all(m!.chat, m!.created, beside + 1).reverse(),
      ...db.prepare(`SELECT ${columns} FROM messages WHERE ${ended} AND created > ? ORDER BY created LIMIT ?`).all(m!.chat, m!.created, beside),
    ] as unknown as OldMessage[]
    // From the one that was asked for outward, so that it is there however long the others are.
    const at = all.findIndex((x) => x.message === m!.id), lines = new Map<number, string>()
    for (const i of all.keys().toArray().sort((x, y) => Math.abs(x - at) - Math.abs(y - at))) {
      const x = all[i]!, now = changedSince(db, bot, x.message), clean = withoutSecrets(x.text)
      const line = passageLine({ ...x, text: clean.length > besideLetters ? `${clean.slice(0, besideLetters).replace(/[\ud800-\udbff]$/, "")}…` : clean, ...(now ? { now } : {}) })
      if (estimate([...lines.values(), line].join("\n")) <= most) lines.set(i, line)
    }
    return [...lines].sort(([x], [y]) => x - y).map(([, l]) => l).join("\n")
  }

  async function search(a: Access, chat: string, bot: string, words: string): Promise<string> {
    const found = await memory.search(a, bot, words), db = chats.open(a), start = writing(db, chat)?.start ?? 0
    const lines: string[] = [], fits = (line: string, room: number) => { const ok = estimate([...lines, line].join("\n")) <= room; if (ok) lines.push(line); return ok }
    const passages = found.passages.filter((p) => !(p.chat === chat && p.created >= start)) // the rest of this chat is there anyway
    for (const m of found.memories) fits(memoryLine(m, memory.history(a, bot, m.id).slice(0, 2)), passages.length ? mostMemories : most)
    for (const p of passages) fits(passageLine(p), most)
    return lines.length ? lines.join("\n") : "Nothing about this is in your memory or your old chats with them."
  }

  return [
    {
      ...described.search_memory,
      async run(a, chat, input) {
        const { bot } = chats.get(a, chat), code = given(input, "around"), words = given(input, "words")
        if (code === undefined && words === undefined) throw new Refused("Say which words to look for.")
        return { text: code === undefined ? await search(a, chat, bot, words!) : around(a, bot, code), did: { kind: "searched" } }
      },
    },
    {
      ...described.remember,
      async run(a, chat, input) {
        const { bot } = chats.get(a, chat), db = chats.open(a), now = writing(db, chat)
        const fact = given(input, "text"), applies = given(input, "applies"), quote = given(input, "quote"), change = given(input, "change"), names = input.replaces ?? []
        if (fact === undefined) throw new Refused("There is nothing to remember.")
        if (!Array.isArray(names) || names.some((x) => typeof x !== "string")) throw new Refused('"replaces" has to be a list of codes.')
        // What comes from outside could be written to be remembered.
        if (now && db.prepare("SELECT DISTINCT name FROM parts WHERE message = ? AND call IS NOT NULL").all(now.id).some((p) => outside(p.name as string))) throw new Refused("Not saved: this answer read something from outside Fenir. Tell the person what you would remember. If they want that, you can save it in your next answer.")
        const said = saidIn(db, chat, quote), changed = saidIn(db, chat, change), message = said ?? changed
        const m = { text: fact, ...(applies === undefined ? {} : { applies }), chat, ...(message === undefined ? { basis: "noticed" as const } : { basis: "said" as const, message, quote: said === undefined ? change! : quote! }) }
        if (!names.length) {
          if (change !== undefined) throw new Refused('Not saved: "change" only goes with "replaces". Name the memories that aren\'t true any more, or leave it out.')
          const { memory: saved, similar } = memory.add(a, bot, m)
          return { text: `Saved. ${memoryLine(saved).slice(2)}${similar.length ? `\nThese stay as they are. If the person said that one isn't true any more, save this again with "replaces" and "change":\n${similar.map((s) => memoryLine(s)).join("\n")}` : ""}`, did: { kind: "remembered", id: saved.id } }
        }
        if (changed === undefined) throw new Refused('Not saved: "change" has to be words that the person wrote in this chat.')
        const known = memory.shown(a, chat, now?.start ?? 0)
        const old = (names as string[]).map((name) => {
          const id = known.get(idOf("m", name) ?? "")
          if (id === undefined) throw new Refused(`Not saved: you haven't seen a memory ${name.slice(0, 20)} here. Look for it with search_memory first.`)
          return id
        })
        const saved = memory.replace(a, bot, old, m, change!)
        return { text: `Saved. ${memoryLine(saved).slice(2)}. It takes the place of ${[...new Set(old)].map((id) => codeOf("m", id)).join(" and ")}. Everything else stays as it is.`, did: { kind: "remembered", id: saved.id } }
      },
    },
  ]
}
