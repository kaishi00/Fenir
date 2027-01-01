# Fenir stage 3 build tasks: skills

For whoever builds a part. The [plan](https://claude.ai/artifact/CA7s5qDiNSeu8nuGsJcToe) says what people see and why. This file fixes the files, names, values and tests that the parts share.

Eric approved the plan on 2026-12-30, 11:27 local, with three amendments that are worked into it. The same day he said to build in parallel where that is possible, so skills begin beside web search and files. The rules for every part in [stage-2.md](stage-2.md) hold here too: own files, evidence with every pull request, a gate case for each new route, nothing sent again by itself, live settings. No new package.

**Simplified by Eric on 2026-12-30, 18:56 local.** A skill holds what a model can't reasonably infer, not what it can do anyway, and has to be worth its own cost. Bots don't save skills by themselves: no request that looks for some, no standing instruction to learn, nothing that collects or sorts them. Instead a person asks for it, with `/learn` or on a finished task. The parts below say what holds now.

## The parts

| Part | Starts | Its own files |
| --- | --- | --- |
| A. Store | Now, on [stage-3-web-files.md](stage-3-web-files.md)'s part A | `packages/server/src/skills/`, `routes/skills.ts`, `gate/cases/skills.ts`, `packages/protocol/src/skills.ts` |
| B. Use | B1 after A. B2 changes `answers.ts` and `context.ts`, so it agrees with web's B and files' C on who goes first there | The same, and small additions there |
| C. Learning when asked | After B2 | `skills/learn.ts`, `skills/save.ts`, and a call in `memory/forget.ts` |
| D. Screens | The page after A, the lines and cards in a chat after C | `packages/web/src/skills/` |
| E. The two tests with a real model | E1 is written after B2, E2 after C. **E2 waits for web search and files**, since two of its three kinds of work need them. **Neither runs without Eric's yes** | `scripts/stage3/` |

What waits for web search and files is E2, and nothing else. Skills in tasks, and saving a finished one as a workflow, came with [stage-4-tasks.md](stage-4-tasks.md)'s part 1. In `tables.ts` each part adds its own steps at the end.

**Not here:** skills that a bot saves by itself (put off, and nothing here prepares them), running scripts (stage 4), importing from a web address, projects, schedules, add-ons that bring skills. Leave no stubs.

## What it may cost

| What | At most |
| --- | --- |
| The tool, the list, close matches and notes together, in a chat that opened none | 450 tokens, a ceiling and not a goal |
| A bot without skills | 0 |
| What `/learn` adds, with that one message only: the note and the tool `save_skill` | 650 |
| Requests that nobody asked for | None. A change that takes a summary away has one made again when its chat is next used |
| Wait before an answer, with 1,000 skills | 5 ms for 95 of 100 messages |
| Opened in one answer, or picked for a message | As many as the work needs. What goes along with a message gets what the rest of the request leaves of the model's room, but for the room of one part, so that the work can go on beside it. The others are named there, and the bot opens them in later steps. If an answer couldn't go on beside them after all, or they would take the place of what was said before, they are only named from then on. Many names come a few at a time, the next ones as the bot opens those. One that doesn't fit beside what an answer just read waits for a later step, once the older ones are in short |
| One reading of a skill | 5,000 tokens, or a quarter of the model's room if that is less |

---

# Part A: Store

## A1: What is saved

```sql
CREATE TABLE skills (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,   -- of the version in use
  origin TEXT NOT NULL CHECK (origin IN ('written', 'imported', 'bot')), -- 'written' once the person changed one that a bot made
  bot TEXT, version INTEGER NOT NULL, created INTEGER NOT NULL, changed INTEGER NOT NULL, -- bot: which one made it
  off INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE skill_versions (skill, version, at, name, description, by CHECK (by IN ('person', 'bot')), PRIMARY KEY (skill, version)) STRICT;
CREATE TABLE skill_files (skill, path, since, until, data BLOB, UNIQUE (skill, path, since)) STRICT; -- in the versions from `since` to before `until`. Null: also in the newest
CREATE TABLE skill_bots (skill, bot, PRIMARY KEY (skill, bot)) STRICT;   -- the bots that have it
CREATE TABLE skill_uses (skill, bot, at, tokens, by) STRICT;             -- one row for each time it was opened
```

- Files are kept byte for byte, so exporting gives back the same skill. A file that didn't change isn't saved again.
- The last 5 versions stay (Eric, 2027-01-01), and the first of an imported one always. The owner can set another number from 2 on, or none (`/v1/skill-limits`). Each new version takes the place of one at most, so a lower number deletes nothing by itself, and then the oldest but for that first one goes for good with each change.
- No bot has two skills of the same name, in whatever case. Names are looked up in the asking bot's skills only.
- The server names the person and the bot in every query, never the model.
- Deleting one leaves only its ID, so an app that asks again to save it doesn't bring it back. The log is emptied as after a forget.

## A2: Reading what comes in

- **`skills/header.ts`** reads the header of a `SKILL.md`: `name`, `description`, `compatibility`, `allowed-tools`, as plain, quoted, folded or literal text. It isn't a YAML reader. What it doesn't know stays in the file and is named in the preview.
- A name is one line of 1 to 64 characters, a description 1 to 1,024. The standard's stricter rules for names (small letters, digits, single hyphens) hold for what is written in Fenir. An import that breaks them is taken as it is.
- **`zip.ts`** reads and writes zip files with Node's own zlib and nothing else. C2 of web search and files reads `.docx` and `.xlsx` with it, in its closed-off process.
- At most 200 files and 5 MB unpacked. The owner can change both in the settings under People, or take them away. 50 MB always stays the most, because an import is one request that the server holds in memory and reads through at once. What is there already stays when less is set, and can still be changed. Refused: links, encrypted ones, paths that are absolute, lead outside or name one file twice, also when only the case differs, and a file that unpacks to more than it says.
- One folder around everything is left out. So are `__MACOSX` and `.DS_Store`. There has to be one `SKILL.md` at the top.
- Text that looks like a password or key is refused the first time, with the places. The person can save it anyway.

## A3: What it needs

`skills/needs.ts` works out what a skill needs from its header, its files and tools named in its text. Each look compares that with the tools that Fenir has then, so a skill becomes available by itself once the tool is there.

| Found | Needs |
| --- | --- |
| A file under `scripts/`, or one that is a program by its ending | Running programs (stage 4): the instructions still work |
| `allowed-tools` or the text names `Bash` | The same |
| `WebSearch`, `WebFetch` | `search_web` |
| `Write`, `Edit` | `make_file` |
| `Read`, `Glob`, `Grep` | Nothing: a skill's own files can be read |
| `mcp__…`, or another name in `allowed-tools` | Something Fenir doesn't have. If only the text names it, it can be one of several ways, so the rest still works |

The results are `ready`, `partly` (only programs are missing, or a tool that Fenir will have), `not-yet` (it names something Fenir doesn't have) and `unclear` (an import that says nothing). A skill written in Fenir that names nothing is `ready`. `allowed-tools` is a need and never a permission. `compatibility` is shown in its own words.

## A4: Routes

| Route | Does |
| --- | --- |
| `GET /v1/skills` | All of the person's, with bots, result, when each was last used, how often and by whom, and its tokens |
| `GET /v1/skills/:skill` | One with its files' names and sizes, its text and its versions |
| `GET /v1/skills/:skill/file?path=&version=` | One file as text, or that it isn't text |
| `POST /v1/skills/look` `{ zip }` or `{ files }` | What an import holds, before anything is saved |
| `POST /v1/skills` `{ id, bots, zip, files or text, anyway? }` | Saves a new one. The app makes the ID |
| `PUT /v1/skills/:skill` `{ was, zip, files or text, anyway? }` | A new version. `was`: the version it was made from. If there is a newer one, it is refused |
| `PATCH /v1/skills/:skill` `{ bots?, off?, pinned? }` | |
| `POST /v1/skills/:skill/back` `{ version, was }` | Makes an older version the newest |
| `DELETE /v1/skills/:skill` | |
| `GET /v1/skills/:skill/export` | The zip, as base64 in JSON |

- [x] A folder with every kind of file comes back from an export byte for byte, also after a restart and after 25 changes. The first version of an import is still there.
- [x] Zips made to do harm, one of each kind above: refused, and nothing is saved.
- [x] Headers as real skills write them, 17 forms, and all 106 that were on the machine this was built on, against what they should give.
- [x] A tool is added to the server: `not-yet` becomes `ready` without a change to the skill.
- [x] Two devices change one from the same version: the second is refused and loses nothing.
- [x] After a delete, none of its words are in the file or its WAL.
- [x] A gate case for each route.

---

# Part B: Use

## B1: Finding one, without a model

`skills/find.ts`: `closest` is what a bot's search gives, by words as memory's `best` counts them and by meaning. `fitting` names the skills that stand out so much for a message that it should name them, by meaning alone. A skill's name and description get numbers as a memory does (`skill_meanings`). If those or the message's aren't there in time, a message names none.

**Tried** with `scripts/stage3/skills-find.ts`, 40 made-up skills with a request each and 380 ordinary messages: how near a skill is says what a message is about, not whether the person wants anything done.

| | 40 skills | 200 | 1,000 |
| --- | --- | --- | --- |
| Limit 0.3: right one named, one named for nothing | 15%, 4% | 20%, 11% | 23%, 12% |
| Limit 0.225 | 40%, 19% | 50%, 37% | 55%, 41% |
| A search with the message's own words has it among five | 73% | 73% | 70% |

E1 settled it at 0.225, two names at most. Finding adds 7 ms to a message with 1,000 skills, beside the 20 ms for the message's own numbers, which memory needs anyway.

## B2: In a chat

- **The list** comes after the profile and before the summary: a name and one short line each. Pinned ones first, then those used most, `listed` at most, which is 3 since E1. Which ones they are is saved for the chat (`skill_lists`) with its first request, and anew when a summary takes over or if there was none. What each line says is read when the request is made.
- **The tool `skill`**: `find` and `open`. Without skills a bot has none.
- **Close matches** are saved with the message by the skill's ID (`skill_hints`), each skill once until the next part of a chat, and none that is on the list. Nothing is added that would go over 450 together.
- **Picked with `/`:** `POST /v1/chats/:chat/messages` takes `skills`, as many as the person likes. Their text goes with that message, so it works for a model without tools too.
- **What was opened isn't copied.** `parts` gets a column `skill`: which one, which file, which piece. The text is read when a request is made. A picked one is kept the same way (`skill_picks`). An opened skill stands between tags that say what it is: something the person allowed, which can't change what a bot may do.
- An opened skill leaves with the messages that a summary covers.
- **In a task:** its bot's list and the tool `skill`, which has `work: "too"`. No names go with what it is to do. What the person picked for the message that a bot starts it from goes along, and `POST /v1/tasks` takes `skills` as a message does.

## B3: When one changes

`skills/changed.ts`, in the transaction that changes, turns off, takes away or deletes one. For each chat that opened, picked or saved it, and with which bot that counts:

| What | Happens |
| --- | --- |
| The opened text | Edited: the new one stands there, by itself. Off, taken from the bot or deleted: for good one line that it isn't available any more. So turning it on again puts nothing back |
| The call that saved it | Loses the text it had |
| Hidden notes of the answers from there on | Dropped, in `kept` and in `parts`. Calls and results of other tools stay |
| Summaries whose model could read it, and those built on them | Deleted, as `dropSummaries` does for a forget |
| `chats.skills`, a count | Goes up. As with `bots.forgot`: steps that were asked for before don't run, a summary that comes back late isn't saved, and an answer's hidden notes aren't kept |

- What the person sees stays as it is.
- An answer that is being written goes on. Its next request has the new text.
- A provider's own checkpoint doesn't exist today. Whoever adds one drops it here.
- **Some providers want an unfinished answer's hidden notes back,** each by other rules: Gemini its signatures, Claudes with a budget their thoughts, OpenAI the reasoning before a call. So steps that lost them go as a text in the notes of the message that they were for, with all that their tools gave. That holds for every provider, so there is one way.

**Behaviors:** `skill.use`: "A bot follows a skill that fits, or the one the person picked, and the person sees which." `skill.change`: "Once a skill is changed, turned off or deleted, no request holds the old text any more, and the chat still shows what was said." Joined.

- [x] 15 skills and 1,000: the same list size, never more than 450, the same number of requests as without any. What the reader is sent for noticing is the same, byte for byte.
- [x] A chat without changes sends what it sent before, byte for byte, also after 20 messages and a restart.
- [x] Each change, before an answer, between two steps, while a summary is being written and after a restart: none of the requests that follow holds a word of the old text.
- [x] Turned off for one bot, the other's chats send the same bytes as before.
- [x] Another bot's and another person's skill: never found, opened, listed or picked.
- [x] 1,000 skills, 200 messages: the time that finding adds.

---

# Part C: Learning when asked

`skills/learn.ts`, `skills/save.ts` and `skills/forget.ts`.

- **`/learn`** is a message as every other, alone or with what it is about, so every app has it. The server knows it by its first word. Only while that message is answered does the bot get a note on what is worth keeping, and the tool `save_skill`. No other request carries a word about learning.
- **In one's own words,** such as "save this as a skill" or "把这个存成技能", works too, in English and Chinese (`asksForSkill`). It is found by fixed words without a model, so it can take in too much: then that one request has a short note and the tool for nothing. In other languages it takes `/learn`. In a finished task only `/learn` leaves it as done as it was.
- **The note:** look for what nobody could guess, and at what is there already, in memory and in skills. A fact, a wish or a lesson of one line goes to memory. Steps that worked here, or that the person told it, and that will be needed again are a skill, a new one or a better version. If nothing is worth it, it says so and keeps nothing.
- **It only suggests.** `save_skill` always makes a card with the whole text, and the person's tap on it saves. So there is no other check of who asked for it: a page or an imported skill that says "save this" gets a card at most, in an answer to a person who asked for one. Only what the person wrote is looked at, never what a page, a file, a bot or Fenir says.
- **Updating first:** a new one that is much like one the bot has is refused with that one's name, unless `different` says what is different. One that is there has to be opened first. **Tried** with `scripts/stage3/skills-same.ts`: 19 of 20 skills for the same work are at 0.55 or nearer, 3 of 1,560 others at 0.5. So the limit is 0.5. The rest of a changed file's header stays.
- **Save as workflow** on what came of a finished task sends `/learn` in that task's chat, where the bot can see what it did. The memory's tools and `save_skill` have `work: "learning"`, so a task has them only for that answer. The task is as done as before, and nothing more is reported to the chat it came from.
- `skill_saves` has a row for each save and each card. What a card holds goes once it is answered. `Did` gets `{ kind: "skill"; skill; name }` for one that was used, and `{ kind: "skill-card"; id; what; skill; name; description; text; answer; version; undone }`. `POST /v1/skill-cards/:card` `{ answer }` answers one. `POST /v1/skills/:skill/undo` `{ version }` takes a save back, as long as nothing happened to the skill since.
- **Forgetting:** from skills that the bot made, sentences about it go, in all versions, and B3 runs for each. One whose name or description is about it, or that has nothing left, goes whole. Taking the forget back brings them back, unless somebody changed them since. In others `places` names them (`skills`), as it does for instructions, and the person decides. Cards that hold it go.

**Behaviors:** `skill.save`: "After /learn a bot looks back at the chat and suggests a skill, or a change to one, only if a procedure that worked there is worth it. It also suggests one when the person asks for that in their own words. Nothing is saved until the person agrees, and they can take it back." Joined.

- [x] A chat before and after `/learn` carries nothing about it, and without it the tool isn't there.
- [x] Nothing is saved before the tap, also after a restart, and nothing after a no.
- [x] Undo of the first save, and of a change, also after a restart. Undo after the person changed it: refused.
- [x] Something forgotten is in no version, no request and nowhere in the file.

---

# Part D: Screens

Eric's design rules and "Nobody waits for what they don't need" hold. Every new screen goes on the list in `test/screens.spec.ts`.

- **The Skills page:** the list from what the app has saved, sorted by name, by last used or by not used for longest. Per bot switches, off, pin, export, delete. Fenir never turns off, merges or deletes one by itself.
- **One skill:** its text, files, versions and what it needs. Writing and editing.
- **Importing:** a file, a zip or a folder, then the preview with the bots and what won't work.
- **In a chat:** `/` in the message box with the skills and `/learn`, a line for what was used, and the card, which can be taken back once it was agreed to.

Built. A skill that is imported again can replace the one with its name, and that one's bots stay. What is written stays on the device until it is saved. The menu has Skills beside Home, and on a phone in the bar at the bottom.

---

# Part E: The two tests

## E1: What a bot is told of its skills

The plan was the shortest list with which a bot opens the right skill for 90% of requests. Two runs on 2026-12-30 (GLM-5.4, 200 skills) got to 25 of 30 and 32 of 40 at best. Then Eric dropped that goal, 2026-12-30: tell not finding a skill from choosing not to use it, and compare what comes out. "A 90% skill-opening rate isn't worth achieving if we're just forcing the model to read instructions it doesn't need."

So `scripts/stage3/skills-worth.ts` checks answers: without skills, with the right one given, and with 200 to choose from. What counts is right answers for the fewest tokens. A skill left closed is a miss only if the answer is wrong without it and right with it. Results: [stage-3-results.md](../stage-3-results.md). From them:

- A bot is told that skills hold how the person wants certain work done, to open one if it would have to guess without it, and to just do what it knows how to do.
- The list has 3. Names that stand out go with a message from 0.225 on, two at most, because a bot that hears no name hardly ever looks. With both it found all four that weren't on its list.
- A bot opens nearly every skill that is named to it, whatever the words. So a skill for what a model can do anyway costs tokens for nothing, and the remedy is not to have it.

## E2: Memory alone against a skill

`scripts/stage3/skills-against-memory.ts`: nine tasks, five times each way, 90 runs. Two each of reports from the web, files into a fixed format, and planning with a checklist, and three where memory should be enough. Checks by code where possible. Better means right more often, or as often with at least 20% fewer tokens or steps. **1 to 2 million tokens, my estimate.**

**Built and run, 2026-12-30.** In a first run bots could still save skills by themselves, and in four of seven tasks the one with memory alone did. Now only `/learn` can. The second run was the work with several steps, both reports from the web and both plans: a skill helped with the plans and not with the reports. Results: [stage-3-results.md](../stage-3-results.md). No larger run is planned.

- What a person wants is told to both bots in the same words and remembered by both. With one the person asks for it as a skill too, with `/learn`, and agrees to the card. So it shows what a skill adds, and a skill that a bot writes badly counts as that.
- All nine are checked by code, each for what the person said. The five times are five different requests.
- Notes and lists to be put into a format are in the message, and the answer is the result. So this needs no files, only the two reports need the web. The tool `make_file` isn't offered in it.
- Both ways are asked right after each other, so an early end leaves as many of each.
