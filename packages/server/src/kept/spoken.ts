// What a person said aloud in their message. Each recording keeps its own words, so that one that is heard anew changes
// only those. The message has them after what was typed.

/** A recording that was deleted while its message waited. Its words still go in. `at`: which of the message's files it is. */
export type Lost = { at: number; name: string; words: string }

export const withSaid = (typed: string, said: string[]): string => (said.length ? [...(typed.trim() ? [typed] : []), ...said].join("\n\n") : typed)
/** What was typed of it. */
export function typedOf(text: string, said: string[]): string {
  const end = said.join("\n\n")
  return !end ? text : text === end ? "" : text.endsWith(`\n\n${end}`) ? text.slice(0, -end.length - 2) : text
}
