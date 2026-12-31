// What a bot must never read: passwords, codes and card numbers in a page's
// fields, and everything a person typed while they had the browser. It is kept
// in memory only, for as long as this process runs.

export const hidden = "[hidden]"
/** Shorter ones are hidden only where they are all that a field has. Anywhere else they would blot out half the page. */
const shortest = 4
/** More than anyone types. The oldest go first. */
const most = 500

const plain = (s: string) => s.replace(/\s+/g, " ").trim()
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** A number is found however a page groups its digits, and words whatever the spaces between them. */
function pattern(secret: string): string {
  const digits = secret.replace(/[\s.-]/g, "")
  return /^\d{6,}$/.test(digits) ? [...digits].join("[\\s.-]*") : secret.split(" ").map(escaped).join("\\s+")
}

export function openSecrets() {
  const known = new Set<string>(), typing = new Map<string, string>()
  let every: RegExp | undefined
  const whole = (text: string) => known.has(plain(text).toLowerCase())
  return {
    add(...values: string[]): void {
      for (const v of values.map((v) => plain(v).toLowerCase())) {
        if (!v || known.has(v)) continue
        known.add(v)
        if (known.size > most) known.delete(known.values().next().value!)
        every = undefined
      }
    },
    /** What someone is typing in a chat right now. It counts in the bot's other chats too, which can have the same page open. */
    now(chat: string, typed: string): void { typing.set(chat, plain(typed).toLowerCase()); every = undefined },
    /** All of them, for whoever has to hide them somewhere else. */
    all: (): string[] => [...known, ...typing.values()].filter(Boolean),
    /** The same text without them. */
    hide(text: string): string {
      if (whole(text)) return hidden
      // One that never matches, if there are none.
      every ??= new RegExp([...known, ...typing.values()].filter((s) => s.length >= shortest).sort((a, b) => b.length - a.length).map(pattern).join("|") || "(?!)", "giu")
      return text.replace(every, hidden)
    },
    /** An address can carry them in its own writing. If it does, only the site is left of it. */
    hideIn(address: string): string {
      // Twice, since an address inside an address is written that way. A plus is itself or a space.
      const read = new Set([address])
      for (let i = 0; i < 2; i++) for (const a of [...read]) for (const b of [a, a.replaceAll("+", " ")]) try { read.add(decodeURIComponent(b)) } catch { read.add(b) }
      if ([...read].every((a) => this.hide(a) === a)) return address
      const site = URL.parse(address)?.origin ?? ""
      return `${site && this.hide(site) === site ? site : ""}/${hidden}`
    },
  }
}
export type Secrets = ReturnType<typeof openSecrets>

/**
 * Runs in the page. Gives what is in its fields for passwords, codes and cards, and with `focused` also what is in the
 * field that has the cursor.
 */
export function valuesIn(focused: boolean): string[] {
  const found: string[] = []
  const secretly = /pass.?(word|code|phrase)|passw|\bpwd\b|passwor[td]|kennwort|contrase|mot.?de.?passe|\bpin\b|\botp\b|one.?time|\b2fa\b|\bmfa\b|\btotp\b|security.?code|verification|\bcvv\b|\bcvc\b|\bcsc\b|card.?(number|no\b)|cc.?(num|csc|exp)|\biban\b|\bssn\b/i
  const harmless = /zip|post(al)?|promo|coupon|voucher|country|area|gift|discount/i
  const value = (e: Element) => e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement ? (/^(checkbox|radio|button|submit|reset|file|image|range|color)$/.test(e.type) ? "" : e.value) : (e as HTMLElement).isContentEditable ? e.textContent ?? "" : ""
  const secret = (e: HTMLInputElement | HTMLTextAreaElement) => {
    if (e.type === "password" || /password|one-time-code|\bcc-(number|csc|exp)/.test(e.autocomplete)) return true
    const by = (e.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => id && (e.getRootNode() as Document | ShadowRoot).getElementById(id)?.textContent)
    const said = [...by, e.title, e.name, e.id, e.getAttribute("aria-label"), e.placeholder, ...[...e.labels ?? []].map((l) => l.textContent)].join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ")
    if (secretly.test(said)) return true
    return /code/i.test(said) && !harmless.test(said) && (e.inputMode === "numeric" || e.type === "tel" || e.type === "number" || (e.maxLength > 0 && e.maxLength <= 8))
  }
  const look = (root: Document | ShadowRoot) => {
    for (const e of root.querySelectorAll("*")) {
      if (e.shadowRoot) look(e.shadowRoot)
      if ((e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) && e.value && secret(e)) found.push(e.value)
    }
  }
  look(document)
  if (focused) {
    let at: Element | null = document.activeElement
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement
    if (at) found.push(value(at))
  }
  return found
}

/** Finds elements by their place in the page, those in open shadow roots too. `all`, or places with commas between them. */
export const placesIn = () => ({
  queryAll(root: Document | Element | ShadowRoot, which: string): Element[] {
    const all: Element[] = [], walk = (r: Document | Element | ShadowRoot) => { for (const e of r.querySelectorAll("*")) { all.push(e); if (e.shadowRoot) walk(e.shadowRoot) } }
    walk(root)
    return which === "all" ? all : which.split(",").flatMap((n) => all[Number(n)] ?? [])
  },
})

/**
 * Runs in the page. What people can read at each element of it, which of them it stands in, and what is its own
 * beside those in it. Of a long text only that is given, since those in it are there too, and then also its parts in
 * order: text, or an element's place. The fourth says that it has no shape of its own, so only what it stands in can be painted over.
 */
export function wordsIn(all: Element[]): [string, number, string, boolean?, (string | number)[]?][] {
  const at = new Map(all.map((e, i) => [e, i]))
  return all.map((e) => {
    const root = e.getRootNode(), parent = at.get((e.parentElement ?? (root instanceof ShadowRoot ? root.host : null))!) ?? -1
    if (/^(script|style|noscript|template|option|optgroup|head|title)$/i.test(e.tagName)) return ["", parent, ""]
    if (e instanceof HTMLSelectElement) return [[...e.selectedOptions].map((o) => o.text).join(" "), parent, ""]
    if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) return [e.value || e.placeholder, parent, ""]
    const text = e.textContent ?? "", own = [...e.childNodes].map((n) => (n instanceof Text ? n.data : " ")).join("")
    const shapeless = getComputedStyle(e).display === "contents"
    if (text.length <= 2000) return [text, parent, own, shapeless]
    return [own, parent, own, shapeless, [...e.childNodes].flatMap((n) => (n instanceof Text ? [n.data] : n instanceof Element ? [at.get(n) ?? ""] : []))]
  })
}
