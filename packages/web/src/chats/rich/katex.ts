import katex from "katex"
import sheet from "katex/dist/katex.css?url"

/** Its look, before the first formula. */
export const ready = (): Promise<void> => new Promise((done, fail) => {
  const link = document.createElement("link")
  link.rel = "stylesheet"
  link.href = sheet
  link.onload = () => done()
  link.onerror = () => { link.remove(); fail(new Error("The look of formulas didn't come")) }
  document.head.append(link)
})

/** Links, pictures and everything else that isn't a formula stay off. Throws if it can't be read. */
export function render(text: string, into: HTMLElement, alone: boolean): void {
  katex.render(text, into, { displayMode: alone, trust: false, strict: false, maxExpand: 500, maxSize: 20, output: "htmlAndMathml" })
}
