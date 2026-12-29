// The checks that every message goes through, one for each kind of value.

/** IDs become folder names, so they hold nothing a path could use. */
export function isId(x: unknown): x is string {
  return typeof x === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(x)
}

export type Fields = Record<string, unknown>

export function bad(what: string): never {
  throw new Error(`Not a valid message: ${what}`)
}
export function object(x: unknown, what: string): Fields {
  return typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Fields) : bad(what)
}
export function list<T>(x: unknown, what: string, each: (x: unknown) => T): T[] {
  return Array.isArray(x) ? x.map(each) : bad(what)
}
export function id(x: unknown, what = "id"): string {
  return isId(x) ? x : bad(what)
}
export function text(x: unknown, what: string): string {
  return typeof x === "string" ? x : bad(what)
}
export function integer(x: unknown, what: string, least = 0, most = Number.MAX_SAFE_INTEGER): number {
  return Number.isSafeInteger(x) && (x as number) >= least && (x as number) <= most ? (x as number) : bad(what)
}
export function oneOf<const T extends string>(x: unknown, what: string, values: readonly T[]): T {
  return values.includes(x as T) ? (x as T) : bad(what)
}
