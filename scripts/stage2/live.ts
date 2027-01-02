// The checks of stage 2 with real models, real plans and a real phone. They ask
// a running server as two people do, and use a little of the models they try.
import { randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { planAccounts, parseAccount, parseAccounts, parseAsked, parseBots, parseChat, parseMessages, parseModels, type Account, type Asked, type Message, type ModelRef, type Offered } from "@fenir/protocol"
import { look, type Db } from "../../packages/server/src/storage.ts"
import { Answered, must, needs, pause, until, type Api } from "../checks.ts"

export type Side = { name: string; api: Api }
export type Live = {
  /** The owner, and someone else in the house. */
  owner: Side; other: Side
  /** Tells the person what to do. */
  tell(line: string): void
  /** Asks the person for a line of text. */
  ask(question: string): Promise<string>
  /** A part of the name of the models to use. Else it is the first of each account. */
  model?: string | undefined
  patience?: number
}
type Reply = Extract<Message, { from: "model" }>

const word = () => `heron${randomBytes(4).toString("hex")}`
const messages = async (s: Side, chat: string) => parseMessages(await s.api("GET", `/v1/chats/${chat}/messages`))
const botOf = async (s: Side) => parseBots(await s.api("GET", "/v1/bots"))[0]!

/** A session that goes away afterwards, however it ended. */
async function session<T>(s: Side, model: ModelRef, f: (chat: string) => Promise<T>): Promise<T> {
  const chat = randomUUID(), bot = (await botOf(s)).id
  try {
    await s.api("POST", "/v1/chats", { id: chat, bot, title: "A check", model })
    return await f(chat)
  } finally { await s.api("DELETE", `/v1/chats/${chat}`).catch((e) => console.log(`A chat of ${s.name} called "A check" may still be there. ${(e as Error).message}`)) }
}
const say = (s: Side, chat: string, text: string) => s.api("POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text })
/** The last answer, once it has ended or `enough` says so. Not if its model still can't be asked after a few tries. */
async function reply(l: Live, s: Side, chat: string, enough: (m: Reply) => boolean = () => false): Promise<Reply> {
  const waits = (m: Reply) => m.state === "writing" && m.problem !== undefined && (m.until ?? 0) > Date.now() + 20_000
  const m = await until(l, 5, "the answer", async () => {
    const m = (await messages(s, chat)).at(-1)
    return m?.from === "model" && (m.state !== "writing" || enough(m) || waits(m)) && m
  })
  needs(!waits(m), `The model gave no answer: ${m.problem}`)
  return m
}
/** Whether the provider said no, as at a limit, or Fenir did something wrong. */
function whole(m: Reply, from: string): void {
  needs(m.state !== "failed", `${from} gave no answer: ${m.problem}`)
  must(m.state === "done", `The answer of ${from} ended as ${m.state}`)
}
const counted = (r: Asked) => (r.count && r.count.kind !== "unknown" ? `${r.count.tokens.input} in and ${r.count.tokens.output} out` : "unknown")

/** Whether a model goes by the name that was asked for. */
const wanted = (l: Live, m: { name: string; ref: ModelRef }): boolean => !l.model || `${m.name} ${m.ref.model}`.toLowerCase().includes(l.model.toLowerCase())
/** Why Fenir refused something. A connection that broke or a server that failed isn't a refusal. */
const refusal = (e: Error): string => { if (e instanceof Answered && e.status < 500) return e.message; throw e }
/** Waits for all of them, also when one failed, because each has a chat to delete. */
async function every<T>(all: Promise<T>[]): Promise<T[]> { await Promise.allSettled(all); return Promise.all(all) }
/** Someone's own plans, which aren't among their accounts. They have no key or address to try a wrong one of. */
export const plans = [{ kind: "plan", id: "chatgpt", name: "ChatGPT" }, { kind: "plan", id: planAccounts.grok, name: "Grok" }] as const
async function modelOf(l: Live, a: Account | (typeof plans)[number]): Promise<Offered> {
  const { models } = parseModels(await l.owner.api("GET", "/v1/models")), all = models.filter((m) => m.ref.account === a.id)
  const model = all.find((m) => wanted(l, m))
  needs(model, `${a.name} has no model${l.model ? ` called ${l.model}` : ""}. It has: ${all.map((m) => m.name).join(", ") || "none"}`)
  l.tell(`Asking ${model.name} at ${a.name}.`)
  return model
}

/** Signs in, asks, signs out, and does it again from a phone. */
export async function grok(l: Live): Promise<string> {
  const api = l.owner.api, plan = plans.find((p) => p.id === planAccounts.grok)!
  let revoked = true, said = ""
  for (const device of ["this computer", "your phone"]) {
    if ((await api("GET", "/v1/grok")).signedIn) revoked = (await api("DELETE", "/v1/grok")).revoked && revoked
    const { id, url, code, later } = await api("POST", "/v1/grok/sign-in")
    needs(url, later)
    l.tell(`Open this on ${device}, look whether it shows ${code}, and agree:\n\n${url}`)
    const now = await until(l, 30, "the sign-in", async () => { const { now } = await api("GET", "/v1/grok/sign-in"); return now?.id !== id ? { worked: false, problem: "Another sign-in took its place." } : (now.worked || now.problem) && now })
    needs(now.worked, `The sign-in ended: ${now.problem}`)
    must((await api("GET", "/v1/grok")).signedIn, "The sign-in wasn't saved")
    // The first look at the list only starts to fetch it.
    await until(l, 1, "the plan's models", async () => parseModels(await api("GET", "/v1/models")).models.some((m) => m.ref.account === plan.id))
    said = await account(l, plan)
  }
  return `signed in from a computer and from a phone, ${said}, ${revoked ? "and signing out ended it at xAI too" : "but xAI couldn't be told about the sign-out"}`
}

/** The least share of what a chat goes on with that a provider should have read before. It is nearly all of it when each request finds the one before, and at most two thirds when one of three doesn't, which can happen at the best of them. Before Fenir said which chat a request is of, ChatGPT gave a third. */
export const leastReused = 0.6
/** How much of a chat an account's provider reads again at its lower price, over three more messages. It takes about 27,000 tokens. */
export async function reuse(l: Live, a: Account | (typeof plans)[number]): Promise<string> {
  const s = l.owner, model = await modelOf(l, a), things = "river stone lamp garden window bread paper wheel cloud table spoon ladder pencil basket candle bridge harbor meadow button kettle".split(" ")
  return session(s, model.ref, async (chat) => {
    // Long enough for every provider to keep it, and new each time, so that nothing is left of it from the last check.
    const list = Array.from({ length: 1300 }, (_, i) => `${i + 1} ${things[(i * 7 + (i >> 3)) % things.length]}`).join(", ")
    for (const [i, text] of [`List ${randomUUID()}: ${list}\n\nThis is a made-up list. Answer only: OK`, ...[12, 40, 77].map((n) => `Which word is number ${n}? One word.`)].entries()) {
      if (i) await pause(3000) // nobody writes faster
      await say(s, chat, text)
      whole(await reply(l, s, chat), a.name)
    }
    const next = parseAsked(await s.api("GET", `/v1/chats/${chat}/requests`)).filter((r) => r.purpose === "chat").reverse().slice(1)
    needs(next.length === 3, `${model.name} used a tool, so its requests can't be compared`)
    const google = a.kind === "key" && a.provider === "google" // it leaves the number out when it is none
    const all = next.map((r) => { needs(r.count?.kind === "final" && (google || r.count.tokens.cached !== null), `${a.name} doesn't say how much it had read before`); return r.count.tokens })
    const input = all.reduce((n, x) => n + x.input, 0), cached = all.reduce((n, x) => n + (x.cached ?? 0), 0)
    const saw = `${model.ref.model}: ${cached} of ${input} tokens (${Math.floor(cached / input * 100)}%) reused over ${all.length} more messages`
    // At an address of someone's own there may be nothing that keeps it.
    needs(a.kind !== "address" || cached, `${a.name} says that it had read nothing before, and not every server keeps it`)
    must(cached >= leastReused * input, `${saw}, which is less than ${leastReused * 100}%`)
    return saw
  })
}

/** One account's model answers, is counted, is counted as an estimate when it is cut off, and a key or address that doesn't work changes nothing. */
export async function account(l: Live, a: Account | (typeof plans)[number]): Promise<string> {
  const s = l.owner, model = await modelOf(l, a)
  return session(s, model.ref, async (chat) => {
    const requests = async () => parseAsked(await s.api("GET", `/v1/chats/${chat}/requests`))
    const mark = word()
    await say(s, chat, `Answer with this one word and nothing else: ${mark}`)
    const first = await reply(l, s, chat)
    whole(first, a.name)
    must(first.text.includes(mark), `${a.name} answered something else`)
    const [one] = await requests()
    must(one?.count?.kind === "final" || a.kind === "address", `${a.name} finished, and its count is ${one?.count?.kind ?? "missing"}`)
    must(one?.count && one.count.kind !== "unknown" && one.count.tokens.input > 0 && one.count.tokens.output > 0, "An answer that arrived was counted as nothing")

    // Cut off halfway, as when a person presses Stop.
    await say(s, chat, "Write the numbers from 1 to 400 as words, one on each line.")
    const some = await reply(l, s, chat, (m) => m.text.length > 20)
    needs(some.state === "writing", `${a.name} was finished before it could be stopped`)
    await s.api("POST", `/v1/chats/${chat}/stop`, { message: some.id })
    const end = await reply(l, s, chat)
    needs(end.state !== "done", `${a.name} was finished before it could be stopped`)
    must(end.state === "stopped", "The answer didn't stop")
    let [two] = await requests()
    must(two!.count?.kind === "estimated" || two!.count?.kind === "final", `The answer that was cut off counts as ${two!.count?.kind ?? "nothing"}`)
    const cut = `${two!.count.kind}, ${counted(two!)}`
    if (a.kind === "key" && a.provider === "openrouter" && two!.count.kind === "estimated") {
      l.tell("OpenRouter can say later what that one took. Fenir asks after a minute.")
      two = await until(l, 12, "OpenRouter's own count", async () => { const [r] = await requests(); return r?.count?.kind === "final" && r })
    }

    const later = two!.count?.kind === "final" && !cut.startsWith("final") ? `, then final, ${counted(two!)}` : ""
    const saw = `${model.ref.model}: a whole answer ${one.count.kind}, ${counted(one)}. One cut off ${cut}${later}`
    if (a.kind === "plan") return saw

    // What doesn't work says why, and leaves what does. It is tried as an account of its own, so that nothing can happen to the real one.
    const wrong = async (): Promise<string> => {
      const id = randomUUID(), at = a.kind === "address" ? new URL(a.address!) : undefined
      if (at) at.port = "49151" // one that nothing uses, and that Node doesn't refuse by itself
      try {
        const x = await s.api("POST", "/v1/accounts", at ? { id, kind: "address", provider: a.provider, name: "A check", address: at.href } : { id, kind: "key", provider: a.provider, name: "A check", key: "sk-not-a-key-that-works-0000" })
        const made = parseAccount(x.account)
        needs(made.kind !== "key" || !made.pending, `${a.name} didn't answer about the wrong key`)
        return ""
      } catch (e) { return refusal(e as Error) } finally {
        if ((await accounts(s)).some((x) => x.id === id)) await s.api("DELETE", `/v1/accounts/${id}`)
      }
    }
    const why = await wrong()
    must(why, a.kind === "key" ? "A wrong key was taken" : "An address where nothing is was taken")
    l.tell(`What it says about ${a.kind === "key" ? "a wrong key" : "an address where nothing is"}: ${why}`)
    const again = word()
    await say(s, chat, `Answer with this one word and nothing else: ${again}`)
    const last = await reply(l, s, chat)
    whole(last, a.name)
    must(last.text.includes(again), `${a.name} answered something else after the wrong one was refused`)
    return `${saw}. ${a.kind === "key" ? "A wrong key" : "A wrong address"} was refused, and it went on`
  })
}
export const accounts = async (s: Side): Promise<Account[]> => parseAccounts(await s.api("GET", "/v1/accounts"))

/** Two people at once, each with a model of their own, if they have one, and one that the owner shares, while the owner changes settings. `dir`: the server's folder, if this runs beside it, and `log`: what it printed. */
export async function together(l: Live, o: { dir?: string | undefined; log?: string | undefined } = {}): Promise<string> {
  const { models } = parseModels(await l.other.api("GET", "/v1/models")), shared = models.find((m) => m.from !== null && wanted(l, m)), own = models.find((m) => m.from === null && wanted(l, m)) ?? shared
  const mine = parseModels(await l.owner.api("GET", "/v1/models")).models.find((m) => m.from === null && m.ref.account !== shared?.ref.account && wanted(l, m))
  needs(shared, `${l.other.name} has no model that ${l.owner.name} shares`)
  needs(mine, `${l.owner.name} has no model but the shared one`)
  const sides = [{ s: l.owner, refs: [mine.ref, shared.ref], marks: [word(), word()] }, { s: l.other, refs: [own!.ref, shared.ref], marks: [word(), word()] }]
  const space = new Map(await Promise.all(sides.map(async ({ s }) => [s, (await s.api("GET", "/v1/me")).space as string] as const)))
  const { api } = l.owner, { share } = (await accounts(l.owner)).find((a) => a.id === shared.ref.account)!, person = (await l.other.api("GET", "/v1/me")).person
  const inEach = async (i: number, k: number, then: () => Promise<void>): Promise<void> => {
    const { s, refs, marks } = sides[i]!
    await session(s, refs[k]!, async (chat) => {
      await say(s, chat, `Begin your answer with the word ${marks[k]}. Then describe a walk along a river in about 500 words.`)
      const m = await reply(l, s, chat, (m) => m.text !== "")
      needs(m.state !== "failed", `A model gave no answer: ${m.problem}`)
      const theirs = i === 1 && refs[k]!.account === shared.ref.account
      if (theirs) sharing++
      most = Math.max(most, ++going)
      const end = await reply(l, s, chat).finally(() => { going--; if (theirs) sharing-- })
      whole(end, "a model")
      must(end.text.includes(marks[k]!), "An answer is missing its word")
      await then()
    })
  }
  /** `sharing`: how many answers of the shared model the other person is getting now. */
  let going = 0, most = 0, sharing = 0, changed = false, waiting = 0, over = false
  const all = Promise.withResolvers<void>(), looked = Promise.withResolvers<void>() // the chats stay until they were looked at
  const each = [0, 1].flatMap((i) => [0, 1].map((k) => inEach(i, k, async () => { if (++waiting === 4) all.resolve(); await looked.promise }))), run = Promise.all(each)
  run.catch((e) => all.reject(e)) // one that failed ends the others' wait
  all.promise.catch(() => {})
  try {
    const change = async () => {
      await Promise.race([run, until(l, 5, "an answer of the shared model to begin", async () => sharing > 0 || waiting === 4 || over)])
      const limits = share?.limits.filter((x) => x.person !== person) ?? []
      changed = true
      await api("PUT", `/v1/accounts/${shared.ref.account}/share`, { on: true, limits: [...limits, { person, tokens: 10_000_000, days: 30 }] })
      await api("PUT", `/v1/accounts/${shared.ref.account}`, { name: shared.accountName })
      needs(sharing > 0, "The shared model was finished before its settings changed")
    }
    await change()
    await all.promise
    // While all four chats are still there: nobody's app and nothing on the disk has the other's words.
    for (const [me, them] of [[sides[0]!, sides[1]!], [sides[1]!, sides[0]!]] as const) {
      const { chats } = await me.s.api("GET", "/v1/chats"), seen = JSON.stringify([chats, await me.s.api("GET", "/v1/models"), ...await Promise.all(chats.map((c: { id: string }) => me.s.api("GET", `/v1/chats/${c.id}/messages`)))])
      must(!them.marks.some((m) => seen.includes(m)), `${me.s === l.owner ? "The owner" : "The other person"} can read the other's words`)
      must(me.marks.every((m) => seen.includes(m)), "Someone can't read their own words")
      if (o.dir) search(o.dir, me.marks, space.get(me.s)!)
      if (o.log) must(!me.marks.some((m) => fs.readFileSync(o.log!, "utf8").includes(m)), "The log holds what someone said")
    }
    looked.resolve()
    await run
  } finally {
    over = true // a wait that nobody needs any more would keep the command from ending
    looked.resolve()
    await Promise.allSettled(each) // so that their chats are gone, also when one failed
    if (changed) await api("PUT", `/v1/accounts/${shared.ref.account}/share`, { on: true, limits: share?.limits ?? [] })
      .catch((e) => console.log(`The limit of 10 million tokens for ${l.other.name} at ${shared.accountName} may still be there. ${(e as Error).message}`))
  }
  return `four answers, ${most} of them at once, from ${new Set(sides.flatMap((x) => x.refs.map((r) => `${r.account} ${r.model}`))).size} models. None stopped when the shared model's settings changed, and nobody's words were with the other${o.dir ? ", on the disk either" : ""}${o.log ? " or in the log" : ""}`
}
/** All that a database holds. */
export function values(db: Db): string {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name as string)
  return JSON.stringify(tables.map((name) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]))
}
/** Someone's words are in the folder of their own space, and in no other file. */
export function search(dir: string, words: string[], space: string): void {
  let own = 0
  for (const file of fs.readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const at = path.join(dir, file)
    let text: string
    try { text = fs.readFileSync(at, "latin1") } catch { continue } // a folder, or one that just went away
    if (file.endsWith(".db")) { const db = look(at); try { text += values(db) } finally { db.close() } } // a word can be split between two pages of the file
    const has = words.filter((w) => text.includes(w)).length
    if (file.split(path.sep).includes(space)) own += has
    else must(!has, `Someone's words are in ${path.basename(file)}, outside of their own space`)
  }
  needs(own, "The search didn't find anyone's words where they belong, so it shows nothing. Is this the server's folder?")
}

const yes = async (l: Live, question: string): Promise<boolean> => {
  for (;;) { const said = (await l.ask(`${question} (yes or no): `)).trim().toLowerCase(); if (/^(y|yes|n|no)$/.test(said)) return said.startsWith("y") }
}
const long = "Write a story of about 2500 words about a lighthouse keeper. End with a line that has only these words: "

/** The phone is locked and changes its network while an answer is written. */
export async function reconnect(l: Live): Promise<string> {
  const s = l.owner, { chat, name } = await botOf(s), end = `The end ${word().slice(-4)}`
  await l.ask(`On the phone, on Wi-Fi, open Fenir as ${s.name} and go to the chat with ${name}. Then press Enter here.`)
  await say(s, chat, `${long}${end}`)
  const going = async () => needs((await reply(l, s, chat, (m) => m.text.length > 40)).state === "writing", "The answer was finished before the phone had moved. Choose a slower model for the bot")
  await going()
  await l.ask("The answer is coming in. Now lock the phone, turn it on again and turn Wi-Fi off, so that it is on mobile data. Then press Enter here at once.")
  await going()
  const m = await reply(l, s, chat)
  whole(m, "the model")
  must(await yes(l, `The answer is finished. Without touching anything else: does the phone show it once, to its last line, "${m.text.trim().split("\n").at(-1)}"?`), "The phone didn't catch up by itself")
  must(!(await yes(l, "Is anything there twice, or missing in the middle?")), "Something was there twice or missing")
  return "locked and moved from Wi-Fi to mobile data during an answer, and it was there once and whole"
}

/** On mobile data: the saved copy opens at once, and what is sent is there at once and saved once. */
export async function mobile(l: Live): Promise<string> {
  const s = l.owner, { chat } = await botOf(s), before = word(), mine = word()
  await l.ask("Leave the phone on mobile data, and close Fenir on it completely. Then press Enter here.")
  await say(s, chat, `Answer with this one word and nothing else: ${before}`)
  const m = await reply(l, s, chat)
  whole(m, "the model")
  needs(m.text.includes(before), "The model answered something else")
  must(await yes(l, `Open Fenir again. Did your chats show at once, before anything had loaded, and then "${before}" in the chat?`), "The saved copy didn't show at once")
  l.tell(`Send this in the same chat, from the phone: Say ${mine}`)
  const sent = await until(l, 15, "the message from the phone", async () => { const all = (await messages(s, chat)).filter((m) => m.from === "person" && m.text.toLowerCase().includes(mine)); return all.length > 0 && all })
  await reply(l, s, chat)
  await pause(l.patience ? 0 : 10_000) // one that is sent again would come by now
  must((await messages(s, chat)).filter((m) => m.from === "person" && m.text.toLowerCase().includes(mine)).length === 1 && sent.length === 1, "The message was saved more than once")
  must(await yes(l, "Was your message in the chat the moment you sent it?"), "The message didn't show at once")
  return "on mobile data the saved chats showed at once, then what was new, and a sent message was there at once and saved once"
}

/** Answers that come while the phone is locked, on their way to it through the maker's own service. */
export async function notified(l: Live): Promise<string> {
  const s = l.owner, [{ ref } = { ref: undefined }] = parseModels(await s.api("GET", "/v1/models")).models.filter((m) => wanted(l, m)), first = await botOf(s)
  needs(ref, `${s.name} has no model${l.model ? ` called ${l.model}` : ""}`)
  const wait = "Give it a minute."
  const answer = async (chat: string): Promise<{ mark: string; id: string }> => {
    const mark = word()
    await say(s, chat, `Answer with this one word and nothing else: ${mark}`)
    const m = await reply(l, s, chat)
    whole(m, "the model")
    needs(m.text.includes(mark), "The model answered something else")
    return { mark, id: m.id }
  }
  const chatOf = async (chat: string) => parseChat((await s.api("GET", `/v1/chats/${chat}`)).chat)
  const unread = async (chat: string): Promise<boolean> => { const c = await chatOf(chat); return (c.answered ?? 0) > c.read }
  await l.ask(`On the phone, sign in to Fenir as ${s.name}. On an iPhone, Fenir has to be on the Home Screen and opened from there. Under Settings, Account, turn on "Tell me on this device" and leave "Show the beginning of the answer" on. Then press Enter here.`)
  must(await yes(l, `Press "Send a test" there. Did a notification from Fenir come? ${wait}`), "The test notification didn't come")
  return session(s, ref, async (chat) => {
    await l.ask("Lock the phone and leave it locked. Close Fenir in every other browser of yours, or go to another chat there. Then press Enter here.")
    const one = await answer(chat)
    needs(await unread(chat), "The answer was read somewhere before the phone could be told")
    must(await yes(l, `Does the locked phone show a notification from ${first.name} with "${one.mark}"? ${wait}`), "The answer didn't reach the locked phone")
    l.tell("The next answer comes in half a minute. Leave the phone locked.")
    await pause(l.patience ? 0 : 35_000) // others found that an iPhone takes none away in its first 30 seconds
    const two = await answer(chat)
    must(await yes(l, `Does it show one with "${two.mark}" now? ${wait}`), "A second answer didn't reach the locked phone")
    // Not every phone lets an app do this, so it is noted and is no failure.
    const alone = await yes(l, `Look at all of ${first.name}'s notifications. Is the older one, with "${one.mark}", gone?`)
    must(await yes(l, `Tap the one with "${two.mark}". Did the chat called "A check" open at once, with "${two.mark}" in it?`), "A tap didn't open the chat")
    await until(l, 2, "the phone to say that the answer was read", async () => !(await unread(chat))).catch((e) => must(false, `The chat was open on the phone and didn't count as read. ${e.message}`))

    await l.ask(`On the phone, turn off "Show the beginning of the answer". Then turn Tailscale off there, so that it can't reach Fenir, and lock it. Then press Enter here.`)
    const three = await answer(chat)
    must(await yes(l, `Does the locked phone show "New answer" from ${first.name}? ${wait}`), "The answer didn't reach a phone that can't reach Fenir")
    must(!(await yes(l, `Does the phone show "${three.mark}" anywhere?`)), "The hidden beginning of an answer was on the phone")
    must(await yes(l, `Tap that "New answer", with Tailscale still off. Did the chat called "A check" open, with what the phone had of it?`), "A tap didn't open the saved chat on a phone that can't reach Fenir")

    await l.ask("Turn Tailscale on again, open Fenir, go to Home, and lock the phone. Then press Enter here.")
    const four = await answer(chat)
    await s.api("PUT", `/v1/chats/${chat}/read`, { message: four.id }) // as another device does where someone reads it
    must(!(await yes(l, `This answer was read on another device at once. Did the phone show a new notification for it? ${wait}`)), "An answer that was read elsewhere came to the phone")

    await l.ask("On the phone, sign out of Fenir. If there is a second person, sign in as them. Then lock it and press Enter here.")
    await answer(chat)
    must(!(await yes(l, `Did the phone show anything of ${s.name}'s, or that there is something? ${wait}`)), "Something of the first person's came to a phone they had left")
    l.tell(`That was all. Sign in as ${s.name} on the phone again to go on using it, and turn notifications on once more if you want them.`)
    return `came to the locked phone, also without a way to Fenir, a second one ${alone ? "took the first one's place" : "came while the first one stayed"}, and a tap opened the chat, the saved one too, and counted as read. Hidden, read elsewhere and signed out were kept to`
  })
}

/** `whose`: the account Claude Code says each person is signed in with. */
export async function claudePlans(l: Live, whose: (person: string) => Promise<string | undefined>): Promise<string> {
  const sides = [l.owner, l.other], signedIn = async (s: Side): Promise<boolean> => (await s.api("GET", "/v1/claude")).signedIn
  const ids = await Promise.all(sides.map(async (s) => (await s.api("GET", "/v1/me")).person as string))
  for (const s of sides) needs(await signedIn(s), `${s.name} isn't signed in to their Claude plan yet`)
  const as = [await whose(ids[0]!), await whose(ids[1]!)]
  needs(as[0] && as[1], "Claude Code didn't say whose plan it uses")
  l.tell(`Claude Code says: ${l.owner.name} uses ${as[0]}, ${l.other.name} uses ${as[1]}.`)
  must(as[0] !== as[1], "Both people's chats use the same Claude account")
  needs(await yes(l, "Is that right for both?"), "The plans aren't the ones that were meant")
  const plan = (s: Side) => until(l, 2, `the models of ${s.name}'s plan`, async () => parseModels(await s.api("GET", "/v1/models")).models.find((m) => m.ref.account === "claude" && (!l.model || m.ref.model.includes(l.model))))
  const works = async (s: Side): Promise<void> => {
    const { ref } = await plan(s), mark = word()
    await session(s, ref, async (chat) => {
      await say(s, chat, `Answer with this one word and nothing else: ${mark}`)
      const m = await reply(l, s, chat)
      whole(m, "a Claude plan")
      must(m.text.includes(mark), "A Claude plan answered something else")
    })
  }
  await every(sides.map(works))
  needs(await yes(l, `${l.other.name} is signed out of Claude next, and has to sign in again afterwards to go on with it. All right?`), "Stopped before the sign-out")
  must((await l.other.api("DELETE", "/v1/claude")).signedOut !== false, "Claude Code couldn't sign out")
  must(!(await signedIn(l.other)) && !(await whose(ids[1]!)), "The sign-in is still there after signing out")
  must(await signedIn(l.owner) && (await whose(ids[0]!)) === as[0], "One person's sign-out changed the other's sign-in")
  await works(l.owner)
  return "two people each signed in to their own plan and got answers from it at once. After one signed out, theirs was gone and the other's still answered"
}
