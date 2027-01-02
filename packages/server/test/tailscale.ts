// A computer with a stand-in for Tailscale and for what does the jobs there. Everything on it can be looked at and changed.
import type { Came, Job } from "../src/away/jobs.ts"
import type { Options } from "../src/away/tailscale.ts"

export function computer(o: { there?: boolean } = {}) {
  const signIn = "https://login.tailscale.com/a/1234abcd", yes = "https://login.tailscale.com/f/serve?node=n1"
  const c = {
    there: o.there ?? false, /** Its daemon doesn't run. */ down: false, /** How long a job takes. */ lateMs: 0, state: "NeedsLogin", link: "", https: false, on: false, port: 443, /** Fenir's own port. Any, until a test says another. */ web: undefined as number | undefined,
    did: [] as Job[], fails: new Map<Job, string>(), came: undefined as Came | undefined, signIn, yes,
    signedIn() { c.state = "Running"; c.link = "" }, allowed() { c.https = true },
    options: {} as Options,
  }
  function does(job: Job): Partial<Came> {
    if (c.fails.has(job)) return { problem: c.fails.get(job)! }
    if (job === "install") { c.there = true; c.down = false }
    if (job === "join") { if (c.state === "Stopped") c.state = "Running"; else c.link = signIn }
    if (job === "pass-on") { if (!c.https) return { link: yes }; c.on = true }
    if (job === "stop") c.on = false
    return {}
  }
  c.options = {
    everyMs: 10, againMs: 10,
    jobs: { ask(job) { c.did.push(job); const ends = () => { c.came = { job, at: Date.now(), ...does(job) } }; if (c.lateMs) setTimeout(ends, c.lateMs); else ends() }, waits: () => false, came: () => c.came },
    ask: async (...args) => {
      if (!c.there) return undefined
      if (c.down) throw new Error("failed to connect to local tailscaled")
      if (args[0] === "status") return JSON.stringify({ BackendState: c.state, AuthURL: c.link, Self: { DNSName: c.state === "Running" ? "fenir.tail1.ts.net." : "" }, CertDomains: c.https ? ["fenir.tail1.ts.net"] : null })
      return c.on ? JSON.stringify({ TCP: { [c.port]: { HTTPS: true } }, Web: { [`fenir.tail1.ts.net:${c.port}`]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${c.web}` } } } } }) : "{}"
    },
  }
  return c
}
