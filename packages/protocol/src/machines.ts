// Other machines, which Fenir's own computer reaches over SSH with its owner's own keys.
// Fenir's server never sees a key, only how a machine shows that it is the same one.
import { bad, id, integer, list, object, text } from "./parse.ts"

/** How to get there. `host` can be a name from the owner's SSH settings, which then say the rest. */
export type MachineAddress = { host: string; user?: string; port?: number }
/** `key`: the machine's own public key, which it has to show each time. `plain`: it has no ordinary shell, as a router, so a command there doesn't outlive the connection. */
export type MachineAt = MachineAddress & { /** So that another one of the same name isn't taken for it. */ id?: string; name: string; key: string; plain?: true }
/** A machine that the owner added. `system`: what it says it runs. */
/** `here`: the computer that Fenir runs on. Only bots that may run commands outside the box there use it. */
export type Machine = MachineAt & { id: string; here?: true; system: string | null; fingerprint: string }

/** What a look at a machine found. */
export type MachineLook = {
  key: string; fingerprint: string
  /** It is the computer that Fenir runs on. */
  here?: true
  /** The computer's own SSH has seen this name before, with the same key or with another one. */
  before?: "same" | "other"
  /** Whether Fenir can sign in there. If not, `line` is what lets it in, added to ~/.ssh/authorized_keys there. */
  in: boolean; line?: string
  plain?: true; system?: string
}
/** From the SSH settings of Fenir's own computer. */
export type MachineSuggestion = { host: string; at?: string }

/** Both become arguments of a program, so nothing in them can be taken for an option. */
export function parseMachineAddress(x: unknown): MachineAddress {
  const m = object(x, "machine"), host = text(m.host, "host").trim(), user = m.user === undefined || m.user === null || m.user === "" ? undefined : text(m.user, "user").trim()
  if (!/^[\p{L}\p{N}_[][\p{L}\p{N}_.:%[\]-]{0,252}$/u.test(host)) bad("host")
  if (user !== undefined && !/^[\p{L}\p{N}_][\p{L}\p{N}_.@\\$-]{0,63}$/u.test(user)) bad("user")
  return { host, ...(user === undefined ? {} : { user }), ...(m.port === undefined || m.port === null ? {} : { port: integer(m.port, "port", 1, 65_535) }) }
}
/** Its kind and the key itself, as SSH writes them. */
export function parseMachineKey(x: unknown): string {
  const key = text(x, "key")
  return /^[a-z0-9@.-]{1,64} [A-Za-z0-9+/]{16,4000}={0,2}$/.test(key) ? key : bad("key")
}
export function parseMachineAt(x: unknown): MachineAt {
  const m = object(x, "machine")
  if (m.plain !== undefined && m.plain !== true) bad("plain")
  return { ...(m.id === undefined ? {} : { id: id(m.id) }), ...parseMachineAddress(m), name: text(m.name, "name"), key: parseMachineKey(m.key), ...(m.plain ? { plain: true } : {}) }
}
export function parseMachine(x: unknown): Machine {
  const m = object(x, "machine")
  return { ...parseMachineAt(m), id: id(m.id), ...(m.here === true ? { here: true } : {}), system: m.system === null ? null : text(m.system, "system"), fingerprint: text(m.fingerprint, "fingerprint") }
}
export const parseMachines = (x: unknown): Machine[] => list(object(x, "answer").machines, "machines", parseMachine)
export function parseMachineLook(x: unknown): MachineLook {
  const l = object(x, "look"), of = (name: string) => (l[name] === undefined ? {} : { [name]: text(l[name], name) })
  if (l.before !== undefined && l.before !== "same" && l.before !== "other") bad("before")
  return {
    key: parseMachineKey(l.key), fingerprint: text(l.fingerprint, "fingerprint"), ...(l.here === true ? { here: true } : {}), in: l.in === true,
    ...(l.before ? { before: l.before as "same" | "other" } : {}), ...(l.plain === true ? { plain: true } : {}), ...of("line"), ...of("system"),
  }
}
