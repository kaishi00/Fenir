// Ties the chats on this device to whoever is signed in. Nobody ever sees the ones of the person before.
import { getting, me, tidy } from "../me.ts"
import { keepUp } from "../notices.ts"
import { kept } from "../store.ts"
import { begin, end } from "./load.ts"
import { drop } from "./drafts.ts"
import { beginEdits, endEdits } from "./edits.ts"
import { beginMemories, endMemories } from "./memories.ts"
import * as saves from "./saves.ts"
import { tellAll } from "./read.ts"
import { goOn } from "./send.ts"
import { app, forget, open } from "./state.ts"

let whose = ""
async function follow(): Promise<void> {
  const now = me()?.person ?? ""
  if (now === whose) return
  if (whose) { end(); kept.drop("fenir.drafts"); kept.drop("fenir.edits"); kept.drop("fenir.memories"); kept.drop("fenir.log"); kept.drop("fenir.lists"); drop(); endEdits(); endMemories(); void forget() }
  whose = now
  if (!now) return
  void keepUp(me()!)
  await open(now, () => whose === now, () => { goOn(); tellAll() })
  if (whose !== now || app.get().person !== now) return
  beginEdits()
  beginMemories()
  begin()
  goOn()
}
getting.on(() => void follow())
/** The saved copy, before anything is drawn. */
export async function ready(): Promise<void> {
  if (!me()) { kept.drop("fenir.drafts"); kept.drop("fenir.edits"); kept.drop("fenir.memories"); kept.drop("fenir.log"); kept.drop("fenir.lists"); void saves.clear().catch(() => {}); return }
  tidy()
  await follow()
}
