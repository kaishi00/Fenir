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
/** Rows of words, the first with the names of the columns. A spreadsheet takes them as cells and a letter as a table. */
export async function copyTable(rows: string[][]): Promise<boolean> {
  const safe = (w: string) => w.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!), row = (r: string[], tag: string) => `<tr>${r.map((w) => `<${tag}>${safe(w)}</${tag}>`).join("")}</tr>`
  const html = `<table>${rows.map((r, i) => row(r, i ? "td" : "th")).join("")}</table>`, text = rows.map((r) => r.map((w) => w.replace(/[\t\n]/g, " ")).join("\t")).join("\n")
  try { await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]); return true } catch { /* then the old way */ }
  const put = (e: ClipboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData?.setData("text/html", html); e.clipboardData?.setData("text/plain", text) }
  addEventListener("copy", put, true)
  try { return await copy(text) } finally { removeEventListener("copy", put, true) }
}
/** A name for a command that someone pastes into a terminal. Undefined if a terminal could read it as anything but a name. */
export const wordFor = (name: string): string | undefined => (/^[\p{L}\p{N}][\p{L}\p{N}\p{M}_.-]*$/u.test(name) ? name : /^[\p{L}\p{N}][\p{L}\p{N}\p{M} '_.-]*$/u.test(name) ? `"${name}"` : undefined)
