// A stand-in for what a browser does about notifications.
import type { Page } from "@playwright/test"

export type Browser = { permission?: "default" | "granted" | "denied"; says?: "granted" | "denied"; without?: "push" | "https" | "worker"; agent?: string }
/** What the browser can do, before the app starts. Requests about notifications are answered here and written down. */
export async function browser(page: Page, { permission = "default", says = "granted", without, agent }: Browser = {}, fails?: number) {
  const asked: string[] = []
  await page.route("**/v1/notices/**", async (r) => {
    const q = r.request(), what = `${q.method()} ${new URL(q.url()).pathname.replace(/[0-9a-f-]{36}/, "ID")}`
    asked.push(what + (q.method() === "PUT" ? ` ${q.postDataJSON().preview}` : ""))
    if (fails && q.method() === "PUT") return r.fulfill({ status: fails, json: { error: "No room for another device." } })
    await r.fulfill({ json: what.startsWith("GET") ? { key: "BPk" } : what.endsWith("test") ? { result: "handed-over" } : {} })
  })
  await page.addInitScript(({ permission, says, without, agent }) => {
    const put = (o: object, k: string, value: unknown) => Object.defineProperty(o, k, { value, configurable: true, writable: true })
    if (agent) put(navigator, "userAgent", agent)
    put(window, "isSecureContext", without !== "https")
    if (without === "push") { delete (window as Partial<typeof window & { PushManager: unknown }>).PushManager; return }
    put(window, "PushManager", class {})
    const N = { permission, requestPermission: async () => N.permission = says }
    put(window, "Notification", N)
    let sub: object | null = null
    const s = { endpoint: "https://push.example/1", toJSON: () => ({ endpoint: "https://push.example/1", keys: { p256dh: "a", auth: "b" } }), unsubscribe: async () => { sub = null; return true } }
    const r = { active: without === "worker" ? null : {}, installing: without === "worker" ? Object.assign(new EventTarget(), { state: "redundant" }) : null, pushManager: { getSubscription: async () => sub, subscribe: async () => {
      const w = window as unknown as { held: unknown; slow?: Promise<void> }
      w.held = (await navigator.locks.query()).held?.map((l) => l.name)
      await w.slow
      return sub = s
    } }, getNotifications: async () => [], showNotification: async () => {} }
    put(navigator, "serviceWorker", { register: async () => r, ready: r.active ? Promise.resolve(r) : new Promise(() => {}), getRegistration: async () => r, addEventListener() {}, removeEventListener() {} })
  }, { permission, says, without, agent })
  return asked
}
