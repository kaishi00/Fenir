// The thread that searches. It can only read. For each search it opens the one
// database it is told to, and it keeps nothing between two.
import { parentPort } from "node:worker_threads"
import { openToRead } from "../storage.ts"
import { passagesOf, type Answered, type Asked } from "./search.ts"

parentPort!.on("message", ({ nr, file, bot, words }: Asked) => {
  let answer: Answered
  try {
    const db = openToRead(file)
    try {
      db.exec("BEGIN") // so that all of it sees the same, whatever is deleted meanwhile
      answer = { nr, passages: passagesOf(db, bot, words) }
    } finally { db.close() }
  } catch (e) { answer = { nr, failed: (e as Error).name } } // its message could hold what was looked for
  parentPort!.postMessage(answer)
})
