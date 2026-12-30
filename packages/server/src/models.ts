// The models each person can use. Which there are is saved, so nobody waits for
// a provider to see them. Each look at the list brings it up to date beside it.
import { EngineError, type Answer, type Asker, type AskRequest, type Model, type Wait } from "@fenir/engine"
import type { ModelRef, Models as Listed, Offered } from "@fenir/protocol"
import { saveList, savedList, type Accounts } from "./accounts.ts"
import type { ChatGPT } from "./chatgpt.ts"
import { Refused } from "./commands.ts"
import type { Access, Server } from "./storage.ts"

export interface Models {
  /** What the person of `a` can use, from the lists saved last. */
  list(a: Access): Promise<Listed>
  /** One of them, from the same lists. Undefined if it isn't there, or no list has come yet. */
  find(a: Access, ref: ModelRef): Offered | undefined
  /** One request, for the person of `a`. `id` is the row in `requests`, saved before this is called. */
  ask(a: Access, ref: ModelRef, r: Omit<AskRequest, "model"> & { id: string }): Promise<Answer | Wait>
  /** Asks an account what one of the person's requests took. Undefined if it has no way to say. */
  looksUp(a: Access, account: string): Asker["lookUp"]
  /** The account was changed, so the next look at the list asks it again. Without `a`: everyone's. */
  again(a: Access | undefined, account: string): void
  /** The person signed out of it, so its list goes too. */
  forget(a: Access, account: string): void
  close(): void
}
type Source = { account: string; name: string; models: Asker["models"] | undefined }
/** `problem`: what the last try ended with. */
type Look = { at: number; busy: boolean; problem?: string | undefined }

/** `standin`: canned answers, for tests and for trying the app without an account. `tell`: says to a person's apps that there is something new. */
export function openModels(server: Server, accounts: Accounts, chatgpt: ChatGPT, tell: (person: string) => void, o: { standin?: Asker; lookAgainMs?: number } = {}): Models {
  const looks = new Map<string, Look>(), closing = new AbortController()
  const key = (a: Access, account: string) => `${a.space}/${account}`

  function sources(a: Access): Source[] {
    const plan: Source[] = chatgpt.allowed(a) && chatgpt.signedIn(a) ? [{ account: "chatgpt", name: "ChatGPT plan", models: (signal) => chatgpt.models(a, signal) }] : []
    return [...plan, ...accounts.list(a).filter((x) => x.kind === "address" || x.key !== null).map(({ id, name }) => ({ account: id, name, models: accounts.asks(a, id) }))]
  }

  async function renew(a: Access, { account, models }: Source): Promise<void> {
    const at = key(a, account), before = looks.get(at)
    if (!models || (before && (before.busy || performance.now() - before.at < (o.lookAgainMs ?? 60_000)))) return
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
    if (differs || problem !== before?.problem) tell(a.person)
  }

  let canned: Model[] | undefined
  void o.standin?.models(closing.signal).then((all) => { canned = all })

  return {
    find(a, ref) {
      const s = ref.account === "stand-in" ? undefined : sources(a).find((s) => s.account === ref.account)
      const m = (ref.account === "stand-in" ? canned : s && savedList(server.space(a), s.account))?.find((m) => m.id === ref.model)
      return m && { ref, name: m.name, accountName: s?.name ?? "Stand-in", context: m.context ?? null }
    },
    async list(a) {
      const all: Listed = { models: [], problems: [], loading: [] }
      const add = (account: string, accountName: string, models: Model[]) => all.models.push(...models.map((m): Offered => ({ ref: { account, model: m.id }, name: m.name, accountName, context: m.context ?? null })))
      if (o.standin) add("stand-in", "Stand-in", await o.standin.models(closing.signal))
      for (const s of sources(a)) {
        const saved = savedList(server.space(a), s.account), why = looks.get(key(a, s.account))?.problem
        if (saved) add(s.account, s.name, saved)
        if (why !== undefined) all.problems.push({ account: s.account, why })
        else if (!saved) all.loading.push(s.account)
        void renew(a, s).catch((e: Error) => console.error(`A list of models couldn't be saved: ${e.name}`))
      }
      return all
    },
    async ask(a, ref, { id: _, ...r }) {
      const request = { ...r, model: ref.model }
      if (ref.account === "chatgpt") return chatgpt.ask(a, request)
      if (ref.account === "stand-in" && o.standin) return o.standin.ask(request)
      return accounts.ask(a, ref.account, request)
    },
    looksUp: (a, account) => (account === "chatgpt" ? undefined : account === "stand-in" ? o.standin?.lookUp : accounts.looksUp(a, account)),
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
