// The thread that looks for a fact in a bot's files, which can be long.
import { answer } from "../threads.ts"
import { longWith } from "./forget.ts"
import type { Fact } from "./places.ts"

export type Asked = { bot: string; facts: Fact[] }
export type Found = { id: string; name: string }

answer<Asked, Found[]>((db, { bot, facts }) => longWith(db, facts, bot, true).flatMap(({ file, name }) => (file === null ? [] : [{ id: file, name }])))
