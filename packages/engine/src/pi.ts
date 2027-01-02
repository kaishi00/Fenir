// The only file that knows the model library, Pi's `pi-ai`.
import {
  createModels, createProvider, getSupportedThinkingLevels, type Api, type AssistantMessage, type AuthEvent, type Context, type Credential, type CredentialStore, type Models, type Model as PiModel, type Provider as PiProvider,
  type SimpleStreamOptions, type ToolCall as PiToolCall,
} from "@earendil-works/pi-ai"
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy"
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy"
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic"
import { googleProvider } from "@earendil-works/pi-ai/providers/google"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter"
import { xaiProvider } from "@earendil-works/pi-ai/providers/xai"
import { signInWithCode, type Device } from "./device.ts"
import { cacheWord, effortOf, effortsOf, guarded, listed, lookedUp, looksUp, passing, retryAt, said, distrustedIn, unreachedIn, whyIn, type Endpoint, type Provider } from "./providers.ts"
import { efforts, EngineError, type Answer, type Asker, type AskRequest, type Effort, type Engine, type Message, type Model, type Picture, type PlanId, type SignIns, type Sound, type Tokens, type ToolCall, type Wait } from "./types.ts"

export * from "./loop.ts"
export { passing, providerIds, providers, styles, tidyAddress, type Endpoint, type Provider, type Style } from "./providers.ts"
export * from "./types.ts"

/** `device`: how one signs in with a code, where the library's own way isn't used. `offered`: the models in what the plan's own list says. `known` is what the library knows of one. */
type Plan = { provider: string; name: string; issuer: string; device?: Omit<Device, "name">; sells: () => PiProvider; offered(list: any, known: (id: string) => PiModel<Api> | undefined): Model[] }
const plans: Record<PlanId, Plan> = {
  chatgpt: {
    provider: "openai", name: "ChatGPT", issuer: "https://auth.openai.com", sells: openaiProvider,
    offered(list, find) {
      type Offered = { slug: string; display_name?: string; visibility: string; supported_reasoning_levels?: { effort: string }[]; default_reasoning_level?: string; additional_speed_tiers?: string[]; service_tiers?: { id: string }[] }
      return (list as { models: Offered[] }).models.flatMap((m) => {
        const fastTier = [...(m.additional_speed_tiers ?? []), ...(m.service_tiers ?? []).map((s) => s.id)].some((s) => s === "fast" || s === faster)
        const known = m.visibility === "list" ? find(m.slug) : undefined, levels = m.supported_reasoning_levels, effort = effortOf(m.default_reasoning_level)
        if (!known) return []
        const { fast, ...choice } = choices(known, { ...(levels ? { efforts: effortsOf(levels.map((l) => l.effort)) } : {}), ...(effort ? { effort } : {}), ...(fastTier ? { fast: { costs: "plan" } } : {}) })
        return [{ id: m.slug, name: m.display_name ?? m.slug, context: known.contextWindow, ...seesOf(known), ...cacheOf(known), ...choice, ...(fast?.costs === "plan" ? { fast } : {}) }]
      })
    },
  },
  // This signs in, as the library does, with the public client of xAI's own Grok Build, as the assistants that xAI names do: https://grok.com/news/grok-openclaw
  grok: {
    provider: "xai", name: "Grok", issuer: "https://auth.x.ai",
    device: { codeAt: "https://auth.x.ai/oauth2/device/code", tokenAt: "https://auth.x.ai/oauth2/token", client: "b1a00492-073a-47ea-816f-4c329264a828", scope: "openid profile email offline_access grok-cli:access api:access" },
    sells: xaiProvider,
    // It also lists models that only draw or speak, which the library leaves out.
    offered: (list, find) => (list as { data: { id: string }[] }).data.flatMap(({ id }) => { const m = find(id); return m ? [{ id, name: m.name, context: m.contextWindow, ...seesOf(m), ...cacheOf(m), ...choices(m, {}) }] : [] }),
  },
}

/** A model's own name, which OpenRouter puts its maker in front of. */
const bare = (id: string) => id.replace(/^(openai|anthropic)\//, "")
/**
 * What each Claude does when nobody chooses, as read on 2026-12-30. Those before 5 don't think then. Undefined for one that came later.
 * https://platform.claude.com/docs/en/build-with-claude/effort and .../thinking/reference/configuration
 */
function claudeEffort(id: string): Effort | undefined {
  if (/^claude-[a-z]+-4[-.]/.test(bare(id))) return "off"
  if (/^claude-(opus-5[-.][56]|sonnet-5[-.]6|haiku-5[-.]5)$/.test(bare(id))) return "medium"
  return /^claude-((fable|mythos)-5([-.][12])?|opus-5|sonnet-5([-.]5)?)$/.test(bare(id)) ? "high" : undefined
}
/**
 * How many times the price a faster answer costs. No list of models says it, so it is from what each sells, as read on 2026-12-30:
 * https://developers.openai.com/api/docs/pricing, https://platform.claude.com/docs/en/build-with-claude/fast-mode and, for
 * each model on OpenRouter, https://openrouter.ai/api/v1/models/openai/gpt-6.3-astra/endpoints. Google sells only a place at the front of its queue.
 */
const fastPrices: Partial<Record<string, [RegExp, number][]>> = {
  openai: [
    [/^gpt-(5\.[12]|5\.3-codex|5\.4(-mini)?|5\.6-(luna|sol|terra)|(6-(astra|luna|sol)|6\.1-(sol|terra)|6\.2-(astra|sol)|6\.3-astra)(-healthcare)?)$/, 2],
    [/^gpt-5\.5$/, 2.5], [/^gpt-4\.1(-mini)?$/, 1.75], [/^gpt-4o(-mini)?$/, 1.7],
  ],
  anthropic: [[/^claude-(fable-5-2|mythos-5-2|opus-5-5)$/, 2]],
  openrouter: [
    [/^openai\/gpt-(5\.[12]|5\.3-codex|5\.4(-mini)?|(5\.6-(luna|sol|terra)|6-(astra|luna|sol)|6\.1-(sol|terra)|6\.2-(astra|sol))(-pro)?|6\.3-astra)$/, 2],
    [/^openai\/gpt-5\.5$/, 2.5], [/^anthropic\/claude-(fable-5\.2|opus-5(\.5)?)$/, 2],
  ],
}

/** What the library can ask of a model. Where it has no word of its own for "minimal", that would do the same as "low". */
const levels = (model: PiModel<Api>): Effort[] => getSupportedThinkingLevels(model).filter((e) => e !== "minimal" || typeof model.thinkingLevelMap?.minimal === "string")
/** One alone is no choice. */
const several = (all: Effort[]) => (all.length > 1 ? all : [])

/** What can be chosen for a model: what the library can ask for, less what the provider's list leaves out. */
function choices(model: PiModel<Api>, listed: Pick<Model, "efforts" | "effort" | "fast">): Pick<Model, "efforts" | "effort" | "fast"> {
  const claude = model.api === "anthropic-messages"
  // The first Claudes think by a budget instead, which Anthropic's list doesn't count as an effort.
  const said = claude && !(model.compat as { forceAdaptiveThinking?: boolean } | undefined)?.forceAdaptiveThinking ? undefined : listed.efforts
  const all = levels(model).filter((e) => said?.includes(e) ?? true)
  const own = listed.effort ?? (claude ? claudeEffort(model.id) : undefined), order = (e: Effort) => efforts.indexOf(e), times = fastPrices[model.provider]?.find(([ids]) => ids.test(model.id))?.[1]
  const fast = listed.fast ?? (times && { costs: "price" as const, times })
  // Fenir tells a Claude model what it does by itself, so one that lost that gets the next it has.
  const effort = !own || all.includes(own) ? own : claude ? all.find((e) => order(e) > order(own)) ?? all.at(-1) : undefined
  return { efforts: several(all), ...(effort ? { effort } : {}), ...(fast ? { fast } : {}) }
}

/** The library doesn't say it for OpenAI. From GPT-5.5 on it is about half an hour, and before that at least 5 minutes, as read on 2026-12-31: https://developers.openai.com/api/docs/guides/prompt-caching */
function openaiKeeps({ id, provider, compat }: PiModel<Api>): number | undefined {
  if (provider !== "openai") return undefined // others sell its models too, and say nothing of this
  return id.startsWith("gpt-5.5") || (compat as { supportsExplicitPromptCacheMode?: boolean } | undefined)?.supportsExplicitPromptCacheMode ? 30 * 60 : 5 * 60
}
/** What the library knows of how long the provider keeps what it read, for the retention that a request asks for when it names none. */
function cacheOf(m: PiModel<Api>): Pick<Model, "cache"> {
  const { promptCache, cost } = m, seconds = promptCache?.short ?? openaiKeeps(m)
  return seconds && cost.cacheRead > 0 && cost.cacheRead < cost.input ? { cache: { seconds, cost: cost.cacheRead / cost.input } } : {}
}

const seesOf = (m: PiModel<Api>): Pick<Model, "sees"> => ({ sees: m.input.includes("image") })
/** The library doesn't say it, and neither do the lists of OpenAI and Google, so it is as read on 2027-01-01: https://developers.openai.com/api/docs/guides/audio-understanding and https://ai.google.dev/gemini-api/docs/audio. OpenRouter's list says it. */
const hearing: Partial<Record<string, RegExp>> = { openai: /^gpt-6\.3-astra$/, google: /^gemini-(?!.*(image|tts|live|embedding|computer-use))/ }
const hearsOf = (m: PiModel<Api>, listed?: Pick<Model, "hears">): Pick<Model, "hears"> => (listed?.hears || hearing[m.provider]?.test(m.id) ? { hears: true } : {})

/** One person's plan. */
export function openPlanEngine(id: PlanId, signIns: SignIns): Engine {
  const plan = plans[id], { provider, name } = plan
  const parse = (s: string | undefined) => (s === undefined ? undefined : (JSON.parse(s) as Credential))
  const credentials: CredentialStore = {
    read: async (id) => parse(await signIns.read(id)),
    list: async () => (await signIns.saved()).map((providerId) => ({ providerId, type: "oauth" })),
    modify: async (id, f, o) => parse(await signIns.change(id, async (now) => {
      const next = await f(parse(now))
      return next && JSON.stringify(next)
    }, o?.signal)),
    delete: async (id) => { await signIns.remove(id) },
  }
  const models = createModels({
    credentials,
    // Without this, a request with no sign-in would use a key from the server's environment.
    authContext: { env: async () => undefined, fileExists: async () => false },
    identity: { userAgent: { custom: "fenir" } },
  })
  models.setProvider(plan.sells())

  /** Renews the token if it is about to end. A renewal that has started isn't cut off by `signal`. */
  async function token(signal: AbortSignal): Promise<string> {
    try {
      const found = (await models.getAuth(provider, { signal }))?.auth.apiKey
      if (found) return found
    } catch (e) {
      signal.throwIfAborted()
      const status = statusOf((e as Error).cause)
      if (status === 400 || status === 401) throw new EngineError("sign-in-ended", `${name} ended this sign-in. Sign in again.`)
      throw new EngineError("refused", `The ${name} sign-in couldn't be renewed${status ? ` (${status})` : ""}. Try again later.`, undefined, { passes: true })
    }
    throw new EngineError("not-signed-in", `Not signed in to ${name}.`)
  }

  return {
    // Pi lists every model that is sold. A plan offers only some of them, and its provider says which. None hears with a ChatGPT plan: https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations, as read on 2027-01-02
    async models(signal) {
      const secret = await token(signal)
      const failed = (why: string) => new EngineError("failed", `${name} didn't say which models the plan offers${why}. Try again later.`)
      try {
        const r = await fetch(`${models.getProvider(provider)!.baseUrl}/models`, {
          headers: { authorization: `Bearer ${secret}`, "user-agent": "fenir" }, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        })
        if (!r.ok) throw failed(` (${r.status})`)
        return plan.offered(await r.json(), (id) => models.getModel(provider, id))
      } catch (e) {
        signal.throwIfAborted()
        throw e instanceof EngineError ? e : failed("")
      }
    },

    async ask(r) {
      const model = models.getModel(provider, r.model)
      if (!model) throw new EngineError("unknown-model", `There is no model called ${r.model}.`)
      const secret = await token(r.signal)
      let status = 0, until: number | undefined
      const cached = cacheWord(), hear: typeof fetch = async (...given) => {
        const res = await fetch(...given)
        return res.body ? new Response(res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(part, c) { cached.read(part); c.enqueue(part) } })), res) : res
      }
      const m = await run(models, model, r, cached.said, { fetch: hear, onResponse: (res) => { status = res.status; until = retryAt(res.headers["retry-after"]) }, onPayload: ({ max_output_tokens: _, ...given }) => given }) // the library counts what is left of the room, which would change with each request, and an answer needs no length here
      if (m.stopReason !== "error" && m.stopReason !== "aborted") return answer(m, cached.said())
      const problem = m.errorMessage ?? "The model stopped without saying why."
      if (problem.includes("model_not_found")) throw new EngineError("unknown-model", `Your ${name} plan doesn't offer ${r.model}. Choose another model.`)
      const later = wait(problem)
      return later ? { ...later, ...(until === undefined ? {} : { until }) } : fail(plain(name, problem).replaceAll(secret, "[token]"), status ? status >= 400 && status < 500 : unreachedIn(problem), { passes: status ? status < 400 || passing(status) : !distrustedIn(problem), until }) // once it has answered, what it says about a connection isn't about ours
    },

    async signIn(s) {
      if (plan.device) {
        const given = await signInWithCode({ name, ...plan.device }, s.signal, s.open, s.withinMs)
        await credentials.modify(provider, async () => { s.signal.throwIfAborted(); return { type: "oauth", ...given } }, { signal: s.signal })
        return
      }
      try {
        await models.login(provider, "oauth", {
          signal: s.signal,
          notify: (e: AuthEvent) => { if (e.type === "auth_url") s.open(e.url) },
          prompt: (p) => {
            if (p.type !== "manual_code") throw new Error("Unexpected question during sign-in")
            const { promise, resolve, reject } = Promise.withResolvers<string>()
            p.signal?.addEventListener("abort", () => reject(new Error("No longer needed")), { once: true })
            s.pasted.then(resolve, reject)
            return promise
          },
        }, { agentName: "Fenir", getDeviceId: () => s.host })
      } catch (e) {
        s.signal.throwIfAborted()
        throw signInProblem(name, e as Error)
      }
    },

    async signOut() {
      const removed = await signIns.remove(provider)
      if (removed === null) return { revoked: false }
      const c = parse(removed)
      return { revoked: c?.type === "oauth" ? await revoke(plan, c) : true }
    },
  }
}

const sellers: Record<Provider, () => PiProvider> = { openai: openaiProvider, anthropic: anthropicProvider, google: googleProvider, openrouter: openrouterProvider }
const none = { env: async () => undefined, fileExists: async () => false }
const identity = { userAgent: { custom: "fenir" } }

/** Every model of the library, by where it is sold. It is read once, when the first address of someone's own is used. */
let sold: Promise<Map<string | undefined, PiModel<Api>[]>> | undefined
/** What the library knows of a model at an address of someone's own, which can be one that it knows, such as Z.ai's. */
async function knownAt(to: Endpoint, id: string): Promise<PiModel<Api> | undefined> {
  sold ??= import("@earendil-works/pi-ai/providers/all").then(({ builtinProviders }) => Map.groupBy(builtinProviders().flatMap((p) => p.getModels()), (m) => URL.parse(m.baseUrl)?.host))
    // Then nobody says what a model there can do, and the next time it is tried again.
    .catch((e: Error) => { sold = undefined; console.error(`The library's list of models can't be read: ${e.name}`); return new Map<string | undefined, PiModel<Api>[]>() })
  const all = (await sold).get(new URL(to.address).host)?.filter((m) => m.id === id), api = apiOf(to)
  return all?.find((m) => m.api === api) ?? all?.[0]
}
const apiOf = (to: Endpoint) => (to.style === "openai" ? "openai-completions" : "anthropic-messages")
/** What can be chosen for one of those. Some can only be told to think or not, and some not even that. */
function choicesAt(to: Endpoint, m: PiModel<Api>): Effort[] {
  const { supportsReasoningEffort: steps, thinkingFormat: way } = (m.api === "openai-completions" && m.api === apiOf(to) ? m.compat ?? {} : {}) as { supportsReasoningEffort?: boolean; thinkingFormat?: string }
  return several(levels(m).filter((e) => steps !== false || way !== undefined && (e === "off" || e === "high")))
}
/** Every effort, in the words that most have for it. */
const words = Object.fromEntries(efforts.map((e) => [e, e === "off" ? "none" : e])) as Record<Effort, string>
/** The words for one that the library knows. What it says of another format doesn't count, and where it would leave one out, nobody would hear of it. */
const wordsOf = (m: PiModel<Api>, same: boolean) => Object.fromEntries(efforts.map((e) => [e, levels(m).includes(e) ? (same && m.thinkingLevelMap?.[e]) || words[e] : null]))

/** How a provider that the library knows is told what to keep, and where it is. Another one is told nothing. */
function cachesBy({ compat }: PiModel<Api>): object {
  const { cacheControlFormat, sendSessionAffinityHeaders, sessionAffinityFormat, promptCacheKeyMode } = (compat ?? {}) as Record<string, unknown>
  return Object.fromEntries(Object.entries({ cacheControlFormat, sendSessionAffinityHeaders, sessionAffinityFormat, promptCacheKeyMode }).filter(([, v]) => v !== undefined))
}

/** An address of someone's own. Most often the library knows nothing about its models. */
async function atAddress(to: Endpoint, { model: id, effort }: AskRequest): Promise<{ models: Models; model: PiModel<Api> }> {
  const models = createModels({ authContext: none, identity }), openai = to.style === "openai", api = apiOf(to), found = await knownAt(to, id), known = effort ? found : undefined, same = known?.api === api, way = same ? known?.compat : undefined, caches = found?.api === api ? cachesBy(found) : {}
  const model: PiModel<Api> = {
    id, name: id, api, provider: to.id, baseUrl: to.address, input: ["text", "image"], // whoever asks knows whether to send one
    // Nothing is said of thinking until someone chooses, so it does what it does by itself.
    reasoning: !!effort && (known?.reasoning ?? true), thinkingLevelMap: known ? wordsOf(known, same) : words,
    // Anthropic's format has to say how long an answer may get, and older models take no more than this. Thinking counts too, and those that do it take more.
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 0, maxTokens: known?.maxTokens ?? (effort && effort !== "off" ? 32_000 : 8192),
    compat: openai ? { supportsReasoningEffort: true, ...way, supportsStore: new URL(to.address).host === "api.openai.com", supportsDeveloperRole: false, ...caches } // a small server may refuse what it doesn't know
      : same ? { ...way } : { forceAdaptiveThinking: true, ...caches },
  }
  models.setProvider(createProvider<Api>({
    id: to.id, baseUrl: to.address, models: [model], api: openai ? openAICompletionsApi() : anthropicMessagesApi(),
    // The library insists on a key. Without one, `guarded` takes it out again.
    auth: { apiKey: { name: "Key", resolve: async () => ({ auth: { apiKey: to.key ?? "none" } }) } },
  }))
  return { models, model }
}

/** A provider with a key. The library knows its models, and nothing is asked of one it doesn't know. */
function withKey(to: Endpoint, provider: Provider): { models: Models; find(id: string): PiModel<Api> | undefined } {
  const saved: Credential = { type: "api_key", key: to.key! }
  const models = createModels({
    authContext: none, identity,
    credentials: { read: async () => saved, list: async () => [{ providerId: provider, type: "api_key" }], modify: async () => saved, delete: async () => {} },
  })
  models.setProvider(sellers[provider]())
  return {
    models,
    find(id) {
      const m = models.getModel(provider, id)
      return m && { ...m, baseUrl: m.api === "anthropic-messages" ? to.address.replace(/\/v1$/, "") : to.address }
    },
  }
}

/** An address of someone's own, or a provider with a key. `knows`: what can be chosen for models of an address and how much fits into them, as far as the library says. Nobody is asked for that. */
export function openEndpoint(to: Endpoint, o: { quietMs?: number; listMs?: number } = {}): Asker & { knows(all: Model[]): Promise<Model[]> } {
  const knows = (all: Model[]) => Promise.all(all.map(async (m) => { const known = await knownAt(to, m.id); return known ? { ...m, context: Math.min(m.context ?? Infinity, known.contextWindow), ...seesOf(known), ...cacheOf(known), efforts: choicesAt(to, known) } : m }))
  return {
    knows,
    async models(signal) {
      const all = await listed(to, signal, o.listMs)
      if (!to.provider) return knows(all)
      const { find } = withKey(to, to.provider)
      return all.flatMap((m) => { const known = find(m.id); return known ? [{ id: m.id, name: m.name === m.id ? known.name : m.name, context: Math.min(m.context ?? Infinity, known.contextWindow), ...seesOf(known), ...hearsOf(known, m), ...cacheOf(known), ...choices(known, m) }] : [] })
    },
    ...(looksUp(to) ? { lookUp: (id: string, signal: AbortSignal) => lookedUp(to, id, signal) } : {}),
    async ask(r) {
      const { fetch, found, saidCached } = guarded(to, o.quietMs ?? (["xhigh", "max"].includes(r.effort ?? r.usual ?? "") ? 15 * 60_000 : undefined)) // it can think for long before its first word
      const seller = to.provider && withKey(to, to.provider), { models, model } = seller ? { models: seller.models, model: seller.find(r.model) } : await atAddress(to, r)
      if (!model) throw new EngineError("unknown-model", `${to.name} has no model called ${r.model}. Choose another one.`)
      const m = await run(models, model, r, saidCached, {
        fetch, disableContinuation: true, // nothing of a chat stays with the provider
        onPayload(given) {
          if (to.provider === "openai") return { ...given, service_tier: "default" } // or a project that is set to fast mode would use it, and pay for it, though nobody chose it here
          const { max_tokens: _, max_completion_tokens: __, ...rest } = given
          return to.style === "openai" ? rest : given
        },
      })
      if (m.stopReason !== "error" && m.stopReason !== "aborted") return answer(m, saidCached())
      const problem = m.errorMessage ?? ""
      throw found() ?? new EngineError("failed", /ended (without|before)/.test(problem) ? `${to.name} ended the connection before the answer was finished.` : said(to, undefined, problem), undefined, { passes: true })
    },
  }
}

/** OpenAI's and OpenRouter's word for fast mode. */
const faster = "priority"
/** The library's request, with what it can't be told. When nobody chose an effort it asks for none at all, and then the model wouldn't do what it does by itself. */
function request(model: PiModel<Api>, r: AskRequest, said: Record<string, any>): object {
  const given = r.messages.some((m) => "sounds" in m && m.sounds?.length) ? withSounds(said) : said
  const now = r.answerNow && r.tools.length > 0
  if (model.api === "anthropic-messages") return { ...given, ...(now ? { tool_choice: { type: "none" } } : {}), ...(r.fast ? { speed: "fast" } : {}) }
  if (model.api === "google-generative-ai") {
    const { thinkingConfig, ...config } = given.config ?? {}
    return { ...given, config: { ...config, ...(now ? { toolConfig: { functionCallingConfig: { mode: "NONE" } } } : {}), ...(r.effort && thinkingConfig ? { thinkingConfig } : {}) } }
  }
  const { reasoning, ...rest } = given
  return {
    ...rest, ...(now ? { tool_choice: "none" } : {}), ...(r.effort && reasoning ? { reasoning: model.api === "openai-responses" ? { effort: reasoning.effort } : reasoning } : {}), ...(r.fast ? { service_tier: faster } : {}),
    // Some models of OpenAI's always reason, and OpenAI keeps nothing for us. Without this, the next request would name reasoning that nobody has any more.
    ...(model.api === "openai-responses" && model.reasoning ? { include: ["reasoning.encrypted_content"] } : {}),
  }
}

const mp3 = "audio/mpeg", asPicture = `data:${mp3};base64,`
/** The library has no word for sound, so it gets it as a picture of that type. Here each becomes what its provider calls it. Google takes both in the same way, but sound not in what a tool gave. */
function withSounds(given: Record<string, any>): Record<string, any> {
  const part = (p: any): any => {
    if (p?.type === "input_image" && p.image_url?.startsWith?.(asPicture)) { const { detail: _, image_url, ...rest } = p; return { ...rest, type: "input_audio", audio_url: image_url } }
    if (p?.type === "image_url" && p.image_url?.url?.startsWith?.(asPicture)) { const { image_url, ...rest } = p; return { ...rest, type: "input_audio", input_audio: { data: image_url.url.slice(asPicture.length), format: "mp3" } } }
    return p
  }
  const parts = (all: any): any => {
    if (!Array.isArray(all)) return all
    const now = all.map(part)
    // The library's own line before what tools gave.
    return now.some((p, i) => p !== all[i]) ? now.map((p) => (p.text === "Attached image(s) from tool result:" ? { ...p, text: "From the tool result:" } : p)) : all
  }
  const message = (m: any) => ({ ...m, ...(m.content === undefined ? {} : { content: parts(m.content) }), ...(Array.isArray(m.output) ? { output: parts(m.output) } : {}) })
  const isSound = (p: any) => p.inlineData?.mimeType === mp3
  const content = (c: any): any[] => {
    const heard = (c.parts ?? []).flatMap((p: any) => p.functionResponse?.parts?.filter(isSound) ?? [])
    if (!heard.length) return [c]
    return [{ ...c, parts: c.parts.map((p: any) => { if (!p.functionResponse?.parts) return p; const { parts: all, ...rest } = p.functionResponse, left = all.filter((x: any) => !isSound(x)); return { ...p, functionResponse: { ...rest, ...(left.length ? { parts: left } : {}) } } }) }, { role: "user", parts: [{ text: "From the tool result:" }, ...heard] }]
  }
  return { ...given, ...(Array.isArray(given.input) ? { input: given.input.map(message) } : {}), ...(Array.isArray(given.messages) ? { messages: given.messages.map(message) } : {}), ...(Array.isArray(given.contents) ? { contents: given.contents.flatMap(content) } : {}) }
}

/** One request, and what became of it. */
async function run(models: Models, its: PiModel<Api>, r: AskRequest, saidCached: () => boolean, { onPayload, ...o }: Omit<SimpleStreamOptions, "onPayload"> & { onPayload?: (given: Record<string, any>) => Record<string, any> }): Promise<AssistantMessage> {
  const model: PiModel<Api> = r.messages.some((m) => "sounds" in m && m.sounds?.length) ? { ...its, input: ["text", "image"] } : its // some hear and don't see, and then the library would leave it out
  const effort = r.effort ?? (model.api === "anthropic-messages" && model.reasoning ? r.usual ?? claudeEffort(model.id) : undefined) // Anthropic's models are told in every message
  const stream = models.streamSimple(model, await context(r, model), {
    ...o, ...(effort && effort !== "off" ? { reasoning: effort } : {}), signal: r.signal, maxRetries: 0, ...(r.session ? { sessionId: r.session } : {}),
    onPayload: (x) => { const given = x as Record<string, any>; return request(model, r, onPayload?.(given) ?? given) },
  }), tell = listener(r, saidCached)
  let thought = false
  for await (const e of stream) {
    tell(e.type === "done" ? e.message : e.type === "error" ? e.error : e.partial)
    if (e.type === "text_delta") r.write(e.delta)
    if (e.type === "toolcall_start") r.calls?.()
    if (e.type === "thinking_start") r.think?.(thought ? "\n\n" : "")
    if (e.type === "thinking_delta" && e.delta) { thought = true; r.think?.(e.delta) }
  }
  const m = await stream.result()
  r.signal.throwIfAborted()
  return m
}

function fail(problem: string, refused: boolean, later: { passes: boolean; until: number | undefined }): never {
  throw new EngineError(refused ? "refused" : "failed", problem, undefined, later)
}

/** What a plan's provider said went wrong, without the JSON it came in. */
function plain(name: string, problem: string): string {
  const why = whyIn(problem)
  return why === undefined ? problem : `${name} answered with an error: ${why}`
}

function wait(problem: string): Wait | undefined {
  if (problem.includes("subscription_sharing_usage_limit_exceeded")) return { wait: "plan-limit" }
  if (/subscription_sharing_(usage|user)_unavailable/.test(problem)) return { wait: "plan-unavailable" }
  // xAI says the same when the plan is used up and when there is none.
  if (/personal-team-blocked:spending-limit|run out of credits or need a Grok subscription/.test(problem)) return { wait: "grok-limit" }
  return undefined
}

const statusOf = (e: unknown) => Number(/ failed \((?:HTTP )?(\d{3})\)/.exec((e as Error | undefined)?.message ?? "")?.[1]) || undefined

/** Pi's messages can hold the whole answer of the sign-in service, so only what is known to be safe goes on. */
function signInProblem(name: string, e: Error): EngineError {
  if (e.message.includes("is in use")) return new EngineError("port-busy", "Another program on the server is using port 1455, which a ChatGPT sign-in needs.")
  const status = statusOf(e)
  const refused = /authorization failed: ([a-z_]{1,40})$/.exec(e.message)?.[1]
  const why = refused ? `${name} refused it (${refused})`
    : status ? `${name} answered with an error (${status})`
    : /callback URL|state|authorization code|client ID/.test(e.message) ? "that isn't the address this sign-in ended at"
    : `${name} couldn't be reached or gave an unexpected answer`
  return new EngineError("sign-in-failed", `The sign-in didn't work: ${why}. Start again.`)
}

async function revoke({ issuer, device }: Plan, c: Extract<Credential, { type: "oauth" }>): Promise<boolean> {
  try {
    const signal = AbortSignal.timeout(15_000)
    const found = await fetch(`${issuer}/.well-known/openid-configuration`, { signal })
    const { revocation_endpoint: at } = (await found.json()) as { revocation_endpoint: string }
    // The token goes to the service that made it and nowhere else.
    if (new URL(at).origin !== issuer) return false
    const body = new URLSearchParams({ token: c.refresh, token_type_hint: "refresh_token", client_id: device?.client ?? String(c.clientId) })
    return (await fetch(at, { method: "POST", body, signal, redirect: "error" })).ok
  } catch {
    return false
  }
}

/** The library starts each count at 0 and leaves it there when the provider says nothing. `saidCached`: whether it said how much was cached, which can be none. */
function counted({ usage: u }: AssistantMessage, saidCached: boolean): Partial<Tokens> | undefined {
  // Pi counts cached tokens apart from the rest of the input.
  const input = u.input + u.cacheRead + u.cacheWrite
  if (!input && !u.output) return undefined
  return { ...(input ? { input } : {}), ...(u.cacheRead || (input && saidCached) ? { cached: u.cacheRead } : {}), ...(u.output ? { output: u.output } : {}), ...(u.reasoning ? { thought: u.reasoning } : {}) } // it also says 0 when it wasn't told
}

/** Passes on the id and the counts whenever they change. */
function listener(r: AskRequest, saidCached: () => boolean): (m: AssistantMessage) => void {
  let last = "{}"
  return (m) => {
    const tokens = counted(m, saidCached()), h = { ...(m.responseId ? { id: m.responseId } : {}), ...(tokens ? { tokens } : {}) }
    if (JSON.stringify(h) === last) return
    last = JSON.stringify(h)
    r.heard(h)
  }
}

async function context(r: AskRequest, model: PiModel<Api>): Promise<Context> {
  const messages: Context["messages"] = []
  for (const m of r.messages) messages.push(await message(m, model))
  return {
    systemPrompt: r.system, messages,
    tools: r.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.input })),
  }
}

async function message(m: Message, model: PiModel<Api>): Promise<Context["messages"][number]> {
  if (m.from === "person") {
    const pictures = await picturesOf(m), sounds = await soundsOf(m), text = [m.text, m.notes, ...sounds.map((s) => s.about)].filter((x) => x).join("\n\n")
    return { role: "user", content: pictures.length || sounds.length ? [...[...pictures, ...sounds].map((p) => ({ type: "image" as const, data: p.data, mimeType: p.type })), ...(text ? [{ type: "text" as const, text }] : [])] : text, timestamp: 0 }
  }
  if (m.from === "model") return "kept" in m ? JSON.parse(m.kept) as AssistantMessage : {
    role: "assistant", content: [{ type: "text", text: m.text }], api: model.api, provider: model.provider, model: model.id, stopReason: "stop", timestamp: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, // the library wants one, and sends none of it
  }
  return { role: "toolResult", toolCallId: m.call, toolName: m.name, content: [{ type: "text", text: m.text }, ...[...await picturesOf(m), ...await soundsOf(m)].map((p) => ({ type: "image" as const, data: p.data, mimeType: p.type }))], isError: m.failed ?? false, timestamp: 0 }
}

/** Those of a message that are still there. */
export async function picturesOf({ pictures = [] }: { pictures?: Picture[] }): Promise<{ type: string; data: string }[]> {
  const all: { type: string; data: string }[] = []
  for (const p of pictures) { const data = await p.read(); if (data !== undefined) all.push({ type: p.type, data }) }
  return all
}

async function soundsOf({ sounds = [] }: { sounds?: Sound[] }): Promise<{ type: string; data: string; about: string | undefined }[]> {
  const all: { type: string; data: string; about: string | undefined }[] = []
  for (const s of sounds) { const data = await s.read(); if (data !== undefined) all.push({ type: mp3, data, about: s.about }) }
  return all
}

function answer(m: AssistantMessage, saidCached: boolean): Answer {
  const tokens = counted(m, saidCached)
  return {
    text: textIn(m.content), calls: callsIn(m.content),
    tokens: tokens?.input === undefined || tokens.output === undefined ? null : { input: tokens.input, output: tokens.output, cached: tokens.cached ?? null, ...(tokens.thought ? { thought: tokens.thought } : {}) },
    cut: m.stopReason === "length",
    kept: JSON.stringify(m),
  }
}

/** Keeps an answer that didn't come through the library, so that any model can go on from it. */
export function keptAs(model: string, text: string, tokens: Tokens | null, calls: ToolCall[] = []): string {
  const input = (tokens?.input ?? 0) - (tokens?.cached ?? 0), output = tokens?.output ?? 0, cacheRead = tokens?.cached ?? 0
  const m: AssistantMessage = {
    role: "assistant", content: [...(text || !calls.length ? [{ type: "text" as const, text }] : []), ...calls.map((c) => ({ type: "toolCall" as const, id: c.id, name: c.name, arguments: c.input as PiToolCall["arguments"], ...(c.problem === undefined ? {} : { argumentsError: c.problem }) }))],
    api: "anthropic-messages", provider: "anthropic", model, stopReason: calls.length ? "toolUse" : "stop", timestamp: 0,
    usage: { input, output, cacheRead, cacheWrite: 0, totalTokens: input + output + cacheRead, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  }
  return JSON.stringify(m)
}
const contentOf = (kept: string): AssistantMessage["content"] => (JSON.parse(kept) as Partial<AssistantMessage>).content ?? []
const textIn = (all: AssistantMessage["content"]) => all.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("")
const callsIn = (all: AssistantMessage["content"]): ToolCall[] => all.filter((b): b is PiToolCall => b.type === "toolCall").map((b) => ({ id: b.id, name: b.name, input: b.arguments, ...(b.argumentsError ? { problem: b.argumentsError } : {}) }))
/** What an earlier answer said and asked for, for something that takes only text. */
export const saidIn = (kept: string): { text: string; calls: ToolCall[] } => { const all = contentOf(kept); return { text: textIn(all), calls: callsIn(all) } }
