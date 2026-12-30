/** Whether it worked. A page without HTTPS, as in most homes, has no clipboard, only the old way. */
export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* then the old way */ }
  const box = document.createElement("textarea"), had = document.activeElement
  box.value = text
  box.readOnly = true
  box.style.cssText = "position:fixed;top:0;opacity:0"
  document.body.append(box)
  box.select()
  try { return document.execCommand("copy") } catch { return false } finally { box.remove(); if (had instanceof HTMLElement) had.focus({ preventScroll: true }) }
}
/** A name for a command that someone pastes into a terminal. Undefined if a terminal could read it as anything but a name. */
export const wordFor = (name: string): string | undefined => (/^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.-]*$/u.test(name) ? name : /^[\p{L}\p{N}][\p{L}\p{N}\p{M} '_.-]*$/u.test(name) ? `"${name}"` : undefined)
