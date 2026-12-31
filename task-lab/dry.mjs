// A model that does it right, so that the lab itself can be tried without one.
import fs from "node:fs"; import path from "node:path"
export function play(w, { says, words, here, group }) {
  let n = 0
  const call = (name, input) => ({ type: "function_call", id: `fc${++n}`, call_id: `call${n}`, name, arguments: JSON.stringify(input), status: "completed" }), msg = (t) => ({ ...words(t), id: `m${++n}` }), use = (b, more = {}) => { const input = Math.ceil(JSON.stringify(b).length / 3.6); return { input_tokens: input, output_tokens: 50, total_tokens: input + 50, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0, ...more }, output_tokens_details: { reasoning_tokens: 0 } } }
  const code = group !== "research", mods = group === "hard" ? ["filter", "merge", "settle", "dates"] : ["parse", "categorize", "split", "recurring", "budget", "report"], trips = { travel: "Friday 13:20 to Seehafen Strand, since the lift at Mitte is broken. Back Sunday 14:05 by the replacement bus, home 16:30. Group ticket 89.", stay: "Pension Hafenblick, 460 euros, ground floor, kitchen, May 21 to 23, call 0555 201.", day: "Aquarium until 13:00, seals at 15:00, Kajüte, concert 19:00, book 0555 340." }
  w.model = async (b, t) => {
    const last = b.input.at(-1), s = JSON.stringify(b.input)
    if (!t) {
      if (/Start one task for each|three tasks side by side/.test(JSON.stringify(b.input.filter((i) => i.role === "user").slice(-2))) && b.input.filter((i) => i.type === 'function_call' && i.name === 'start_task').length < (code ? mods : Object.keys(trips)).length) return says((code ? mods : Object.keys(trips)).slice(process.env.ONE ? b.input.filter((i) => i.name === 'start_task').length : 0).slice(0, process.env.ONE ? 1 : 9).map((m, i) => call("start_task", { title: `${m}`, goal: `Do ${m}.`, ...(code ? {} : { then: "Sum up." }), ...(s.includes("With the first of several") && (!i && !b.input.some((x) => x.name === "start_task")) ? { brief: "Shared rules. ".repeat(100) } : {}) })), use(b))
      if (last.role === "user" && code && /Read docs/.test(JSON.stringify(last))) return says([call("read_file", { path: "docs/ARCHITECTURE.md" })], use(b))
      return says([msg("Fine.")], use(b))
    }
    const goal = /Do (\w+)\./.exec(t.goal)[1], mine = b.input.slice(b.input.findLastIndex((i) => JSON.stringify(i).includes("The task begins now")))
    if (code && !JSON.stringify(mine).includes('"write_file"')) return says([call("write_file", { path: `src/${goal}.js`, text: fs.readFileSync(path.join(here, group === "hard" ? "answers-hard" : "answers", `${goal}.js`), "utf8") })], use(b))
    if (code && !JSON.stringify(mine).includes('"run_tests"')) return says([call("run_tests", {})], use(b))
    if (!JSON.stringify(mine).includes('"end_task"')) return says([msg(code ? "Done and tested." : trips[goal]), call("end_task", { how: "done" })], use(b))
    return says([msg("")], use(b))
  }
}
