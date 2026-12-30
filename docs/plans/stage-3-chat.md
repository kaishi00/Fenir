# Fenir stage 3 build tasks: richer chat

For whoever builds a part. The [plan](https://claude.ai/artifact/5AJY4RY8s2UMoeBRB6nJSP) says what people see and why. Eric approved it on 2026-12-30, 15:48 local. The rules for every part in [stage-2.md](stage-2.md) hold here too.

| Part | Starts |
| --- | --- |
| 1. Steer, Interrupt and Queue in every chat | When tasks have brought the core of Steer to main |
| 2. Drawing | First, below |
| 3. Pictures in answers | After pictures in files and page reading in web search |
| 4. Sound and video | After files |
| 5. Files from a bot's working folder | After files that bots make |
| 6. Recordings sent to a model as sound | After 4. The first try on Eric's plan needs a separate yes |
| 7. Pages one can touch | Off until leak tests pass in Safari, Firefox and Chromium, WebRTC included |

What a part needs is written here when it starts.

# Part 2: Drawing

`packages/web/src/chats/rich/` draws, `split.ts` says what is a formula or a table, and `markdown.tsx` joins them.

| A bot writes | A person sees |
| --- | --- |
| `$x$`, `\(x\)`, or `$$x$$` and `\[x\]` on lines of their own | A formula. "$5 or $10" stays text |
| A block named `mermaid` | A diagram, as a picture in the colors in use. It opens large |
| A block named `chart` | A chart of the kind line, bar, share or points. `packages/protocol/src/chart.ts` has the format, so that every app reads the same |
| A block named `diff` or `patch` | Each file with what was added and removed |
| Another block | Code with its colors. More than 30 lines fold |
| A table | The same, sorted by any column and copied as a table |

What holds for all of them:

- **Nothing in them runs.** No HTML from a model or a library gets into the page. A diagram is a picture from a `data:` address, where scripts, links and other addresses are dead. KaTeX makes its elements itself, with links off.
- **What can't be drawn stands there as it was written,** also while its part of the app hasn't come yet.
- **A chart or a diagram is drawn once, when its block is complete.** Until then a line says that it is being drawn.
- **Who needs none of it fetches none of it.** KaTeX, highlight.js and Mermaid each come with the first answer that needs them and stay on the device. `keep.js` leaves them out of what every device fetches (`later` in `vite.config.ts`).
- **It costs every request about 105 tokens** in the instructions for bots. A test holds all of those under 660.
- Colors tell series apart, but never alone: names stand beside them and "Show the numbers" has all of them. The eight colors are in `colors.css` and stay the same in every scheme.

Limits: 1,000 places and 8 series in a chart, 8 parts in a share, 20,000 characters in a diagram, colors for code up to 30,000 characters.

Tests: `test/rich.test.ts` (reading), `test/drawn.spec.ts` (the app), `test/weight.spec.ts` (nothing over 50 ms), `e2e/web-drawn.test.ts` (with the real server, and without a connection).

Not tried: how often real models use these well, and Safari and Firefox.
