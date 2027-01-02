// In a file of its own, since almost everything asks it.
import { planAccounts } from "@fenir/protocol"
import type { Db } from "../storage.ts"

/** Whether a chat is a bot's own look at what is due. */
export const isWake = (db: Db, chat: string): boolean => db.prepare("SELECT 1 FROM wakes WHERE chat = ?").get(chat) !== undefined
/** On from the start, until the person turns it off. A choice of its own, beside whether the bot notices things for its memory. */
export const followsUp = (db: Db, bot: string): boolean => db.prepare("SELECT follows FROM bots WHERE id = ?").get(bot)?.follows === 1
/** A plan is there for its owner's own use, so a bot that begins something by itself uses one only if the person let it. */
export const isPlan = (account: string): boolean => (Object.values(planAccounts) as string[]).includes(account)
/** Whether it may use this account for what nobody asked for just then. */
export const mayUse = (db: Db, bot: string, account: string | null): boolean => account === null || !isPlan(account) || db.prepare("SELECT follow_plan FROM bots WHERE id = ?").get(bot)?.follow_plan === 1
/** The tool that ends one. */
export const finishTool = "finish"
