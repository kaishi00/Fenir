// The tool with which a bot searches the web. All that a search gives is kept
// for the chat, and the bot gets the beginnings of it.
import { useOf } from "../handing.ts"
import type { Tool } from "../answers.ts"
import { addDid, type Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { fits } from "../long/pieces.ts"
import type { Long } from "../long/store.ts"
import { transaction } from "../storage.ts"
import { linksIn } from "./addresses.ts"
import { didOnWeb, mayUseWeb, writingIn } from "./pages.ts"
import type { Hit } from "./search.ts"
import type { WebSettings } from "./settings.ts"

const mostShown = 8, mostWords = 3, longestGoal = 500, longestWords = 200
const line = (x: unknown): string => (typeof x === "string" ? x.replace(/[\p{Cc}\s]+/gu, " ").trim().toWellFormed() : "")
const from = (h: Hit) => `${h.address}${h.date ? `, ${h.date}` : ""}`

/** As much of each as fits if all of them get the same at most: what is left of a short one goes to the others. */
export function fair(sizes: number[], room: number): number {
  let left = room, n = sizes.length
  for (const size of sizes.toSorted((a, b) => a - b)) {
    if (size > left / n) return Math.max(0, Math.floor(left / n))
    left -= size
    n--
  }
  return Infinity
}

export function searchTool(chats: Chats, long: Long, web: WebSettings, now: () => number = Date.now): Tool {
  return {
    name: "search_web", outside: true, work: true, looks: true, reads: false,
    description: "Searches the web and gives passages of pages. `read` with an address gives all of one. Leave out names and private details: a search service gets this.",
    input: {
      type: "object", required: ["goal", "words"],
      properties: {
        goal: { type: "string", description: "What you want to find out, in one sentence" },
        words: { type: "array", items: { type: "string" }, description: "1 to 3 searches of 3 to 6 words each, without quotation marks, the best one first" },
      },
    },
    there: (a, chat) => web.on() && mayUseWeb(chats.open(a), chat),
    async run(a, chat, input, signal) {
      const goal = line(input.goal), words = (Array.isArray(input.words) ? input.words : [input.words]).map(line).filter(Boolean).slice(0, mostWords)
      if (!goal || !words.length || goal.length > longestGoal || words.some((w) => w.length > longestWords)) throw new Refused("`goal` is one sentence, and `words` a list of 1 to 3 short searches.")
      const db = chats.open(a), { bot } = chats.get(a, chat), message = writingIn(db, chat)
      if (!mayUseWeb(db, chat)) throw new Refused("This bot may not use the web. The person can change that in the bot's settings.")
      long.room(a, chat)
      let nr: number | undefined
      try {
        const { hits } = await web.search({ person: a.person, chat: `${a.space}/${chat}` }, { goal, words }, signal, (sent) => {
          transaction(db, () => {
            useOf(db, chat, "web")
            nr = Number(db.prepare("INSERT INTO web (message, kind, text, at) VALUES (?, 'search', ?, ?) RETURNING nr").get(message, sent, now())!.nr)
            addDid(db, message, { kind: "web", id: message }) // shown from now on, also if the answer is stopped
          })
          chats.saved(a.space)
        })
        if (!hits.length) {
          db.prepare("UPDATE web SET done = 1 WHERE nr = ?").run(nr!)
          return { text: "This search found nothing.", ...didOnWeb(db, message) }
        }
        const links = [...hits.map((h) => h.address), ...hits.flatMap((h) => [h.text, h.text.normalize("NFC")].flatMap(linksIn))] // it is saved in that form, and shown as it came
        const { id } = await long.save(a, { kind: "search", bot, chat, name: words[0]!, texts: hits.map((h) => ({ text: `## ${h.title}\n\n${from(h)}\n\n${h.text}` })), links }, signal)
        db.prepare("UPDATE web SET long = ?, done = 1 WHERE nr = ?").run(id, nr!)
        const size = (x: string) => Buffer.byteLength(x), all = hits.slice(0, mostShown).map((h, i) => ({ text: h.text, top: `${i + 1}. ${h.title.slice(0, 200).toWellFormed()}\n${from(h)}\n` }))
        return {
          text: long.give(a, chat, id, `${hits.length} ${hits.length === 1 ? "result" : "results"}`, (room) => {
            // No address is cut: those that would take more than half of the room together are left out.
            let used = 0
            const shown = all.filter((h) => { const n = size(h.top); if (used + n > room / 2) return false; used += n; return true })
            const most = fair(shown.map((h) => size(h.text)), room - used - shown.length * 5) // "…" and two new lines
            return shown.map((h) => `${h.top}${size(h.text) > most ? `${h.text.slice(0, fits(h.text, most))}…` : h.text}`).join("\n\n")
          }), ...didOnWeb(db, message),
        }
      } catch (e) {
        if (!(e instanceof Refused) || nr === undefined || !db.isOpen) throw e
        db.prepare("UPDATE web SET done = 2 WHERE nr = ?").run(nr)
        return { text: e.message, failed: true, ...didOnWeb(db, message) } // it was sent, so the person sees that
      }
    },
  }
}
