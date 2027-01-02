// A model that does what the last message says, so that a test decides what an
// answer looks like and how it fails. Any other text comes back as it is.
//   say <text>      in pieces of 5 characters, or in 100 if it is long
//   slow <text>     the same, with 50 ms between them, or whatever `between` waits for
//   hang            nothing, until it is given up
//   fail            an error before anything came
//   busy <n> <text>  "not now" the first <n> times, and then the text. "broke" the same, but it may have been read
//   end early       some text, and then the connection breaks
//   input early     the same, after it said how long the input was
//   break once <text>  breaks off halfway the first time, and answers when it is asked again
//   limit           the plan's limit, or with a time after it, until then
//   call <text>     an answer that also calls a tool, which nobody offered
//   no count <text> an answer without token counts. "slow no count" too
//   use <tool> <n> <text>  calls the tool with the text, or with all of its input as JSON, <n> times one after the other, and answers with the last
//                   result. What follows a "/" is said beside each call, and what follows "//" is done after the last result.
// In a task it does what that is to do, and after a message from Fenir it goes on with it: calls it made before count. "%n" in what a tool gets is the number of the call.
// A task's last words end it as done. "partly <text>" ends it with something missing, "ask <text>" with a question, "quiet <text>" doesn't say how it came out, and "forgets <text>" only once it is asked, and then without words.
//   follow <name>   what `plans` has for that name, one after the other: calls of tools, or words as above. After those it hangs
// What is in `next` it does first, but not in a task, whatever the message says: it calls that tool, or several in one step, and answers with what came back.
import { setTimeout as pause } from "node:timers/promises"
import { EngineError, picturesOf, type Answer, type AskRequest, type Asker, type Engine, type Model, type Wait } from "@fenir/engine"

/** What the reader asked for, as the words in which it does show. */
const isReading = (r: AskRequest) => { const last = r.messages.at(-1); return last?.from === "person" && last.text.includes("Answer with one JSON object and nothing else") }
/** A summary, as a model gives it. */
export const summary = (o: { instructions?: string[]; gone?: number[]; asked?: string; decided?: string; open?: string; facts?: string } = {}) => JSON.stringify({ instructions: [], gone: [], asked: "", decided: "", open: "", facts: "- They talked.", ...o })

/** That question, if it is only about what is worth remembering. */
export const isNoticing = (r: AskRequest) => isReading(r) && !text(r).includes('"instructions"') && !isScoping(r)
/** Or about when memories matter. */
const isScoping = (r: AskRequest) => isReading(r) && text(r).includes('{"limits": ')
export type Call = { name: string; input: object }
/** What it does when it looks by itself. */
export type Looks = Call | Call[] | string | Wait
/** The codes of what is due, in the order in which they came. */
export const dueIn = (r: AskRequest): string[] => [...new Set(r.messages.flatMap((m) => ("text" in m && m.from === "person" ? [...m.text.matchAll(/^- \[(f-[0-9a-f]{8})\]/gm)].map((x) => x[1]!) : [])))]
type Way = { how: "done" | "partly" | "person" | "nothing" | undefined }
const text = (r: AskRequest) => { const m = r.messages.at(-1); return m && "text" in m ? m.text : "" }
type Noticed = { text: string; quote: string; stated?: boolean; applies?: string; matters?: string; serious?: boolean; about?: string; replaces?: string[]; change?: string }
type Wish = { line: string; quote: string; replaces?: string }
/** The same, of how the person wants to be talked to. */
export const wishing = (...talk: Wish[]) => JSON.stringify({ remember: [], talk })
/** What a model gives that noticed something, or nothing. */
export const noticing = (...remember: Noticed[]) => JSON.stringify({ remember })

/** With `cut`, the model had no room to write more. */
type Reads = (r: AskRequest, n: number) => string | { cut: string } | Promise<string>
/** `small`: how much the small one reads. `thinks`: what it shows of its thinking before it answers. `uncounted`: it doesn't say how much a request with a tool took. */
export function standin(o: { small?: number; more?: Model[]; slowMs?: number; reads?: Reads; notices?: Reads; scopes?: (r: AskRequest, n: number) => string | Promise<string>; between?: () => Promise<void>; looks?: (r: AskRequest, n: number) => Looks | Promise<Looks>; lookUp?: Asker["lookUp"]; uncounted?: boolean; thinks?: (r: AskRequest, n: number) => string | undefined } = {}): Engine & { asked: AskRequest[]; notes: string[][]; pictures: string[][]; sounds: string[][]; read: AskRequest[]; noticed: AskRequest[]; looked: AskRequest[]; scoped: AskRequest[]; next: (Call | Call[])[]; means: Record<string, string>; plans: Map<string, (string | Call | Call[])[]>; held: { until?: Promise<void> } } {
  const asked: AskRequest[] = [], notes: string[][] = [], pictures: string[][] = [], sounds: string[][] = [], read: AskRequest[] = [], noticed: AskRequest[] = [], scoped: AskRequest[] = [], looked: AskRequest[] = [], next: (Call | Call[])[] = [], means: Record<string, string> = {}, plans = new Map<string, (string | Call | Call[])[]>(), held: { until?: Promise<void> } = {}, tried: Record<string, number> = {}
  const no = async () => { throw new EngineError("failed", "The stand-in has no sign-in.") }
  return {
    /** Each request, without what Fenir added to the messages. That is in `notes`, with the place of its message in front. */
    asked, notes, next, plans, held,
    /** What it does for a message in plain words, for a test where it counts what the person said. */
    means,
    /** The pictures of each request, with the place of their message in front. */
    pictures,
    /** And what it hears, with what Fenir says of it. */
    sounds,
    /** What the reader asked, beside the chats. `reads` answers it. */
    read,
    /** What it asked only to notice what is worth remembering. `notices` answers it. */
    noticed,
    /** What it asked only about when memories matter. `scopes` answers it. */
    scoped,
    /** What a bot asked while it looked at what is due by itself. `looks` answers it: with calls, or with words. */
    looked,
    models: async () => [
      { id: "stand-in", name: "Stand-in", efforts: ["off", "low", "medium", "high"], effort: "medium", fast: { costs: "price", times: 2 } },
      { id: "stand-in-2", name: "Another stand-in", efforts: ["low", "medium", "high", "xhigh", "max"] }, { id: "stand-in-small", name: "Small stand-in", context: o.small ?? 1760, efforts: [] }, ...o.more ?? [],
    ],
    ...(o.lookUp ? { lookUp: o.lookUp } : {}),
    signIn: no, signOut: async () => ({ revoked: true }),
    async ask(r) {
      if (isScoping(r)) {
        const n = scoped.push(r), text = await (o.scopes?.(r, n) ?? '{"limits": []}')
        r.signal.throwIfAborted()
        return { text, calls: [], tokens: { input: 50, output: 20, cached: 0 }, cut: false, kept: "{}" }
      }
      if (isReading(r)) {
        const n = (isNoticing(r) ? noticed : read).push(r), said = await (isNoticing(r) ? o.notices?.(r, n) ?? noticing() : o.reads?.(r, n) ?? summary()), cut = typeof said !== "string", text = typeof said === "string" ? said : said.cut
        r.signal.throwIfAborted()
        return { text, calls: [], tokens: { input: 50, output: 20, cached: 0 }, cut, kept: "{}" }
      }
      if (r.system.includes("# You are looking by yourself")) {
        const n = looked.push(r), does = await (o.looks?.(r, n) ?? { name: "finish", input: { items: dueIn(r).map((code) => ({ code, now: "open" })) } }), calls = typeof does === "string" || "wait" in does ? [] : [does].flat(), said = typeof does === "string" ? does : ""
        r.signal.throwIfAborted()
        if (typeof does !== "string" && "wait" in does) return does
        if (said) r.write(said)
        return { text: said, calls: calls.map((x, i) => ({ id: `l${n}-${i}`, name: x.name, input: x.input as Record<string, unknown> })), tokens: { input: 50, output: 20, cached: 0 }, cut: false, kept: JSON.stringify({ standin: said, calls: calls.length }) }
      }
      pictures.push((await Promise.all(r.messages.map(async (m, i) => ("pictures" in m ? (await picturesOf(m)).map((p) => `${i} ${p.type} ${p.data}`) : [])))).flat())
      sounds.push((await Promise.all(r.messages.map(async (m, i) => ("sounds" in m ? await Promise.all((m.sounds ?? []).map(async (s) => `${i} ${m.from} ${await s.read()}${s.about ? ` ${s.about}` : ""}`)) : [])))).flat())
      notes.push(r.messages.flatMap((m, i) => (m.from === "person" && m.notes ? [`${i} ${m.notes}`] : [])))
      r = { ...r, messages: r.messages.map((m) => (m.from === "person" ? { from: m.from, text: m.text } : m)) }
      asked.push(r)
      // A task can't end while a command of it runs. Asked again and again without a pause, nothing else here would get a turn, so that command would never end.
      const last = r.messages.at(-1)
      if (last?.from === "tool" && last.name === "end_task") await pause(20)
      const way: Way = { how: "done" }, thought = o.thinks?.(r, asked.length)
      if (thought !== undefined) for (const piece of ["", ...thought.match(/[^]{1,9}/g) ?? []]) r.think?.(piece)
      return ending(r, await answer(r, way), way)
    },
  }
  /** Says how a task came out, beside its last words. */
  function ending(r: AskRequest, said: Answer | Wait, { how }: Way): Answer | Wait {
    if ("wait" in said || said.calls.length || said.cut || !r.tools.some((t) => t.name === "end_task") || !how) return said
    return { ...said, calls: [{ id: `e${asked.length}`, name: "end_task", input: { how, ...(how === "partly" ? { left: "The rest" } : {}) } }] }
  }
  async function answer(r: AskRequest, way: Way): Promise<Answer | Wait> {
    // Its older steps in short don't count as what was asked. They say how many there were.
    const short = r.messages.findLast((m) => m.from === "person" && m.text.includes("The older steps of this answer")), wants = (m: AskRequest["messages"][number]) => m.from === "person" && !m.text.includes("The older steps of this answer") && !m.text.includes("are about to be taken out") && !m.text.includes("Fenir was restarted while you wrote this answer")
    const inShort = short && "text" in short ? Number(/In short: (\d+)/.exec(short.text)?.[1] ?? short.text.match(/^- \S+ \{/gm)?.length ?? 0) : 0
    const newest = r.messages.at(-1)
    if (newest?.from === "person" && newest.text.includes("are about to be taken out")) {
      const given = `In short: ${inShort + r.messages.slice(r.messages.findLastIndex(wants)).filter((m) => m.from === "tool").length}`, tokens = { input: 30, output: 5, cached: 10 }
      r.write(given)
      return { text: given, calls: [], tokens, cut: false, kept: JSON.stringify({ standin: given }) }
    }
    // What its bot makes of the person's words stands beside them, and is what it does.
    const at = r.messages.findLastIndex(wants), passed = notes.at(-1)?.find((n) => n.startsWith(`${at} `) && n.includes("passes this on"))
    let last: string = passed ?? (r.messages.findLast(wants) as { text: string } | undefined)?.text ?? ""
    const { signal } = r, goal = last.startsWith("<from-fenir>") && !last.includes("passes this on") ? /# The task\n\n([^]*?)(?=\n\n# |$)/.exec(r.system)?.[1] : undefined
    last = goal ?? /passes this on[^\n]*:\n\n([^]*)\n<\/from-fenir>/.exec(last)?.[1] ?? /you do this with it: (say [^\n]*)/.exec(last)?.[1] ?? last
    last = last.replace(/^\/learn /, "")
    last = means[last] ?? last
    const plan = /^follow (\S+)/.exec(last)?.[1]
    if (plan) {
      await held.until
      const step = plans.get(plan)?.shift() ?? "hang"
      if (typeof step !== "string") return { text: "", calls: [step].flat().map((c, i) => ({ id: `p${asked.length}-${i}`, name: c.name, input: { ...c.input } })), tokens: o.uncounted ? null : { input: 20, output: 5, cached: 0 }, cut: false, kept: JSON.stringify({ standin: "", calls: "plan" }) }
      return answer({ ...r, messages: [...r.messages, { from: "person", text: step }] }, way)
    }
    const does = r.tools.length && !r.system.includes("# The task") ? [next.shift() ?? []].flat() : [], came = r.messages.at(-1)
    if (does.length) r.calls?.()
    if (does.length) return { text: "", calls: does.map((x, i) => ({ id: `n${asked.length}${i ? `-${i}` : ""}`, name: x.name, input: { ...x.input } })), tokens: { input: 20, output: 5, cached: 0 }, cut: false, kept: JSON.stringify({ standin: "", calls: does.map((x) => x.name).join() }) }
    if (came?.from === "tool" && !last.startsWith("use ")) { r.write(came.text); return { text: came.text, calls: [], tokens: { input: 30, output: 5, cached: 10 }, cut: false, kept: JSON.stringify({ standin: came.text }) } }
    const uses = /^use (\S+) (\d+) ?([^]*?)(?: ?\/ ([^/]*))?(?: ?\/\/ ([^]*))?$/.exec(last)
    if (uses) {
      const [, name, times, input, beside = "", then] = uses, results = r.messages.slice(goal === undefined ? r.messages.findLastIndex(wants) : 0).filter((m) => m.from === "tool").filter((m) => m.name === name)
      // The older ones can be in a summary. Then the last one says how many there were.
      const had = (goal !== undefined && input!.includes("%n") && !input!.startsWith("{") && Number(/\d+/.exec(results.at(-1)?.text ?? "")?.[0])) || inShort + results.length
      const calls = r.tools.length && !r.answerNow && had < Number(times), text = calls ? beside.trim() : then === undefined ? results.at(-1)?.text ?? "I have no tools." : ""
      if (!calls && then !== undefined) return answer({ ...r, messages: [...r.messages, { from: "person", text: then }] }, way)
      if (text) r.write(text)
      if (calls) r.calls?.()
      const tokens = o.uncounted ? null : { input: 20 + 10 * results.length, output: 5, cached: 10 * results.length }
      r.heard({ id: `standin-${asked.length}`, ...(tokens ? { tokens } : {}) })
      return { text, calls: calls ? [{ id: `c${had + 1}`, name: name!, input: ((all: string) => (all.startsWith("{") ? JSON.parse(all) : { text: all }))(input!.replaceAll("%n", String(had + 1))) }] : [], tokens, cut: false, kept: JSON.stringify(calls ? { standin: text, calls: name } : { standin: text }) }
    }
    const [, how = "say", given] = /^(?:(say|partly|ask|nothing|quiet|forgets|slow no count|slow|hang|fail|busy|broke|end early|input early|break once|limit|call|no count)\b ?)?([^]*)$/.exec(last)!
    const asks = r.messages.some((m) => m.from === "person" && m.text.includes("Otherwise only call end_task"))
    way.how = how === "partly" || how === "nothing" ? how : how === "ask" ? "person" : how === "quiet" || (how === "forgets" && !asks) ? undefined : "done"
    if (how === "fail") throw new EngineError("failed", "The stand-in failed, as it was asked to.")
    if (how === "busy" || how === "broke") {
      const [, times, then] = /^(\d+) ?([^]*)$/.exec(given!)!
      if ((tried[last] = (tried[last] ?? 0) + 1) <= Number(times)) throw new EngineError(how === "busy" ? "refused" : "failed", `The stand-in is ${how === "busy" ? "busy" : "broken"}.`, how === "busy" ? 429 : 500, { passes: true })
      return answer({ ...r, messages: [...r.messages, { from: "person", text: then! }] }, way)
    }
    if (how === "limit") return { wait: "plan-limit", ...(/^\d{1,15}$/.test(given!) ? { until: Number(given) } : {}) }
    if (how === "hang") await pause(2 ** 31 - 1, undefined, { signal, ref: false }).catch(() => signal.throwIfAborted())
    const once = how === "break once" && asked.filter((r) => r.messages.findLast((m) => m.from === "person")?.text === last).length === 1
    const early = how === "end early" || how === "input early" || once, all = early ? given || "This breaks off" : how === "forgets" && asks ? "" : given!, text = once ? all.slice(0, Math.ceil(all.length / 2)) : all, letters = [...text]
    const counts = !how.endsWith("no count")
    if (counts) r.heard({ id: `standin-${asked.length}` })
    if (how === "input early") r.heard({ tokens: { input: 5, cached: 0 } })
    const piece = Math.max(5, Math.ceil(letters.length / 100))
    for (let i = 0; i < letters.length; i += piece) {
      if (how.startsWith("slow") && i) await (o.between?.() ?? pause(o.slowMs ?? 50))
      signal.throwIfAborted()
      r.write(letters.slice(i, i + piece).join(""))
    }
    if (early) throw new EngineError("failed", "The connection to the stand-in broke.")
    const tokens = !counts ? null : { input: 20, output: Math.ceil(letters.length / 4) || 1, cached: 0 }
    if (tokens) r.heard({ tokens })
    return { text, calls: how === "call" ? [{ id: "c1", name: "search", input: {} }] : [], tokens, cut: false, kept: JSON.stringify({ standin: text }) }
  }
}
