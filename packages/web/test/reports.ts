// An answer whose tasks end while it is still written, and what they report, for tests: what no recording has.
const began = 1767604500000, titles: Record<string, string> = { a: "Compare the meters", b: "Ask the landlord" }
let n = 900
const table = "| Check | Result |\n| --- | --- |\n| Price | 40 euros |\n| Range | 12 m |\n| Battery | Two years |"
const report: Record<string, string> = { a: `**Three meters compared**\n\n${table}\n\nThe second one is the best for a flat.`, b: "He agrees, if it is put in by someone who does that for a living.\n\nHe wants a photo of it afterwards." }
const title = (t: string) => titles[t] ?? `Part ${t}`
/** As the server says it: the state of each task, with why after a blank, and what the answer says so far. */
export const answer = (text: string, tasks: Record<string, string>, state = "writing") => ({ kind: "message", message: { id: "a", chat: "chat-1", n: n++, created: began, text, from: "model", model: { account: "stand-in", model: "stand-in" }, state, did: Object.entries(tasks).map(([t, s]) => ({ kind: "task", task: `task-${t}`, title: title(t), state: s.split(" ")[0], why: s.split(" ")[1] ?? null, ...(s.endsWith(" can") ? { can: true } : {}) })), work: { tools: [{ tool: "start_task", times: 2 }], ms: 400 } } }) as never
/** What came of one. `more`: what the server says about when it came. */
export const came = (t: string, later: number, more: object = {}, card: object = {}, text = report[t] ?? "Done") => ({ kind: "message", message: { id: `came-${t}-${later}`, chat: "chat-1", n: n++, created: began + later, text, from: "fenir", card: { kind: "task", task: `task-${t}`, title: title(t), state: "done", why: null, ...card }, ...more } }) as never
export const said = (id: string, text: string, later: number) => ({ kind: "message", message: { id, chat: "chat-1", n: n++, created: began + later, text, from: "person" } }) as never
export const last = ["Both are done, and it can go ahead.", "The second meter is the best for a flat: it costs 40 euros, and its battery lasts two years. The landlord agrees, if someone puts it in who does that for a living.", "I would order it today, since it is cheaper this week, and ask the electrician from last time for a day next week.", "Shall I write to them?"]
