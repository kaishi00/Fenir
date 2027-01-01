// A bot that starts several tasks for one thing, and what a test wants to know of them.
import type { TestContext } from "node:test"
import { parseChat, type Chat, type Message, type Task } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import type { Tool } from "../src/answers.ts"
import { app } from "./app.ts"

export type Start = { title: string; goal: string; then?: string; after?: string[]; anyway?: boolean; hurry?: boolean }
export const code = (task: string) => `t-${task.slice(0, 8)}`
/** Ana, her bot with the tools for tasks, and a tool "note" that waits in a task until the test lets it go on. */
export async function setup(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const waiting = new Map<string, () => void>(), calls: string[] = []
  const note: Tool = { name: "note", description: "Writes something down.", work: true, input: { type: "object", properties: { text: { type: "string" } } }, async run(_, __, { text }) { calls.push(String(text)); await new Promise<void>((r) => waiting.set(String(text), r)); return { text: `noted ${text}` } } }
  const a = await app(t, { tools: [note], tasks: true, ...o }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  const get = async (task: string) => parseChat((await a.ok(ana, "GET", `/v1/chats/${task}`)).chat) as Chat & { task: Task }
  const all = async () => new Map((await a.ok(ana, "GET", "/v1/tasks")).tasks.map((c: Chat) => [c.title, c.id])) as Map<string, string>
  const does = (...all: Start[]) => { a.ai.next.push(...all.map((input) => ({ name: "start_task", input }))) }
  const come = async (task: string) => { let c!: Awaited<ReturnType<typeof get>>; await until("its end", async () => (c = await get(task)).task.ended !== null); return c.task }
  const messages = () => a.messages(ana, chat)
  return {
    a, ana, chat, calls, get, all, does, come, messages,
    /** The bot starts these, each in a step of the same answer. */
    async starts(...some: Start[]): Promise<Map<string, string>> { does(...some); await a.send(ana, chat, "Do these"); await until("the start", async () => (await all()).size >= some.length); return all() },
    /** Lets a step go on. */
    async go(text: string): Promise<void> { await until(`the step ${text}`, () => waiting.has(text)); waiting.get(text)!(); waiting.delete(text) },
    /** What the bot was told of the group, in order. */
    told: async () => (await messages()).flatMap((m) => (m.from === "fenir" && m.card?.kind === "then" ? [{ early: m.card.early ?? false, came: Object.fromEntries(m.card.tasks.map((x) => [x.title, x.why ?? x.state])) }] : [])),
    answers: async () => (await messages()).filter((m) => m.from === "model" && m.state !== "writing").length,
    /** Waits until nothing happens in the chat any more, and there are that many answers. */
    async rest(n: number): Promise<Message[]> { let m!: Message[]; await until(`${n} answers`, async () => { m = await messages(); return m.filter((x) => x.from === "model" && x.state !== "writing").length === n && m.at(-1)!.from === "model" }); return m },
    asked: (task: string) => a.db(ana).prepare("SELECT count(*) AS n FROM requests WHERE chat = ?").get(task)!.n as number,
  }
}
