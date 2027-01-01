// A bot knows files and tasks by short codes, such as f-1a2b3c4d, and sometimes writes one where an address
// belongs. It is a link here if this chat has that file or task, and otherwise only its words.
import type { Did, Message } from "@fenir/protocol"
import { createContext, useContext, type ReactNode } from "react"
import { contentOf } from "../files/files.tsx"
import { linkTo } from "../places.ts"
import { useStore } from "../store.ts"
import { app, messagesIn } from "./state.ts"

/** The chat that a text is in. */
export const InChat = createContext<string | undefined>(undefined)
export const isCode = (url: string): boolean => /^[ft]-[A-Za-z0-9-]{8}$/.test(url)

type Made = Extract<Did, { kind: "made" }>
/** The newest first, since that is mostly what an answer is about. */
function fileIn(all: Message[], code: string): Made | undefined {
  for (const m of all.toReversed()) {
    const files = m.from === "model" ? m.did?.filter((d) => d.kind === "made") : m.from === "fenir" && m.card?.kind === "task" ? m.card.files : undefined, one = files?.find((f) => `f-${f.file.slice(0, 8)}` === code)
    if (one) return one
  }
  return undefined
}
function taskIn(all: Message[], code: string): string | undefined {
  for (const m of all.toReversed()) {
    const tasks = m.from === "model" ? m.did?.flatMap((d) => (d.kind === "task" ? [d.task] : [])) : m.from !== "fenir" ? [] : m.card?.kind === "task" ? [m.card.task] : m.card?.kind === "then" ? m.card.tasks.map((t) => t.task) : [], one = tasks?.find((t) => t !== null && `t-${t.slice(0, 8)}` === code)
    if (one) return one
  }
  return undefined
}

export function ByCode({ code, children }: { code: string; children: ReactNode }) {
  const chat = useContext(InChat)
  const file = useStore(app, (a) => (chat !== undefined && code.startsWith("f-") ? fileIn(messagesIn(a, chat), code) : undefined))
  const task = useStore(app, (a) => { const id = chat !== undefined && code.startsWith("t-") ? taskIn(messagesIn(a, chat), code) : undefined; return id !== undefined && a.data.gone.includes(id) ? undefined : id })
  if (file && file.name !== null) return <a href={contentOf(file.file)} download={file.name}>{children}</a>
  if (task !== undefined) return <a {...linkTo({ id: "chat", chat: task })}>{children}</a>
  return <span>{children}</span>
}
