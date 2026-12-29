// What a model is told: who it is, and the chat it answers in. Nothing else
// enters a request. The same chat always gives the same request, and the next
// one starts with all of it, so that a provider can reuse what it has read.
import type { Message as Said, Request } from "@fenir/engine"
import type { Message } from "@fenir/protocol"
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

type Row = { sender: Message["from"]; text: string; kept: string | null }

/** The request that answers the last thing the person said in a chat, and our estimate of its size. */
export function contextOf(db: Db, chat: string, bot: string): Omit<Request, "model"> & { estimate: number } {
  const system = `${core}\n\nYour name is ${bot}.`, messages: Said[] = [], texts = [system]
  let answer: Row | undefined
  // Asking again puts a second answer behind one question. Only the last with something to read counts.
  for (const m of db.prepare("SELECT sender, text, kept FROM messages WHERE chat = ? ORDER BY created").iterate(chat) as Iterable<Row>) {
    if (m.sender === "model") { if (m.text || (!answer && m.kept !== null)) answer = m; continue }
    if (answer) {
      messages.push(answer.kept === null ? { from: "model", text: answer.text } : { from: "model", kept: answer.kept })
      texts.push(answer.text)
      answer = undefined
    }
    messages.push({ from: "person", text: m.text })
    texts.push(m.text)
  }
  return { system, messages, tools: [], estimate: estimate(...texts) }
}
