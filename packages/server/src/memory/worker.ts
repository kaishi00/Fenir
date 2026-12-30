// The thread that searches a bot's old messages.
import { answer } from "../threads.ts"
import { passagesOf, type Asked, type Passage } from "./search.ts"

answer<Asked, Passage[]>((db, { bot, words }) => passagesOf(db, bot, words))
