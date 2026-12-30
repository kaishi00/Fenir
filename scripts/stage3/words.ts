// How well search finds the right old chat, without a model: the questions of
// LongMemEval, each with its own 50 or so chats. Finding the chat isn't the
// answer. It only shows whether a change to the words or the ranking helps.
//   node scripts/stage3/words.ts <longmemeval_s_cleaned.json>
// The file is at huggingface.co/datasets/xiaowu0162/longmemeval-cleaned, 277 MB.
import fs from "node:fs"
import os from "node:os"
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads"
import { passagesOf } from "../../packages/server/src/memory/search.ts"
import { wordsOf } from "../../packages/server/src/memory/words.ts"
import { open } from "../../packages/server/src/storage.ts"
import { spaceSteps } from "../../packages/server/src/tables.ts"

type Question = { question_id: string; question_type: string; question: string; answer_session_ids: string[]; haystack_session_ids: string[]; haystack_sessions: { role: string; content: string }[][] }
type Seen = { type: string; any: boolean; all: boolean }

function look(q: Question): Seen {
  const db = open(":memory:", spaceSteps)
  db.exec("BEGIN; INSERT INTO bots (id, n, name, created) VALUES ('b', 0, 'Fenir', 0)")
  const chat = db.prepare("INSERT INTO chats (id, bot, kind, n, title, created, active) VALUES (?, 'b', 'session', 0, '', 0, 0)")
  const message = db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, state) VALUES (?, ?, 0, ?, ?, ?, 'done')")
  let nr = 0
  for (const [i, said] of q.haystack_sessions.entries()) {
    chat.run(`${i}`)
    for (const m of said) message.run(`${++nr}`, `${i}`, nr, m.content, m.role === "user" ? "person" : "model")
  }
  // As the server does it, and all at once.
  db.exec(`INSERT INTO indexed (nr, message) SELECT nr, message FROM to_index;
    INSERT INTO message_words (rowid, text) SELECT i.nr, m.text FROM indexed i JOIN messages m ON m.id = i.message; COMMIT`)
  const found = new Set(passagesOf(db, "b", wordsOf(q.question)).map((p) => p.chat))
  db.close()
  const right = q.answer_session_ids.map((id) => found.has(`${q.haystack_session_ids.indexOf(id)}`))
  return { type: q.question_type, any: right.some(Boolean), all: right.every(Boolean) }
}

const questions = (file: string) => (JSON.parse(fs.readFileSync(file, "utf8")) as Question[]).filter((q) => !q.question_id.endsWith("_abs")) // those have no right chat

if (isMainThread) {
  const [file] = process.argv.slice(2)
  if (!file) throw new Error("Usage: node scripts/stage3/words.ts <longmemeval_s_cleaned.json>")
  const threads = Math.max(1, Math.min(4, os.availableParallelism() - 1))
  const seen = (await Promise.all(Array.from({ length: threads }, (_, i) => new Promise<Seen[]>((done, failed) => {
    new Worker(new URL(import.meta.url), { workerData: { file, i, threads }, resourceLimits: { maxOldGenerationSizeMb: 4096 } }).on("message", done).on("error", failed)
  })))).flat()
  const share = (all: Seen[], what: "any" | "all") => `${((100 * all.filter((s) => s[what]).length) / all.length).toFixed(1)}%`
  const line = (name: string, all: Seen[]) => console.log(`${name}: ${all.length} questions, a right chat in the first 5 for ${share(all, "any")}, all of them for ${share(all, "all")}`)
  for (const [type, all] of Map.groupBy(seen, (s) => s.type)) line(type, all)
  line("All", seen)
} else {
  const { file, i, threads } = workerData as { file: string; i: number; threads: number }
  parentPort!.postMessage(questions(file).filter((_, n) => n % threads === i).map(look))
}
