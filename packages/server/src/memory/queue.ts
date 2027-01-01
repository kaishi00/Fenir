// The way of old messages into the index, and out of it. They wait in `to_index` and `to_unindex`,
// where triggers put them, and go a little at a time.
import { emptyLog, transaction, type Db } from "../storage.ts"
import { readable } from "./readable.ts"
import { withoutSecrets } from "./secrets.ts"

/** How long this may hold up everything else. It often runs just after someone wrote something, when their next click comes. `few`: looked up at once, since that takes time too. */
const stretchMs = 2, few = 50
/** The same while a bot looks for something, which waits for this. */
const searchMs = 8

/** Puts one in. */
function put(db: Db): (message: string, text: string) => void {
  const add = db.prepare("INSERT INTO indexed (nr, message) SELECT 1 + max(coalesce((SELECT max(nr) FROM indexed), 0), coalesce((SELECT max(nr) FROM to_unindex), 0)), ? RETURNING nr"), words = db.prepare("INSERT INTO message_words (rowid, text) VALUES (?, ?)"), done = db.prepare("DELETE FROM to_index WHERE message = ?"), read = readable(db, "…")
  return (message, text) => {
    words.run(add.get(message)!.nr!, withoutSecrets(read(message, text)).normalize("NFC"))
    done.run(message)
  }
}

/** Takes out what was deleted, and then puts in messages that wait, the newest first, for a moment. Whether that was all. */
export function indexSome(db: Db): boolean {
  if (!db.prepare("SELECT 1 FROM to_index UNION ALL SELECT 1 FROM to_unindex LIMIT 1").get()) return cleared(db)
  let empty = false // nothing waits to be taken out
  const all = transaction(db, () => {
    const end = performance.now() + stretchMs, one = put(db)
    const old = db.prepare(`SELECT nr FROM to_unindex LIMIT ${few}`).all() as { nr: number }[], out = db.prepare("DELETE FROM message_words WHERE rowid = ?"), gone = db.prepare("DELETE FROM to_unindex WHERE nr = ?")
    if (old.length) taken.add(db)
    for (const { nr } of old) {
      out.run(nr)
      gone.run(nr)
      if (performance.now() > end) return false
    }
    if (old.length === few) return false
    empty = true
    const some = db.prepare(`SELECT t.message, m.text FROM to_index t JOIN messages m ON m.id = t.message ORDER BY t.nr DESC LIMIT ${few}`).all() as { message: string; text: string }[]
    for (const m of some) {
      one(m.message, m.text)
      if (performance.now() > end) return false
    }
    return some.length < few
  })
  if (empty) cleared(db) // also while others wait to be put in
  return all
}
/** Where words were taken out that are still in the log, maybe over several turns. */
const taken = new WeakSet<Db>()
function cleared(db: Db): true {
  if (taken.delete(db)) emptyLog(db)
  return true
}

/** Puts in what waits of one bot, from the chats that were used last, for a moment. So what was just said is found however many others wait. In the caller's transaction. */
export function indexFirst(db: Db, bot: string): void {
  if (!db.prepare("SELECT 1 FROM to_index LIMIT 1").get()) return
  const end = performance.now() + searchMs, one = put(db)
  const waiting = db.prepare("SELECT m.id, m.text, t.nr IS NOT NULL AS waits FROM messages m LEFT JOIN to_index t ON t.message = m.id WHERE m.chat = ? ORDER BY m.created DESC LIMIT 500")
  for (const c of db.prepare("SELECT id FROM chats WHERE bot = ? AND kind <> 'task' ORDER BY active DESC LIMIT 200").all(bot)) {
    for (const m of waiting.all(c.id!) as { id: string; text: string; waits: number }[]) {
      if (m.waits) one(m.id, m.text)
      if (performance.now() > end) return
    }
  }
}
