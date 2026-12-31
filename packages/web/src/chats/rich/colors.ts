import hljs from "highlight.js/lib/common"

/** Pieces of the code, each with what it is. Undefined for a language it doesn't know. */
export function pieces(text: string, kind: string): { is: string; text: string }[] | undefined {
  if (!hljs.getLanguage(kind)) return undefined
  const all: { is: string; text: string }[] = [], open: string[] = []
  // It gives HTML with nothing in it but these. The page gets the pieces and never the HTML.
  for (const [, is, end, words] of hljs.highlight(text, { language: kind, ignoreIllegals: true }).value.matchAll(/<span class="([^"]*)">|(<\/span>)|([^<]+)/g)) {
    if (is !== undefined) open.push(is.split(" ")[0]!.replace("hljs-", ""))
    else if (end) open.pop()
    else all.push({ is: open.at(-1) ?? "", text: words!.replace(/&(lt|gt|quot|#x27|amp);/g, (_, e) => ({ lt: "<", gt: ">", quot: '"', "#x27": "'", amp: "&" })[e as string]!) })
  }
  return all
}
