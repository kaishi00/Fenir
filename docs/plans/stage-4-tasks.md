# Fenir stage 4 build tasks: tasks, commands and coding

For whoever builds a part. The [plan](https://claude.ai/artifact/QCwqFWtqDebLobaeTU9Wka) says what people see and why. This file fixes what the parts share.

Eric approved the plan on 2026-12-30. Runs with real models and installs on Eric's computers still need their own yes. The rules for every part in [stage-2.md](stage-2.md) hold here too.

## The parts

| Part | Starts | State |
| --- | --- | --- |
| 1. Tasks on the server | First | Built, see below |
| 2. Commands with approvals | After the isolation work has its own account for commands and its box on Linux | Built, see below |
| 3. Coding in a repository | After 2 | Built, see below |
| 4. Screens | After 1 | Built, see below. Commands and code have theirs with their own parts |
| 5. SSH | After 2 | [Section 5](#5-other-machines-over-ssh) |
| 6. Mac and Windows as extra computers, optional | After 3 | [Section 6](#6-other-computers-of-ones-own) |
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
| `part` | the task, or a chat | yes | It goes on, in a new answer: so that none gets too long, or because an answer that waited for the person was ended by a restart |
| `check` | the task | yes | Before it ends, it goes through what was written to it meanwhile. Only if it did something else since it answered that, or was written to again: words that directly answer it have just seen it. After what its bot passed on while it worked, what it did within that same answer counts too, since a model read such words and left them out. Where the bot answered the person, and nothing that it had before it came from outside, the task has the person's own words as theirs (`asked` has the messages), and beside them what the bot passes on. Without those, a real model left out what was passed on in half of the tries. It hears this where it calls `end_task`, which doesn't end it then: a model that had been told to write its last words took itself for finished, and left out what it read after that. If nothing is missing it only ends, and its last words count as they are |
| `how` | the task | yes | It ended without saying how it came out, and is asked once |
| `told` | the task | yes | Its bot passes something on, from the chat in `from` |
| `task` | the chat it belongs to | no | What came of it, or what it waits for |
| `then` | the chat it belongs to | yes | All that were started together have ended, each with its state |
| `limit` | the chat it belongs to | no | All that were started together have used what they may use together |

### Rules

- **An answer that ended isn't work that is done.** A task says how it came out with `end_task`, beside its last words, so it takes no extra request: `done`, `partly` with what is missing, which its report ends with, or `person`, which waits for an answer. One that doesn't say is asked once, and then counts as `partly` with the reason `unsaid`.
- **What stopped stays stopped.** The person writes to it, or asks for it in another chat in their own words, after they stopped it (`resume.ts`). What a file, a page or a bot wants never counts, and nobody is asked because of it. Where no other task is stopped, "go on with that task" is enough, and it goes on at once (Eric, 2027-01-01). Below other text, as in a mail that they pasted, it only gets them a button. Where the person's words could mean the task but don't make it clear, they get a button. It counts for that one stop. Taking it back in the same message, or in a later one that the bot hasn't read yet, counts too. An answer that Fenir began, a restart and a group never have it go on. It counts as ended for its group.
- **Nothing runs twice.** After a restart, the request that was cut off is asked once more, and counted. A tool that was cut off isn't run again: the model hears that nobody knows how it ended. Twice in the same step, so in the same request or in the same call of a tool, and the task waits for the person.
- **A report stays in its task** (Eric, 2027-01-02). The chat has one line for each, its name and how it is, in the answer that started it, and more than three are one line that opens. Its words stand there only where it needs the person or isn't done. The bot gets the whole report, and says what came of it. A task that the person started has its line and no answer. What a scheduled task tells in a chat stands there in full, since no bot says it. What a task says is information for its bot, never the person's yes, and it says how things are, not what the person should do.
- **What tasks came to wakes the bot once.** All that one answer starts share a row in `together`, and `then` says what else the bot does once they have ended. Without it, it only says what came of them, and isn't asked if it has read all of it in the answer that started them. A single one without `then` has the limit of a task on its own. When none is open, `toTell` in `together.ts` finds it, and `tellBots` writes one `then` card. That is the only place that decides when a group is over. It can go on with the one it was told of, as long as that brings something new (`together.ts`, [stage-4-together.md](stage-4-together.md)).
- **No limit on rounds, only on going in circles** (Eric, 2026-12-31: "The goal is to stop demonstrably unproductive work, not interrupt productive work just because an arbitrary number of rounds has passed"). `loops.ts` decides it from what is saved of each step (`step_counts`: what was asked, what came of it, both only as fingerprints) and of each round, so it holds after a restart and costs no request.
  - *New* is a result that this call hadn't given yet, or, where a tool only looks (`looks`), that the tool hadn't given for other words either. Codes in a result don't count. So a change followed by the same test, a new finding and a status that moves are never a loop.
  - With nothing new since, the same call is told so from the second time on and doesn't run a fourth time. Different calls of one tool that bring nothing are told from the third on.
  - Waiting is never a loop (Eric, 2026-12-31: "polling GitHub CI, waiting for a build, and rerunning tests after a code change never count as going in circles"). A tool says with `watches` that what it gives can change by itself. A call of it that worked always runs again, counts for nothing, and is at most told to wait longer. `read` has it for addresses, the browser for opening, reading and finding, and the command tool for every command. A command that ends with an error has worked as a tool: only one that couldn't run failed. Ending a task while a command of its own runs is waiting too (`waits`).
  - What changes something (`acts`) doesn't run twice in a row, and after an unknown outcome not before something else was found out. Commands don't use it, and the browser only for an unknown outcome (`"again"`), since the same command or click can be meant again. They have their own rule for an unknown outcome: the person is asked about the command (section 2), and in the browser the same doesn't run again before the bot did something else, such as looking at the page.
  - The browser's page number says nothing about what is asked (`aside`), so the same click on a page that stays the same is the same call.
  - Ordinary chats have no count of steps either. There, and with the browser, only this rule and the model's room end an answer.
  - After three calls that didn't run, or eight different ones of a tool that brought nothing, the model gets no more tools and says what is in its way. A task then waits for the person like one that asks (`person`). In a chat that is the answer. What the person writes begins anew.
  - A round of tasks brought something if one got done, or did a part, with other words than before. After three in a row that didn't, the bot can't go on by itself. `then` says so from the first on (`idle`).
  - It can't see a loop that is worded in a new way each time and gives other words each time. The limits on tokens hold that.
- **A person hears** of a task that waits at once. Of the others when they end, or in a group once, through the bot's answer.
- **A task gets only what it is about:** its goal, the person's words that led to it, and its tools. No personality, no profile, no memory, nothing else of the chat. The bot puts into the goal what matters.
- **A finished task can be asked something** and answers there. If it did no work for that, its state stays as it was.

| What | Value |
| --- | --- |
| Running at once, of one person | 8, and the person can change it. The others wait for their turn. One that waits for something takes no place |
| Open at once, of one person | No limit |
| Tokens of a task on its own | 2,000,000. What a provider reused counts a tenth |
| Tokens of tasks for one thing, together | 4,000,000. None of them has a limit of its own |
| Steps in one answer | 8,000 tokens, or a quarter of the model's room if that is less |
| The goal | 8,000 characters |

The person changes both numbers of tokens, or takes them away, for one of them or for all. One that they changed for a task or a group itself stays when they change it for all. At the number a task waits with all that it did, says how much it used, and goes on from there with more. No number of tasks or of rounds ends work: only work that gets nowhere is ended.

### Routes

| | |
| --- | --- |
| `GET /v1/tasks` | `before`, `bot`, `from`, `words`, `open`. Says `atOnce` too |
| `PUT /v1/tasks/at-once` | `n` |
| `PATCH /v1/tasks/budget` | `one` and `together`, in tokens, or null for no limit. Counts for the next ones, and for those that there are, unless the person gave them a number of their own |
| `POST /v1/tasks` | `id`, `from`, `goal`, `title`, `most`, `skills`. The same ID never starts two |
| `PATCH /v1/tasks/:task` | `most` |
| `POST /v1/tasks/:task/stop` | |

Reading a task, writing to it, its model and deleting it go through the routes of chats. The first page of `GET /v1/chats` has all open tasks, so an app knows them without asking for more.

### For the parts that come after

- **A tool that a task may use** has `work: true`. Bots are offered `start_task` and `tasks` only once there is such a tool, since a task without tools could do nothing that an answer can't. None had it when this was built. Web search, files, skills and commands set it. With `work: "only"`, ordinary chats don't get it.
- **A new kind of card** needs its words in `fromCard` (`context.ts`) and its type in `packages/protocol/src/app.ts`. An app that doesn't know it shows nothing. `chats.showsCard` looks up what it shows at reading time.
- **Web and files work in a task.** `work: true` on a tool gives it to tasks, and lets a bot start them while that tool is there in its chat. `work: "too"` is for one that a task has as well but isn't worth starting for alone, such as `read`. A task may open what the chats that it came from, or that told it something, may open. It gets the codes of the files that came with the messages it was started from. One whose newest message has a file on its way gives up its place until that is there, and goes on without a file that failed.
- **What a chat may do is checked at each call of a tool,** in one place, and not only by which tools it is offered. For commands that is `levelOf` in `command-tool.ts`. Two rules of Eric's come in there with the work on [tasks together](stage-4-together.md): a task that has ended answers a question without changing anything, and work handed to another bot may do only what both bots may do, unless Eric made an exception.
- **A command's output of up to 8,000 bytes goes to the model unchanged.** A longer one is shortened once, and its first lines say how much is shown, the code to read on with, and whether reading on is needed or what was left out only repeats what is shown. What was too long to keep is named with its line numbers, there and in every search. Both are Eric's points. Part 7 counts how often a model reads on and how long it takes, against the full output, before the wording is settled.
- **The command tool waits a moment for the whole output.** `commands.queue` takes the chat, and `commands.view` gives the reading code at once and, after the end, `whole`: `shown`, `coming`, `saved` or `lost`. The result itself has only the beginning and the end of a longer output, so the shortened text is made from the saved one. `lost` is for good, and the bot is told so.
- **What was forgotten:** a report repeats a task's words, and a title can say what the task is about. So a report is made from what models may still read, and a title that names it hides all of the goal. Something new that repeats a task's words has to go through `readable` or `titleFor` too.
- **Skills:** the list of a bot's skills is in `taskSystem` as it is in `systemOf`. `work: "learning"` on a tool gives it to a task only while it answers `/learn`, see [stage-3-skills.md](stage-3-skills.md), part C.

### Tests

- [x] Started, steered, stopped and continued, each result once. `packages/server/test/tasks.test.ts`
- [x] Three side by side, one steered and one stopped, with the server killed twice midway: nothing ran twice, and the stopped one stayed stopped.
- [x] Done, partly done, needing the person, and not saying so. A question to an ended one changes nothing.
- [x] A bot that Fenir woke can't have a stopped one go on. Asked by the person for exactly that it can, and asked for something else it can't, whatever it read. `packages/server/test/resume.test.ts`, `authority.test.ts`
- [x] A group of three, one failed and one stopped: one answer, with all three named, also after a restart in between.
- [x] What is forgotten while a task writes, or is in its title, reaches no model afterwards.
- [x] One that can't begin leaves its place to the next, and a notification says what a task needs.
- [x] Nobody in a household can see, start, change or stop another's, and four of one person's don't hold up another's. `gate/cases/tasks.ts`
- [ ] With real models: whether they start tasks when it helps, and say honestly how one came out. That is part 7.

## 2. Commands with approvals

`packages/server/src/command-tool.ts` is the tool `run`, for chats and tasks alike. It asks through `approvals.ts`, runs through `commands.ts`, and gives a long output shortened by `shorten.ts`.

### What a bot may do

| The setting, for each bot | Asks | Reaches |
| --- | --- | --- |
| `off` | | It has no such tool |
| `contained`, which every bot starts with | Before an address in the home, and before each site while the bot may not use the web | The folder of its chat, public sites while the bot may use the web, and what was allowed |
| `ask`, only for the owner's | Before every command that isn't always allowed | All that the owner's account on that computer can |
| `trusted`, only for the owner's | Never | The same |

`levelOf` is the one place that says so. Changing the setting takes back what is still asked, and it is looked up again when a command starts, as is every site that wasn't just asked about. Whatever is saved, nobody but the owner gets more than a box, and not the owner either where the server's own account runs the commands, since they could read everyone's data.

### Rules

- **A yes is for what was shown.** The question and what will run are saved together before anyone sees it (`later`). Changed by one character, it is another command. "Always" is for exactly this command, or for one site, never for a pattern, and can be taken back at the bot.
- **Nothing written is a yes.** A message to a bot that waits means no, whatever it says. What a page or a file says never counts.
- **A question has no time limit,** gives a task's place to another meanwhile, and is still there after a restart. Then a yes starts the command, and the bot goes on in a new answer.
- **The end of a wait isn't the end of a command** (Eric, 2027-01-02: "A disconnected observer isn't a failed command"). A restart, a computer out of reach and something new that was said all end only the wait. The bot hears that the command goes on, not to run it again, and its code. The step isn't a failed one, for the person and for a bot that looks at the task (`waited.ts`). One whose end nobody knows is said to be that.
- **A command gets its ID before it is asked about,** and an ID starts one command once.
- **After a minute the bot hears that a command still runs,** with a code to wait for it, read it or stop it. It runs until it ends, unless the bot gave it a time or the owner set one for that person. The command goes on when the server stops.
- **While it runs, the bot sees what it has printed** (`so-far.ts`, on the server and in the runner), each time that it hears that it still runs. With `soon` it hears that as soon as something was printed, such as a link and a code to sign in with, and with `after` it gets only what is new. Of more than 8,000 bytes it gets the beginning, the end, and where to read on. That place also counts once the command has ended: the bot gets what came after it, and the piece of the saved output to read on with. Its computer is asked only when the bot looks, and for another machine over a connection of its own. Nothing more is written to a disk, and looking changes nothing about the command. Once the person had something forgotten, what such a command printed isn't shown any more.
- **The person can save all that a command printed,** with a link in its card, if it is longer than what the card shows.
- **What is forgotten** goes from a command that has ended and a question that was answered at once, and from those still open as soon as they are over. What was always allowed and has it in its text is asked about again.
- **Stopping the answer or the task stops the command** that it waits for. A task can't say that it is done, or partly done, while one of its commands runs.
- **When nobody knows how one ended,** a contained one could only change its folder, so the bot looks there. Otherwise the person says that it worked, has it run again, or leaves it. Fenir never decides that.
- **An exit code other than 0 is an answer, not a failed call of the tool.** Waiting for a build and running tests again are ordinary work and never count as going in circles.
- **What is forgotten** goes from the command, from what it printed and from the question too, once it has ended.

### Left open

- A command that ends after the chat's answer changes what the person sees, but doesn't wake the bot.
- The folder of a chat that was deleted stays on the computer. That belongs to the isolation work.

### Tests

- [x] A chat runs a command, a yes runs exactly what was shown, and a changed one is asked about again. `packages/server/test/run.test.ts`
- [x] A page's text, a member and a guest get none through. `packages/server/test/authority.test.ts`, `gate/cases/browser.ts`
- [x] Long ones, a restart while one runs and while a question waits, and an end that nobody knows.
- [x] In its box a real command changes nothing outside its folder.
- [x] What one has printed so far: in pieces, much of it, after a lost connection, and never to another person. `packages/server/test/so-far.test.ts`, `packages/runner/test/so-far.test.ts`
- [ ] With real models: whether they read on when it is needed. That is part 7.

## 3. Coding in a repository

| Where | What |
| --- | --- |
| `packages/server/src/code/work.ts` | The records: repositories, and for each task its copy. It decides when one is made, cleared and made again, and who may do what with the changes |
| `packages/server/src/code/adding.ts` | How a bot gets to a repository that isn't there yet, and when it asks |
| `packages/server/src/code/tools.ts` | What a bot has in such a task, and nowhere else: `read_file`, `search_files`, `edit_file`, `write_file` and `repository` |
| `packages/runner/src/code.ts` | Git, as the account that runs that person's commands. It keeps a store of its own for each repository |
| `packages/runner/src/desk/` | A small helper in the box that touches the files of a copy |
| `packages/web/src/chats/code.tsx`, `settings/repositories.tsx` | The changes beside a task with "Looks good", and the repositories |

### Rules

- **Nothing outside the box runs Git in a copy.** The helper in the box puts the changes in a bundle, and the runner reads that into its own store, with hooks and filters off. What stands in a copy is only data there.
- **A state has a name:** the commit that all of it comes to, with what wasn't committed. The list, each file, a question and "Looks good" say which one they mean. If there is another by then, nothing is done. A question about a push names the address where it goes at that moment, and the yes is for that one.
- **Asked again, nothing is done twice.** Bringing in, pushing, opening and merging first look whether it was done.
- **The owner's own folder** changes only by a merge that Git itself calls safe. Else the branch is brought in, and the person hears why. Their own hooks don't run. If their settings have Git run programs on files, only the branch is brought in too.
- **Files need no question,** whatever is chosen for commands, because they are touched in the box. The set-up command runs once for each copy, without a question: outside the box only for a bot that may do everything without asking, because it runs what is in the repository and the bot can have changed that. If it fails the bot hears that and goes on.
- **Sites of a repository** need no question in its tasks. Each begins with the usual registries of packages. They are what its commands and its set-up command reach while the bot may not use the web. With the web, all public sites are open anyway.
- **After 14 days** without use a copy goes, to save room on the disk, once all changes to the code were saved. Files that Git ignores aren't saved, and the bot is told so. Each repository has its own number of days, and without one its copies stay as long as their tasks. The next message makes it again, from what was saved, or from the newest state if all of it was brought in or merged.
- **Members and guests** add addresses only, get their changes as a download, and never push.
- **A bot adds a repository itself if the person named it** (Eric, 2027-01-01): its folder or address stands in their own words in that chat. One that it has from a page, a file or its own guess needs their yes first, unless the bot may do everything without asking. Nothing is read there before that. An address that is there already, however it is written, is used as it is.

### Left open

- Files that Git LFS keeps elsewhere, and submodules, aren't fetched into a copy.
- What GitHub's checks say of a pull request doesn't wake the bot.
- A pull request is opened with the program `gh` on Fenir's computer. Without it the person gets a link that opens one.

### Tests

- [x] Two tasks change one repository at once, and its folder stays as it was until "Looks good". `packages/server/test/code.test.ts`, `e2e/web-code.test.ts`
- [x] One whose copy was cleared goes on with all its changes.
- [x] Hooks, settings, filters and links that were planted in a copy do nothing outside it. `packages/runner/test/code.test.ts`
- [x] Nobody reaches another person's repository, copy or changes. `gate/cases/code.ts`
- [ ] With the real GitHub, and with real models. That is part 7.

## 4. Screens

`packages/web/src/chats/tasks.tsx` has all of it.

- **Beside a chat,** where the profile opens too: all tasks of its bot, whichever chat they came from. Those that need the person first, then the other open ones, then the finished ones. Each has its sign and what it wrote last (`last` in `Task`). A search looks at what is here at once and then asks the server, which also looks in what was said in them.
- **In a task,** one line above the message box says what it is doing or needs, with "Stop the task", and "Allow 2 million more" and "No limit" when its tokens are used up. The message box has no button to stop only the answer there.
- **On Home,** the open ones of all bots.
- **`status.tsx` alone picks a sign,** also for tasks (`taskSays`).
- **Saved on the device:** the tasks that were loaded stay, as chats do. After everything had to be loaded again, a page of the list says which of them are gone (`putTasks`).
- **New things that a task shows,** such as changes to code, go into the task's own chat or its profile (`AboutTask`), not into the list.

## 5. Other machines over SSH

| Where | What |
| --- | --- |
| `packages/runner/src/ssh.ts` | How a machine is reached and looked at, Fenir's own key, and what the owner's SSH settings suggest |
| `packages/runner/src/far.ts` | One command there: started once, followed, and its result picked up |
| `packages/server/src/machines.ts` | The machines that the owner added. `command-tool.ts` asks before a command there |
| `packages/web/src/settings/machines.tsx` | Adding, looking again, confirming another identity and removing |

### Rules

- **Only the owner has machines.** `machines.ts` gives nobody else any, `limits.ts` refuses the command, and a runner for everyone else refuses it too.
- **Keys stay with the runner on Fenir's own computer.** It uses the owner's SSH as it is. When none of their keys is let in, it makes one of its own in its folder and gives the line to add. The server only has a machine's address and its public key.
- **A machine has to show the key that the owner saw,** whatever else that computer's SSH knows of its name. Another key gets no command until the owner confirms exactly that one.
- **Fenir's own computer can be one of them** (Eric, 2027-01-01), for bots that may run commands outside the box there, which is the same setting as without SSH. It can be another account, such as root, so the page says what that means. A bot that stays in the box has no use of it, also where "always" was given before, and where Fenir and its commands have one account it can't be added. It is known by its SSH key, looked at when it is added and when another identity is confirmed.
- **A command goes on there by itself** in `~/.fenir/commands/<its ID>`. Every connection tries to start it, and the folder `run` in there, which can be made only once, lets one start count. Its time limit is kept there too.
- **Nothing is started again on a guess.** `sent.json` is written before anything goes there, with which start of the machine it was. If `run` is gone after that, though it was seen there or the machine started anew meanwhile, how it ended is unknown, and the person is asked. `run` is on the disk there before the command begins.
- **A machine that is away ends nothing.** Fenir tries again, later each time. What wasn't sent begins once the machine is back, if the person still allows it: the runner asks the server again at that moment. What was sent is picked up whenever that is. Only another identity ends it, or the person.
- **A stop stays** until the machine says that it is over there, also after Fenir started anew. The card says that it isn't confirmed. The person can stop waiting for it: then how it ended is unknown, and Fenir still goes on trying.
- **A folder there goes only once its result is saved here.** If the connection is lost just then, the next command there removes it.
- **A runner that comes back** gives such a command a new holder, which follows it. One that wasn't seen there yet could still start, so the server is asked first.
- **A machine without an ordinary shell,** such as a router, gets the command as it is, and only once it let Fenir in and the server said then that it still may run. If the connection is lost there, how it ended is unknown. SSH sends such a command as soon as it is let in, so it connects only to Fenir's own process (`between.ts`), which passes on what it can show to be from before that and holds back the rest until the server answered. Without that process there is no connection, and if it can't tell, such as with a full disk, it holds back too. With `ProxyUseFdpass` in the owner's settings only SSH can take the connection. There it connects without a command first, and sends the command through that open connection after the answer, or not at all.
- **A question names the machine and shows the command.** "Always on this machine" counts for one bot until it is taken back or the machine is removed.

### Values

Between two tries 1, 2, 4 seconds and so on, at most a minute, without an end. There the machine says something at least every ten seconds, and a connection that is silent for a minute is made anew.

### Left open

- No passwords: a command that asks for one fails, as `sudo` does. A key with a passphrase works only with an agent that the runner can reach.
- A machine that ends everything of an account when its last connection closes ends such a command too. Then how it ended is unknown.
- `pull`, `push` and files between the two computers have no tool. A bot uses commands for them.

### Tests

- [x] The connection cut at many moments, Fenir started again, a holder killed: it runs once and its result comes. `packages/runner/test/machines.test.ts`, `packages/server/test/machines.test.ts`, `e2e/web-machines.test.ts`
- [x] Another identity, a machine that is away before the command is sent, while it runs and while it is to be stopped, and a folder that is gone there or has lost its `run`, as after a power cut.
- [x] Nobody but the owner reaches a machine or hears of one. `gate/cases/machines.ts`
- [x] Tried by hand with BusyBox in place of the usual programs, as many a NAS has them, and without `setsid`, as on a Mac.
- [x] From a real PC to a real Mac, by `scripts/stage4/other-machine.ts`: ten minutes long, with the connection cut twice and Fenir started again meanwhile.
- [x] That Mac started anew while a command ran: it ran once, and its end is unknown.
- [ ] With a real NAS.

## 6. Other computers of one's own

A Mac or a PC that someone in the household pairs, for work that Fenir's own computer can't do, such as building an iPhone app. Fenir is complete without one.

| Where | What |
| --- | --- |
| `packages/server/src/computers.ts` | Whose computers there are, the code with a name, and removing one |
| `packages/server/src/code/trips.ts` | A task's work goes there before the command, and what changed comes back after it |
| `packages/server/src/command-tool.ts` | Finds the computer by the name that a bot gives, in the same place as a machine over SSH |
| `packages/runner/src/code.ts` | Lays the work down there and packs what changed, in parts of 512 KB |
| `packages/web/src/settings/computers.tsx` | Adding one with a name and a code, whether it is there, and removing it |

### Rules

- **Everyone can pair their own,** and only their own bots use it. Nobody else hears of it, and a member's or guest's bots stay in the box there too.
- **From a computer of their own they can reach what is around it** (Eric, 2027-01-01), such as a NAS. The bot names it in `sites`, and its person is asked as for any site, with the computer's name. A yes counts from that computer alone and is forgotten with it. Whole networks and patterns can't be named. Fenir's own computer never opens: with each such command the server sends where Fenir is (`near`), and the filter on that computer closes those addresses and names whatever was allowed. If Fenir itself runs there, `localhost` is closed too. A runner that doesn't know `near` yet opens nothing in the home. Where Fenir runs in a container such as Docker's, it can't tell which address in the home is its computer's, so there this stays closed until its owner can say it (a setting to build with that deployment). A device in another home that happens to have the same private address as Fenir's computer can't be reached either. This guards against what a bot does, not against the person, whose computer it is.
- **The bot's setting counts there as it does here.** With "Ask first" it asks about each command, with the computer's name. "Always" is for exactly this command, on this computer, with what it reaches. As on Fenir's own computer it counts in all of the bot's chats, and it ends when the computer is removed.
- **A name is one computer's.** Two computers or machines of one person never have the same.
- **A command for a computer that is away waits** and says so. It starts once, when that computer is back.
- **A task's work goes along by Git:** its commits and what isn't committed yet. What Git ignores stays where it is, and the bot is told.
- **Files that the owner listed for a repository go there too,** such as `.env` (Eric, 2027-01-01). They come from the owner's folder when a task's first command begins there, as they do for its copy here, and only to that person's own computers. What is changed in them stays there. They pass through the server, which keeps none of it.
- **What changed there comes back into the task's copy.** A file whose same places changed here meanwhile isn't overwritten. The other version comes along as a commit in the task's copy. The bot is told which files and how to see them, and the next command there has what is here.
- **Several commands of a task can run there at once,** such as an app and the tests that try it. They share their files there. What the others changed comes here before a new one begins, and only files that differ change under them.
- **What can pass ends no trip,** such as a lost connection to either computer, or another command that keeps changing the same files. Fenir tries again, later each time and at most a minute apart, and says what it waits for. The person or the bot can stop it. Then it says what came by then, and the rest comes with the next command there, before anything is written over.
- **Nothing that something writes meanwhile is lost,** here or there. Each file is taken away, looked at once more and replaced. If it was changed just then it stays, and the rest waits.
- **A command begins with the newest state of the task's copy,** the one when its files go there and not when it was asked for.
- **A trip goes on after a restart of Fenir** from the step it had reached. The command itself is started once, as everywhere.
- **Fenir there reaches the server only over https.** The page asks for that address if it was opened without encryption.

### Left open

- It works only while its window is open there. Starting by itself belongs to the installer, stage 5.
- The repository's set-up command doesn't run there by itself. The bot is told to.
- If that computer restarts while a command runs, how it ended is unknown.
- On Windows a task's commands can read the files of the same person's other tasks there, and can't change them. Another person's stay closed.

### Tests

- [x] Work goes there, a command changes it, and it comes back, also with a change here meanwhile and with Fenir started again. `packages/server/test/computers.test.ts`
- [x] Away, back, and removed. The same file.
- [x] Nobody reaches or hears of another's. `gate/cases/runners.ts`
- [x] Adding one on the page. `packages/web/test/machines.spec.ts`
- [x] With a real Mac and a real PC, by `scripts/stage4/other-computer.ts`.

