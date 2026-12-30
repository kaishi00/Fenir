import katex from "katex"
import "katex/dist/katex.css"

/** Links, pictures and everything else that isn't a formula stay off. Throws if it can't be read. */
export function render(text: string, into: HTMLElement, alone: boolean): void {
  katex.render(text, into, { displayMode: alone, trust: false, strict: false, maxExpand: 500, maxSize: 20, output: "htmlAndMathml" })
}
