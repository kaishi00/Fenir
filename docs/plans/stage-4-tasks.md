# Fenir stage 4 build tasks: tasks, commands and coding

For whoever builds a part. The [plan](https://claude.ai/artifact/QCwqFWtqDebLobaeTU9Wka) says what people see and why. This file fixes what the parts share.

Eric approved the plan on 2026-12-30. Runs with real models and installs on Eric's computers still need their own yes. The rules for every part in [stage-2.md](stage-2.md) hold here too.

## The parts

| Part | Starts | State |
| --- | --- | --- |
| 1. Tasks on the server | First | Built, see below |
| 2. Commands with approvals | After the isolation work has its own account for commands and its box on Linux | |
| 3. Coding in a repository | After 2 | |
| 4. Screens | After 1 | |
| 5. SSH | After 2 | |
| 6. Mac and Windows as extra computers, optional | After 3 | |
| 7. Tried with real models | After 4, with Eric's yes to its tokens | |

**Not here:** tasks that wait for each other, tell each other what they found or start helpers, and work handed to another bot. They have [a plan of their own](https://claude.ai/artifact/MN1MDmkF4YuaAv3L64WckH), which Eric approved the same day. Reminders and schedules too. Leave no stubs.

## 1. Tasks on the server

A task is a chat of the kind `task` that belongs to another one, its `parent`, and goes with it. The answer loop is the same as everywhere. `packages/server/src/tasks.ts` says where a task is different, and `tasktools.ts` has what a bot can do with them.

### What is saved

- **`tasks`** has the state, why it waits, its limit and its group. The state changes in the same transaction as what led to it. So a task that runs always has something to answer, and after a restart that is all it takes to go on.
- **Fenir's own messages** have the sender `fenir`, a `card` that says what they are, and `wakes`: whether the bot is to answer. Nothing that Fenir or a bot says is ever saved, shown or sent to a model as the person's words. A person's words are never put in short, and what their bot passed on stands apart from them. Only if all of it takes more than a quarter of the model's room are the longest cut.

| Card | In | Wakes | Means |
| --- | --- | --- | --- |
| `goal` | the task | yes | It begins. The text is what it is to do |
| `part` | the task | yes | It goes on, in a new answer so that none gets too long |
| `check` | the task | yes | Before it ends, it goes through what was written to it meanwhile |
| `how` | the task | yes | It ended without saying how it came out, and is asked once |
| `told` | the task | yes | Its bot passes something on, from the chat in `from` |
| `task` | the chat it belongs to | no | What came of it, or what it waits for |
| `then` | the chat it belongs to | yes | All that were started together have ended, each with its state |
| `limit` | the chat it belongs to | no | All that were started together have used what they may use together |

### Rules

- **An answer that ended isn't work that is done.** A task says how it came out with `end_task`, beside its last words, so it takes no extra request: `done`, `partly` with what is missing, which its report ends with, or `person`, which waits for an answer. One that doesn't say is asked once, and then counts as `partly` with the reason `unsaid`.
- **What stopped stays stopped.** The person writes to it, or tells their bot to go on with it. A bot can't do that in an answer that Fenir began, and a restart and a group never do. It counts as ended for its group.
- **Nothing runs twice.** After a restart, the request that was cut off is asked once more, and counted. A tool that was cut off isn't run again: the model hears that nobody knows how it ended. Twice in the same step, so in the same request or in the same call of a tool, and the task waits for the person.
- **Several for one thing wake the bot once.** `start_task` has `then`. Tasks of one answer with it share a row in `together`. When none is open, `toTell` in `together.ts` finds it, and `tellBots` writes one `then` card. That is the only place that decides when a group is over. An answer that Fenir began can't start another group. It can go on with the one it was told of, twice (`together.ts`, [stage-4-together.md](stage-4-together.md)).
- **A person hears** of a task that waits at once. Of the others when they end, or in a group once, through the bot's answer.
- **A task gets only what it is about:** its goal, the person's words that led to it, and its tools. No personality, no profile, no memory, nothing else of the chat. The bot puts into the goal what matters.
- **A finished task can be asked something** and answers there. If it did no work for that, its state stays as it was.

| What | Value |
| --- | --- |
| Running at once, of one person | 4 |
| Open at once, of one person | 40 |
| Tokens of one task | 2,000,000, and the person can change it. What a provider reused counts a tenth |
| Steps in one answer | 8,000 tokens, or a quarter of the model's room if that is less |
| The goal | 8,000 characters |

How many run at once becomes a setting with part 4.

### Routes

| | |
| --- | --- |
| `GET /v1/tasks` | `before`, `bot`, `from`, `words`, `open` |
| `POST /v1/tasks` | `id`, `from`, `goal`, `title`, `most`. The same ID never starts two |
| `PATCH /v1/tasks/:task` | `most` |
| `POST /v1/tasks/:task/stop` | |

Reading a task, writing to it, its model and deleting it go through the routes of chats.

### For the parts that come after

- **A tool that a task may use** has `work: true`. Bots are offered `start_task` and `tasks` only once there is such a tool, since a task without tools could do nothing that an answer can't. None had it when this was built. Web search, files, skills and commands set it. With `work: "only"`, ordinary chats don't get it.
- **A new kind of card** needs its words in `fromCard` (`context.ts`) and its type in `packages/protocol/src/app.ts`. An app that doesn't know it shows nothing. `chats.showsCard` looks up what it shows at reading time.
- **A command that still runs, and an approval that waits,** belong to the task's saved state. `end_task` with `done` has to be refused while there is one.
- **Web and files work in a task.** `work: true` on a tool gives it to tasks, and lets a bot start them while that tool is there in its chat. `work: "too"` is for one that a task has as well but isn't worth starting for alone, such as `read`. A task may open what the chats that it came from, or that told it something, may open. It gets the codes of the files that came with the messages it was started from. One whose newest message has a file on its way gives up its place until that is there, and goes on without a file that failed.
- **What a chat may do is checked at each call of a tool,** in one place, and not only by which tools it is offered. Part 2 builds that. Two rules of Eric's come in there: a task that has ended answers a question without changing anything, and work handed to another bot may do only what both bots may do, unless Eric made an exception.
- **A command's output of up to 8,000 bytes goes to the model unchanged.** A longer one is shortened once, and its first lines say how much is shown, the code to read on with, and whether reading on is needed or what was left out only repeats what is shown. What was too long to keep is named with its line numbers, there and in every search. Both are Eric's points. Part 7 counts how often a model reads on and how long it takes, against the full output, before the wording is settled.
- **The command tool waits a moment for the whole output.** `commands.queue` takes the chat, and `commands.view` gives the reading code at once and, after the end, `whole`: `shown`, `coming`, `saved` or `lost`. The result itself has only the beginning and the end of a longer output, so the shortened text is made from the saved one. `lost` is for good, and the bot is told so.
- **What was forgotten:** a report repeats a task's words, and a title can say what the task is about. So a report is made from what models may still read, and a title that names it hides all of the goal. Something new that repeats a task's words has to go through `readable` or `titleFor` too.
- **Skills:** the list of a bot's skills goes into `taskSystem` as it does into `systemOf`.

### Tests

- [x] Started, steered, stopped and continued, each result once. `packages/server/test/tasks.test.ts`
- [x] Three side by side, one steered and one stopped, with the server killed twice midway: nothing ran twice, and the stopped one stayed stopped.
- [x] Done, partly done, needing the person, and not saying so. A question to an ended one changes nothing.
- [x] A bot that Fenir woke can't have a stopped one go on. In an answer to the person it can.
- [x] A group of three, one failed and one stopped: one answer, with all three named, also after a restart in between.
- [x] What is forgotten while a task writes, or is in its title, reaches no model afterwards.
- [x] One that can't begin leaves its place to the next, and a notification says what a task needs.
- [x] Nobody in a household can see, start, change or stop another's, and four of one person's don't hold up another's. `gate/cases/tasks.ts`
- [ ] With real models: whether they start tasks when it helps, and say honestly how one came out. That is part 7.
