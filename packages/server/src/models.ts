// The models each person can use. Which there are is saved, so nobody waits for
// a provider to see them. Each look at the list brings it up to date beside it.
import { notHeard } from "./looks.ts"
import { EngineError, efforts, type Answer, type Asker, type AskRequest, type Model, type PlanId, type Wait } from "@fenir/engine"
import { planAccounts, type Account, type Choice, type Count, type ModelRef, type Models as Listed, type Offered } from "@fenir/protocol"
import { saveList, savedList, type Accounts } from "./accounts.ts"
import type { Claude } from "./claude.ts"
import { Refused } from "./commands.ts"
import type { Plan } from "./plans.ts"
import type { Known } from "./reader/when.ts"
import { type Shared, type Shares } from "./shares.ts"
import { fingerprint, type Access, type Server } from "./storage.ts"

export interface Models {
  /** What the person of `a` can use, from the lists saved last. */
  list(a: Access): Promise<Omit<Listed, "pins">>
  /** One of them, from the same lists. Undefined if it isn't there, or no list has come yet. */
  find(a: Access, ref: ModelRef): Offered | undefined
  /** What is known of how much it takes and how long its provider keeps what it read. */
  known(a: Access, ref: ModelRef): Known
  /** Whether it can use Fenir's tools, as far as anybody knows. */
  takesTools(a: Access, ref: ModelRef): boolean
  /** Whether it takes pictures. Null if nobody says. */
  sees(a: Access, ref: ModelRef): boolean | null
  /** Whether it is known to take sound, and the owner lets recordings go to models. */
  hears(a: Access, ref: ModelRef): boolean
  /** Throws if the model can't answer the way that was chosen. */
  check(a: Access, choice: Choice): void
  /** One request, for the person of `a`. `id` is the row in `requests`, saved before this is called. What the model can't do any more of what was chosen is left out. `about`: the chat, or the bot if it is about several, so that the provider finds what it has read of that. `beside`: nobody asked for it, so it leaves alone what the owner keeps of a limit. */
  ask(a: Access, choice: Choice, r: Omit<AskRequest, "model" | "effort" | "fast" | "session"> & { id: string; about: string; beside?: boolean }): Promise<Answer | Wait>
  /** Asks an account what one of the person's requests took. Undefined if it has no way to say. */
  looksUp(a: Access, account: string): Asker["lookUp"]
  /** The account was changed, so the next look at the list asks it again. Without `a`: everyone's. */
  again(a: Access | undefined, account: string): void
  /** Whether there is a saved list of this account's models. */
  has(a: Access, account: string): boolean
  /** An account of theirs was changed, so everyone who can use it hears of it, and the next look asks it again. `shared`: it was until now. */
  changed(a: Access, account: string, shared?: boolean): void
  /** What a request came to. Also when it was looked up later. */
  counted(request: string, count: Count | undefined): void
  /** The person signed out of it, so its list goes too. */
  forget(a: Access, account: string): void
  close(): void
}
/** `at`: whose account it is. `from`: the name of who shares it, if it isn't the person's own. `slow`: they don't let others have faster answers. `typed`: an address, whose models nobody has to know. */
type Source = { at: Access; from: string | null; account: string; name: string; models: Asker["models"] | undefined; slow?: boolean; typed?: boolean }
const unusable = "This shared model can't be used right now. Choose another one, or try again later."
class NoTools extends EngineError {
  constructor(status?: number) { super("refused", "This model can't use Fenir's tools, so it didn't answer. Ask again, and it answers without them.", status) }
}
class NoPictures extends EngineError {
  constructor(status?: number) { super("refused", "This model can't see pictures, so it didn't answer. Ask again, and it answers without them.", status) }
}
/** Without what it can't hear. The words of a recording are in the message anyway. */
const silent = (r: AskRequest): AskRequest => ({ ...r, tools: r.tools.filter((t) => t.name !== "hear_recording"), messages: r.messages.map((m) => { if (!("sounds" in m)) return m; const { sounds: _, ...rest } = m; return rest.from === "tool" ? { ...rest, text: notHeard } : rest }) })
/** `problem`: what the last try ended with. */
type Look = { at: number; busy: boolean; problem?: string | undefined }

/** `sounds`: whether recordings may go to models that hear. `standin`: canned answers, for tests and for trying the app without an account. `tell`: says to a person's apps that there is something new. */
export function openModels(server: Server, accounts: Accounts, shares: Shares, own: Record<PlanId, Plan>, claude: Claude, tell: (person?: string) => void, o: { sounds?: () => boolean; standin?: Asker; lookAgainMs?: number } = {}): Models {
  const looks = new Map<string, Look>(), closing = new AbortController()
  const key = (a: Access, account: string) => `${a.space}/${account}`

  const plansOf = Object.entries(own).map(([id, plan]) => ({ account: planAccounts[id as PlanId] as string, plan }))
  /** Undefined if this is another account. */
  const planOf = (account: string): Plan | undefined => plansOf.find((p) => p.account === account)?.plan

  function sources(a: Access): Source[] {
    const plans: Source[] = []
    for (const { account, plan } of plansOf) if (plan.allowed(a) && plan.signedIn(a)) plans.push({ at: a, from: null, account, name: `${plan.name} plan`, models: (signal) => plan.models(a, signal) })
    if (claude.on() && claude.hasFolder(a)) plans.push({ at: a, from: null, account: "claude", name: "Claude plan", models: (signal) => claude.models(a, signal) })
    const all = accounts.list(a), usable = (x: Account) => x.kind === "address" || x.key !== null
    const source = (at: Access, from: string | null, { id, name, kind }: Account, slow = false): Source => ({ at, from, account: id, name, models: accounts.asks(at, id), slow, typed: kind === "address" })
    return [
      ...plans, ...all.filter(usable).map((x) => source(a, null, x)),
      // Their own goes first, should two have the same ID.
      ...shares.others(a).filter((s) => !all.some((x) => x.id === s.account)).flatMap((s) => accounts.list(s.owner).filter((x) => x.id === s.account && usable(x)).map((x) => source(s.owner, s.from, { ...x, name: x.address && x.name === new URL(x.address).host ? `${s.from}'s model` : x.name }, !s.fast))), // without a name of its own it is called by its address, which is the owner's to know
    ]
  }

  /** `atOnce`: also if that was only just done. */
  async function renew({ at: a, account, models }: Source, atOnce = false): Promise<void> {
    const at = key(a, account), before = looks.get(at)
    if (!models || (before && (before.busy || !atOnce && performance.now() - before.at < (o.lookAgainMs ?? 60_000)))) return
    const mine: Look = { at: performance.now(), busy: true, problem: before?.problem }
    looks.set(at, mine)
    let got: Model[] | undefined, problem: string | undefined
    try { got = await models(closing.signal) } catch (e) {
      if (!(e instanceof EngineError || e instanceof Refused || closing.signal.aborted)) console.error(`A list of models failed: ${(e as Error).name}`)
      problem = e instanceof EngineError || e instanceof Refused ? e.message : "Something went wrong on the server."
    }
    if (closing.signal.aborted || looks.get(at) !== mine) return // it was changed or removed meanwhile
    Object.assign(mine, { busy: false, problem })
    const differs = got !== undefined && saveList(server.space(a), account, got)
    if (differs || problem !== before?.problem) tell(shares.of(a, account) ? undefined : a.person)
  }

  /** Undefined if they have it themselves, or nobody shares it with them. */
  const sharedWith = (a: Access, account: string): Shared | undefined => (accounts.has(a, account) ? undefined : shares.others(a).find((x) => x.account === account))

  /** Someone else's account. What is wrong with it is said to nobody but its owner. */
  /** A summary has at most 2,000 tokens, and a model may write some more. */
  const mostWritten = 3000
  async function askShared(a: Access, s: Shared, id: string, r: AskRequest, beside: string | undefined): Promise<Answer | Wait> {
    // The owner shares what is on their list, though the address may have more.
    if (!savedList(server.space(s.owner), s.account)?.some((m) => m.id === r.model)) throw new EngineError("unknown-model", "This model isn't there any more. Choose another one.")
    const { estimate, purpose } = server.space(a).prepare("SELECT estimate, purpose FROM requests WHERE id = ?").get(id) as { estimate: number; purpose: string }
    const { signal, done } = shares.begin(s, a.person, id, beside ? estimate + mostWritten : estimate, beside && `${purpose} ${beside}`)
    const off = Promise.withResolvers<never>()
    signal.addEventListener("abort", () => off.reject(signal.reason), { once: true })
    try {
      // It ends here at once, however long the provider takes to let go, and what still comes is dropped.
      return await Promise.race([off.promise, askAccount(s.owner, s.account, {
        ...r, signal: AbortSignal.any([r.signal, signal]),
        write(text) { if (!signal.aborted) r.write(text) },
        think(text) { if (!signal.aborted) r.think?.(text) },
        calls() { if (!signal.aborted) r.calls?.() },
        heard(h) { if (!signal.aborted) r.heard(h) },
      })])
    } catch (e) {
      r.signal.throwIfAborted()
      if (signal.aborted) throw new EngineError("failed", "This model stopped being shared while this was being written.")
      throw e instanceof EngineError && !(e instanceof NoTools || e instanceof NoPictures) ? new EngineError(e.reason, unusable, e.status, e) : e
    } finally { done() }
  }

  /** Models that refused tools, by account. A new look at the account forgets it, and so does a restart. */
  const toolless = new Set<string>()
  const toollessKey = (a: Access, account: string, model: string) => `${key(a, account)}/${model}`
  const takesTools = (at: Access | undefined, account: string, model: string) => !(at && toolless.has(toollessKey(at, account, model)))
  /** Only an answer that says it in one sentence, not one that mentions tools for another reason, or whose account is named that way: what the provider said comes after its status. */
  function refusesTools(e: EngineError): boolean {
    const said = e.message.split("answered with an error (").at(-1)!
    return e.reason === "refused" && [400, 404, 422].includes(e.status ?? 0)
      && said.split(/\.(?!\d)|\n/).some((x) => /\btools?\b(?!\[|\.\d)|function.?call/i.test(x) && /support|enable-auto-tool-choice/i.test(x) && /\bno\b|\bnot\b|n't|cannot|unsupported|enable-auto-tool-choice/i.test(x))
  }
  /** Models that refused pictures, the same way. */
  const sightless = new Set<string>()
  const seen = (at: Access | undefined, account: string, m: Model | undefined): boolean | null => (at && m && sightless.has(toollessKey(at, account, m.id)) ? false : m?.sees ?? null)
  /** The words for it differ from server to server, and some say it with an error of their own. The model's name says nothing, even if it is "large". */
  const refusesPictures = (e: EngineError, model: string): boolean => [400, 404, 415, 422, 500, 501].includes(e.status ?? 0)
    && e.message.split("answered with an error (").at(-1)!.replace(new RegExp(`(?<![\\w-])${RegExp.escape(model)}(?![\\w-])`, "g"), "this model").split(/\.(?!\d)|\n/).some((x) => /at most 0 image|unknown variant `image/i.test(x) || /\b(images?|image_url|image input|pictures?|vision|multi-?modal)\b/i.test(x) && /support|accept|only text|text.only|not a /i.test(x) && /\bno\b|\bnot\b|n't|cannot|unsupported|only/i.test(x) && !/format|type|size|large|dimension|corrupt|decod/i.test(x))
  /** Models that refused sound, and when. A provider can learn it later, so after a day one is tried again. */
  const deaf = new Map<string, number>(), deafMs = 24 * 3600_000
  const hears = (at: Access | undefined, account: string, m: Model | undefined): boolean => !!m?.hears && !(at && Date.now() - (deaf.get(toollessKey(at, account, m.id)) ?? -Infinity) < deafMs)
  /** A refused request never reached the model, so it goes again without the sound, and the person gets their answer. */
  async function withSound(at: Access, account: string, r: AskRequest, asks: (r: AskRequest) => Promise<Answer | Wait>): Promise<Answer | Wait> {
    try { return await asks(r) } catch (e) {
      if (r.signal.aborted || !(e instanceof EngineError) || e.reason !== "refused" || !r.messages.some((m) => "sounds" in m && m.sounds?.length) || !/\b(audio|input_audio\w*|sounds?|audio_\w+|modalit(y|ies))\b/i.test(e.message.replaceAll(r.model, ""))) throw e
      // That one recording is too large says nothing about the next.
      if (!/too.(large|long|many)|exceed|duration|corrupt|decod/i.test(e.message)) deaf.set(toollessKey(at, account, r.model), Date.now())
      return await asks(silent(r))
    }
  }
  const forgetLacks = (a: Access, account: string) => { for (const all of [toolless, sightless, deaf]) for (const k of all.keys()) if (k.startsWith(`${key(a, account)}/`)) all.delete(k) }
  /** Nobody's list says which models can't use tools, and not all say which can't see, but their answer does. It gets none from then on, and the person decides whether it is asked again. */
  async function askAccount(at: Access, account: string, r: AskRequest): Promise<Answer | Wait> {
    try { return await withSound(at, account, r, (r) => accounts.ask(at, account, r)) } catch (e) {
      if (!(e instanceof EngineError)) throw e
      const blind = r.messages.some((m) => "pictures" in m && m.pictures?.length) && refusesPictures(e, r.model)
      if (!blind && !(r.tools.length && refusesTools(e))) throw e
      const lacks = blind ? sightless : toolless
      lacks.add(toollessKey(at, account, r.model))
      tell(shares.of(at, account) ? undefined : at.person)
      throw blind ? new NoPictures(e.status) : new NoTools(e.status)
    }
  }

  let canned: Model[] | undefined
  void o.standin?.models(closing.signal).then((all) => { canned = all })

  /** What nobody says of a model at an address may only be unknown. The lists of a key or a plan leave it out where there is nothing to choose. */
  const guessed = (s: Pick<Source, "typed">, m: Model) => !!s.typed && !m.efforts
  const offered = (s: Pick<Source, "account" | "name" | "from" | "slow" | "typed"> & { at?: Access }, m: Model): Offered => ({
    ref: { account: s.account, model: m.id }, name: m.name, accountName: s.name, from: s.from, context: m.context ?? null, efforts: guessed(s, m) ? [...efforts] : m.efforts ?? [], guessed: guessed(s, m), effort: m.effort ?? null, fast: s.slow ? null : m.fast ?? null, tools: takesTools(s.at, s.account, m.id), sees: seen(s.at, s.account, m),
  })
  const standing = { account: "stand-in", name: "Stand-in", from: null }

  function find(a: Access, ref: ModelRef): { s: Source | undefined; m: Model } | undefined {
    const s = ref.account === "stand-in" ? undefined : sources(a).find((s) => s.account === ref.account)
    const m = (ref.account === "stand-in" ? canned : s && savedList(server.space(s.at), s.account))?.find((m) => m.id === ref.model)
    return m && { s, m }
  }

  return {
    find(a, ref) {
      const found = find(a, ref)
      return found && offered(found.s ?? standing, found.m)
    },
    known(a, ref) {
      const m = find(a, ref)?.m
      return { context: m?.context, cache: m?.cache }
    },
    takesTools: (a, ref) => takesTools(sharedWith(a, ref.account)?.owner ?? a, ref.account, ref.model),
    sees(a, ref) { const found = find(a, ref); return seen(found?.s?.at, ref.account, found?.m) },
    hears(a, ref) { if (!(o.sounds?.() ?? false)) return false; const found = find(a, ref); return hears(found?.s?.at ?? a, ref.account, found?.m) },
    check(a, choice) {
      if (!choice.effort && !choice.fast) return
      const m = this.find(a, choice), name = m?.name ?? "This model"
      if (choice.effort && !m?.efforts.includes(choice.effort)) throw new Refused(`${name} doesn't have this effort. Choose another one.`)
      if (choice.fast && !m?.fast) throw new Refused(`${name} can't be used in fast mode.`)
    },
    async list(a) {
      const all: Omit<Listed, "pins"> = { models: [], problems: [], loading: [] }
      if (o.standin) all.models.push(...(await o.standin.models(closing.signal)).map((m) => offered(standing, m)))
      for (const s of sources(a)) {
        const saved = savedList(server.space(s.at), s.account), why = looks.get(key(s.at, s.account))?.problem
        if (saved) all.models.push(...saved.map((m) => offered(s, m)))
        if (why !== undefined) all.problems.push({ account: s.account, why: s.from === null ? why : unusable })
        else if (!saved) all.loading.push(s.account)
        void renew(s).catch((e: Error) => console.error(`A list of models couldn't be saved: ${e.name}`))
      }
      return all
    },
    async ask(a, ref, { id, about, beside = false, ...r }) {
      const m = this.find(a, ref), effort = ref.effort && m?.efforts.includes(ref.effort) ? ref.effort : undefined, fast = ref.fast && m?.fast ? true : undefined
      const request: AskRequest = { ...r, model: ref.model, session: fingerprint(`${a.space}/${about}`).slice(0, 32), // it says nothing of the person or the chat
        ...(effort ? { effort } : {}), ...(m?.effort ? { usual: m.effort } : {}), ...(fast ? { fast } : {}) }
      try {
        const plan = planOf(ref.account)
        if (plan) return await plan.ask(a, silent(request))
        if (ref.account === "claude") return await claude.ask(a, silent(request))
        if (ref.account === "stand-in" && o.standin) return await withSound(a, "stand-in", request, (r) => o.standin!.ask(r))
        const s = sharedWith(a, ref.account)
        return await (s ? askShared(a, s, id, request, beside ? about : undefined) : askAccount(a, ref.account, request))
      } catch (e) {
        // Perhaps the model lost what was chosen, or what it did by itself. Then the next message goes without it.
        const s = (effort || fast || m?.effort) && e instanceof EngineError && e.reason === "refused" ? sources(a).find((s) => s.account === ref.account) : undefined
        if (s) void renew(s, true).catch((e: Error) => console.error(`A list of models couldn't be saved: ${e.name}`))
        // Nobody says which efforts it has, so that may be all that was wrong.
        if (!effort || !m?.guessed || !(e instanceof EngineError) || e instanceof NoTools || e instanceof NoPictures || ![400, 422].includes(e.status ?? 0)) throw e
        throw new EngineError(e.reason, `${m.from === null ? e.message.replace(/(?<![.!?…])$/, ".") : "This shared model didn't answer."} Perhaps ${m.name} doesn't have the effort that was chosen. Choose another one, or use its default.`, e.status)
      }
    },
    has: (a, account) => savedList(server.space(a), account) !== undefined,
    changed(a, account, shared = shares.of(a, account) !== null) {
      looks.delete(key(a, account))
      forgetLacks(a, account)
      tell(shared ? undefined : a.person)
    },
    counted: (request, count) => shares.counted(request, count),
    looksUp: (a, account) => (planOf(account) ? undefined : account === "stand-in" ? o.standin?.lookUp : accounts.looksUp(sharedWith(a, account)?.owner ?? a, account)),
    again(a, account) {
      if (a) looks.delete(key(a, account))
      else for (const at of looks.keys()) if (at.endsWith(`/${account}`)) looks.delete(at)
    },
    forget(a, account) {
      looks.delete(key(a, account))
      server.space(a).prepare("DELETE FROM lists WHERE account = ?").run(account)
    },
    close: () => closing.abort(),
  }
}
