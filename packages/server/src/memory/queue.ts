// The way of old messages into the index. They wait in `to_index`, where
// triggers put them, and go in a little at a time.
import { transaction, type Db } from "../storage.ts"
import { readable } from "./readable.ts"
import { withoutSecrets } from "./secrets.ts"

/** How long this may hold up everything else. */
const stretchMs = 8

/** Puts one in. */
function put(db: Db): (message: string, text: string) => void {
  const add = db.prepare("INSERT INTO indexed (message) VALUES (?) RETURNING nr"), words = db.prepare("INSERT INTO message_words (rowid, text) VALUES (?, ?)"), done = db.prepare("DELETE FROM to_index WHERE message = ?"), read = readable(db, "…")
  return (message, text) => {
    words.run(add.get(message)!.nr!, withoutSecrets(read(message, text)).normalize("NFC"))
    done.run(message)
  }
}

/** Puts in messages that wait, the newest first, for a moment. Whether that was all. */
export function indexSome(db: Db): boolean {
  if (!db.prepare("SELECT 1 FROM to_index LIMIT 1").get()) return true
  return transaction(db, () => {
    const end = performance.now() + stretchMs, one = put(db)
    const some = db.prepare("SELECT t.message, m.text FROM to_index t JOIN messages m ON m.id = t.message ORDER BY t.nr DESC LIMIT 500").all() as { message: string; text: string }[]
    for (const [i, m] of some.entries()) {
      one(m.message, m.text)
      if (performance.now() > end) return i + 1 === some.length && some.length < 500
    }
    return some.length < 500
  })
}

/** Puts in what waits of one bot, from the chats that were used last, for a moment. So what was just said is found however many others wait. In the caller's transaction. */
export function indexFirst(db: Db, bot: string): void {
  if (!db.prepare("SELECT 1 FROM to_index LIMIT 1").get()) return
  const end = performance.now() + stretchMs, one = put(db)
  const waiting = db.prepare("SELECT m.id, m.text, t.nr IS NOT NULL AS waits FROM messages m LEFT JOIN to_index t ON t.message = m.id WHERE m.chat = ? ORDER BY m.created DESC LIMIT 500")
  for (const c of db.prepare("SELECT id FROM chats WHERE bot = ? ORDER BY active DESC LIMIT 200").all(bot)) {
    for (const m of waiting.all(c.id!) as { id: string; text: string; waits: number }[]) {
      if (m.waits) one(m.id, m.text)
      if (performance.now() > end) return
    }
  }
}
