// Ties the chats on this device to whoever is signed in. Nobody ever sees the ones of the person before.
import { dropAll, getting, me, tidy } from "../me.ts"
import { keepUp } from "../notices.ts"
import { begin, end, openAgain } from "./load.ts"
import { drop } from "./drafts.ts"
import { beginPictures, endPictures, sendPictures } from "../faces/pictures.ts"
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
  if (whose) { end(); dropAll(); drop(); endEdits(); endMemories(); endPictures(); void forget() }
  whose = now
  if (!now) return
  void keepUp(me()!)
  openAgain(now)
  // With the chats, so that a bot has its picture in what is drawn first.
  await Promise.all([open(now, () => whose === now, () => { goOn(); tellAll() }), beginPictures(now, () => whose === now)])
  if (whose !== now || app.get().person !== now) return
  beginEdits()
  beginMemories()
  begin()
  sendPictures()
  goOn()
}
getting.on(() => void follow())
/** The saved copy, before anything is drawn. */
export async function ready(): Promise<void> {
  if (!me()) { dropAll(); void saves.clear().catch(() => {}); return }
  tidy()
  await follow()
}
