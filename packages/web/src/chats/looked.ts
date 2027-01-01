// What tasks changed in their repositories, as it was looked at last. Fenir's computer looks each time it is asked.
import { object, parseChanges, parsePatch, type ChangedFile, type Changes } from "@fenir/protocol"
import { store } from "../store.ts"
import { askMine, Over } from "./state.ts"

type Patch = ReturnType<typeof parsePatch>
/** `patches`: by the file's path, of exactly these changes. `why`: what went wrong with the last look. */
export type Looked = { changes?: Changes; patches: Record<string, Patch>; busy: boolean; why: string }
export const looked = store<Record<string, Looked>>({})
const none: Looked = { patches: {}, busy: false, why: "" }, again = new Set<string>()
const set = (task: string, x: Partial<Looked>): void => looked.set({ ...looked.get(), [task]: { ...none, ...looked.get()[task], ...x } })
/** Nobody who comes after may see it. */
export function forgetLooked(): void { looked.set({}); again.clear() }

/** Asked meanwhile, it looks once more, since what comes now can be older. */
export async function look(task: string): Promise<void> {
  if (looked.get()[task]?.busy) { again.add(task); return }
  set(task, { busy: true, why: "" })
  try {
    const changes = parseChanges(object(await askMine("GET", `/v1/tasks/${task}/changes`), "answer").changes), had = looked.get()[task]
    set(task, { changes, busy: false, ...(had?.changes?.now === changes.now ? {} : { patches: {} }) })
  } catch (e) { if (e instanceof Over) return; set(task, { busy: false, why: (e as Error).message }) }
  if (again.delete(task)) await look(task)
}
export async function patch(task: string, now: string, f: ChangedFile): Promise<void> {
  const got = parsePatch(await askMine("GET", `/v1/tasks/${task}/patch?now=${now}&path=${encodeURIComponent(f.path)}${f.was === undefined ? "" : `&was=${encodeURIComponent(f.was)}`}`)), has = looked.get()[task]
  if (has?.changes?.now === now) set(task, { patches: { ...has.patches, [f.path]: got } })
}
