// Plays a model that gets a job right, by what the job says in `dry`, for trying all of this without one.
import type { Answer, Asker, AskRequest } from "../../../packages/engine/src/types.ts"
import type { Job } from "./jobs.ts"
import type { Way } from "./try.ts"

export function player(job: Job, as: Way): Asker {
  const way = as === "group" ? as : "one"
  const model = { id: "dry", name: "Dry", context: 200_000 }, parts = way === "one" ? [[...job.dry.parts.flat()]] : job.dry.parts
  let nr = 0, began = false, asked = false
  const call = (name: string, input: object) => ({ id: `c${++nr}`, name, input: input as Record<string, unknown> })
  return {
    models: async () => [model],
    async ask(r: AskRequest): Promise<Answer> {
      r.signal.throwIfAborted()
      const answer = (text: string, calls: ReturnType<typeof call>[] = []): Answer => { if (text) r.write(text); return { text, calls, tokens: { input: 1000, output: 20, cached: 500 }, cut: false, kept: JSON.stringify({ text, calls }) } as Answer }
      const words = r.messages.findLast((m) => m.from === "person"), said = words && "text" in words ? words.text : ""
      if (!r.tools.some((t) => t.name === "end_task")) {
        if (!began) { began = true; return answer("", parts.map((_, i) => call("start_task", { title: `Part ${i + 1}`, goal: `Play ${i + 1}.`, ...(way === "group" ? { then: "Give one answer" } : {}) }))) }
        if (way === "one" && said.includes("have ended")) return answer(job.dry.answer)
        if (way === "one" || !said.includes("Give one answer") && !(asked && said.includes(job.yes ?? "-"))) return answer("They are at work.")
        if (job.yes && !asked) { asked = true; return answer("Shall I?") }
        const left = job.dry.last.slice(r.messages.slice(r.messages.indexOf(words!)).filter((m) => m.from === "tool").length)
        return left.length ? answer("", [call(...left[0]!)]) : answer(job.dry.answer)
      }
      const part = Number(/Play (\d)/.exec(r.system)?.[1] ?? 1) - 1, all = [...parts[part]!, ...(way === "one" ? job.dry.last : [])], ask = way === "one" && !!job.yes && !r.messages.some((m) => m.from === "person" && "text" in m && m.text.includes(job.yes!)), stop = ask ? parts[part]!.length : all.length
      const done = r.messages.filter((m) => m.from === "tool" && "name" in m && m.name !== "end_task").length
      if (!r.answerNow && done < stop) return answer("", [call(...all[done]!)])
      return answer(ask ? "Shall I?" : job.dry.answer, r.answerNow || r.messages.at(-1)?.from === "tool" && "name" in r.messages.at(-1)! && (r.messages.at(-1) as { name: string }).name === "end_task" ? [] : [call("end_task", { how: ask ? "person" : "done" })])
    },
  }
}
