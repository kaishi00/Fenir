// What GitHub sends, as far as a bot can wait for it. It only says that something changed: how the checks of a commit
// stand is read from GitHub itself, since events come late, twice and in any order, and each tells of one check alone.
import { createHmac, timingSafeEqual } from "node:crypto"

/** What an event is about: a commit as "owner/repo@sha", a pull request as "owner/repo#12". `text`: what a bot is told. `same`: which one it is, and `made`: when it was made, both as GitHub says them too when it is asked. */
export type Happened = { kind: string; about: string; text: string; same?: string; made?: number }
export const kinds = ["checks", "review", "comment", "closed"] as const

/** Whether the one who knows the secret sent exactly these bytes. Forgejo and Gitea sign in the same way. */
export function isSigned(body: Buffer, secret: string, signature: string | undefined): boolean {
  const given = /^sha256=([0-9a-f]{64})$/i.exec(signature ?? "")?.[1]
  return given !== undefined && timingSafeEqual(Buffer.from(given, "hex"), createHmac("sha256", secret).update(body).digest())
}

type Json = Record<string, unknown>
const in_ = (x: unknown, ...way: string[]): unknown => way.reduce<unknown>((at, name) => (at && typeof at === "object" ? (at as Json)[name] : undefined), x)
const str = (x: unknown): string => (typeof x === "string" ? x : "")
/** Undefined for what nobody can wait for, such as a check that begins. */
export function readGitHub(event: string, x: unknown): Happened | undefined {
  const repo = str(in_(x, "repository", "full_name")).toLowerCase(), action = str(in_(x, "action"))
  if (!repo) return undefined
  const sha = event === "status" ? (str(in_(x, "state")) === "pending" ? "" : str(in_(x, "sha"))) : ["check_run", "check_suite", "workflow_run"].includes(event) && action === "completed" ? str(in_(x, event, "head_sha")) : ""
  if (sha) return { kind: "checks", about: `${repo}@${sha.toLowerCase()}`, text: "" }
  const pull = (kind: string, n: unknown, text: string, same: unknown, made: unknown): Happened | undefined => (Number.isSafeInteger(n) ? { kind, about: `${repo}#${n as number}`, text, ...(same === undefined ? {} : { same: String(same) }), made: Date.parse(str(made)) || 0 } : undefined)
  const which = (name: string, id: unknown) => (id === undefined ? undefined : `${name} ${String(id)}`)
  const by = str(in_(x, "sender", "login"))
  if (event === "pull_request_review" && action === "submitted") return pull("review", in_(x, "pull_request", "number"), `${by} reviewed it: ${str(in_(x, "review", "state"))}\n\n${str(in_(x, "review", "body"))}`.trim(), which("review", in_(x, "review", "id")), in_(x, "review", "submitted_at"))
  if (event === "issue_comment" && action === "created" && in_(x, "issue", "pull_request")) return pull("comment", in_(x, "issue", "number"), `${by} wrote:\n\n${str(in_(x, "comment", "body"))}`, which("comment", in_(x, "comment", "id")), in_(x, "comment", "created_at"))
  // One on a changed line, which GitHub sends as another event.
  if (event === "pull_request_review_comment" && action === "created") return pull("comment", in_(x, "pull_request", "number"), `${by} wrote about ${[str(in_(x, "comment", "path")), ...[in_(x, "comment", "line")].filter((n) => typeof n === "number").map((n) => `line ${n}`)].join(", ")}:\n\n${str(in_(x, "comment", "body"))}`, which("line", in_(x, "comment", "id")), in_(x, "comment", "created_at"))
  if (event === "pull_request" && action === "closed") return pull("closed", in_(x, "pull_request", "number"), in_(x, "pull_request", "merged") === true ? `${by} merged it.` : `${by} closed it without merging.`, which("closed", in_(x, "pull_request", "closed_at")), in_(x, "pull_request", "closed_at"))
  return undefined
}
/** What a bot says it waits for, or undefined if it can't be that. A commit has to be whole, since one that is cut short could mean another later. */
export function aboutOf(kind: string, about: string): string | undefined {
  const x = about.trim().toLowerCase().replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/(?:pull\/(\d+)|commit\/([0-9a-f]+)).*$/, (_, repo, n, sha) => (n ? `${repo}#${n}` : `${repo}@${sha}`))
  return (kind === "checks" ? /^[\w.-]+\/[\w.-]+@(?:[0-9a-f]{40}|[0-9a-f]{64})$/ : /^[\w.-]+\/[\w.-]+#\d{1,9}$/).test(x) ? x : undefined
}
