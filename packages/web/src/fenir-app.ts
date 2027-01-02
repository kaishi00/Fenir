// What Fenir's app for computers gives its pages (packages/desktop/src/preload.cjs). A browser has none of it.
import type { Told } from "./chats/app-browser.tsx"

export type App = {
  browser(ask: object): Promise<unknown>
  onBrowser(hear: (t: Told) => void): () => void
  /** Opens OpenAI's page, and gives the address where it ended, if the app could catch it. An app from before doesn't have it. */
  signIn?(url: string): Promise<string | undefined>
}
export const fenirApp = (globalThis as { fenirApp?: App }).fenirApp
