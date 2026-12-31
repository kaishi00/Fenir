# Fenir stage 4 build tasks: reminders and scheduled tasks

For whoever builds a part. The [plan](https://claude.ai/artifact/CmB4zeYRHjSUzfwJW5WJT3) says what people see and why. This file fixes what the parts share.

Eric approved the plan on 2026-12-30, with changes that are in it. Runs with real models still need Eric's own yes. The rules for every part in [stage-2.md](stage-2.md) hold here too.

**Words.** A *scheduled task* is the standing order, `schedule` in code and never "task". Each time it is due it starts a task, called a *run*. A *reminder* is a schedule that only says its words.

## The parts

| Part | Starts | State |
| --- | --- | --- |
| 1. Reminders on the server | After tasks on the server | Built, see below |
| 2. Reminders on screen: the card with its buttons, "Coming up", the question about a new time zone | After 1 | Built, see below |
| 3. Scheduled tasks: runs, where they go, a bot that acts on a result | After 1, and once a bot has tools for tasks | |
| 4. Their screens, and Inbox | After 3 | |
| 5. Scheduled coding tasks | After coding in [stage-4-tasks.md](stage-4-tasks.md) | |
| 6. Tried with real models and on a locked phone | After 2 and 4, with Eric's yes to its tokens | |
| 7. Checks without a model | After commands in stage-4-tasks.md | |

**Not here:** projects. They come after Eric has switched. Leave no stubs.

## 1. Reminders on the server

`packages/server/src/schedules/`: `times.ts` works out when something is due, and knows neither the clock nor the database. `store.ts` saves, changes and fires. `tool.ts` is what a bot can do.

### What is saved

- **`schedules`** has what was set, as a local time and a time zone, never only as a moment. `own` says that it goes by the person's time zone, and moves when they change that. `version` goes up with each change, and a client that changes an older one gets a 409. `next` is the only thing that is ever pending.
- **`comings`** has a row for each time that something came or was skipped, unique by schedule and moment. That row, the message in the chat (from Fenir, card `reminder`, wakes nobody) and its notice are one transaction, so a crash leaves all of it or nothing.
- **`clock`** has the person's time zone and the one their device was in last.
- **`notices.slot`** is the schedule whose notice it is. A newer one takes the place of an older one, also on a device, and leaves the notices of the chat's answers alone.

### Rules

- **No model is asked** when a reminder comes. The bot reads of it when the person writes next.
- **What was missed comes once or not at all,** as `missed` says: by default once, and not at all if it repeats more often than daily. Later than two minutes counts as missed. Only the latest time counts, and the card says how many there were before it.
- **A change, a pause and a cancel drop what was pending,** with a notice that no device has yet. What a phone already shows can't be taken back from afar.
- **Putting one off is a new wish.** A paused reminder that the person puts off on its card comes that once, at the time they chose, and stays paused. Pausing it again drops that too.
- **What happens once keeps its moment** wherever the person goes. What repeats goes by their own time zone, or by a place they named. A device somewhere else changes nothing: `here` in `GET /v1/schedules` is there for a client to ask about it once.
- **A bot's change counts at once only with the person's own words for it,** in what they wrote since the last answer, in an answer that they began. If something from outside is in the chat, those words also have to name what it is about. Otherwise it is `proposed`, or waits in `wants`, and nothing comes of it before they agree. A bot's change can be taken back once.
- **Forgetting** doesn't stop a reminder. It still comes to the person with its words, and no model reads them.
- **Two things at once:** an answer to a bot can name the `version` that the person saw, and is refused if there is a newer one. Putting off and marking done count as changes.

| What | Value |
| --- | --- |
| On at once, of one person | 500 |
| Shortest repeat | 15 minutes |
| Longest text | 500 characters |
| The tool's description | at most 350 tokens |

### Routes

| | |
| --- | --- |
| `GET /v1/schedules` | `all`. With the person's time zones |
| `POST /v1/schedules` | `id`, `bot`, `chat`, and what is set. The same ID never sets two |
| `GET`, `PATCH /v1/schedules/:schedule` | With what came. A change can name the `version` it was made from |
| `POST …/turn` | `what`: pause, resume, cancel |
| `POST …/answer` | `answer` to what the bot would like: done, declined |
| `POST …/undo` | |
| `POST …/done`, `…/put-off` | For one that came |
| `PUT /v1/zone` | `zone`, or without one to keep the old and not be asked again |

### For every client

An update `changed` with `schedules` says that the list has to be read again. A changed card comes as its message.

## 2. Reminders on screen

`packages/web/src/chats/reminders.tsx` has all of it.

- **Under a bot's answer** stands what it did with a reminder, as it is now: the day, the time, the time zone, how often, and what happens if Fenir is off. What waits for a yes has two buttons. A bot's change has Undo.
- **One that came** has Done, and for a day the buttons that put it off. One that is late says when it was meant for and how many before it were left out.
- **Coming up** on Home has the next five. It leads to `/coming-up`, which isn't on the menu, where all of them can be changed, paused and canceled, and new ones added. A repeat that the form can't offer stays as it is unless another is chosen.
- **A device in another time zone** is asked about there. Both answers go to `PUT /v1/zone`, so no device asks again.
- Nothing is shown as done before the server says so. Without a connection the list stays readable from the saved copy.

## 3. Scheduled tasks

Agreed with the threads that build tasks and how they work together:

- A run is a chat of the kind `task`, started through `tasks.start` with the caller's ID, which is made of the schedule and the moment. The same ID never starts two. Its parent is the Bot Chat, so it doesn't go with the chat it was asked for in.
- Execution, delivery and follow-up are saved apart, each once per run.
- **Where it goes:** Inbox (the default), the chat it was asked for in, the Bot Chat, or only its history. A failed run always reaches Inbox. Inbox is a view of the runs. There is no copy and no store of its own.
- **On a result:** report only, which asks no model, or a bot acts on it. That is a card in the bot's Bot Chat that wakes it. It names in `for` the bot that did the run, saved by the server and never read from the report. The report is marked as from outside for good.
- What that answer may do is the narrower of both bots' rights, checked at each call by the function that also checks tasks handed to another bot. It starts no group, sets no schedule and leads to no further follow-up. If the person writes meanwhile, the next answer is theirs, with its normal rights. Until bots can hand each other work, only the bot that did the run can act.
- **A change or a pause** lets a run in progress finish under its old terms. A cancel stops it. Neither has a follow-up.
- A Claude plan is used only if it was picked for that schedule. What OpenAI's rules say about scheduled use of a ChatGPT plan has to be read before this is built.

## 7. Checks without a model

A script on the same clock, as a run without a model. A bot is only asked when the check finds something. It uses commands from stage-4-tasks.md, and nothing of its own to start or stop them.
