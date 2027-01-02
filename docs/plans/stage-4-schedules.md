# Fenir stage 4 build tasks: reminders and scheduled tasks

For whoever builds a part. The [plan](https://claude.ai/artifact/CmB4zeYRHjSUzfwJW5WJT3) says what people see and why. This file fixes what the parts share.

Eric approved the plan on 2026-12-30, with changes that are in it. Runs with real models still need Eric's own yes. The rules for every part in [stage-2.md](stage-2.md) hold here too.

**Words.** A *scheduled task* is the standing order, `schedule` in code and never "task". Each time it is due it starts a task, called a *run*. A *reminder* is a schedule that only says its words.

## The parts

| Part | Starts | State |
| --- | --- | --- |
| 1. Reminders on the server | After tasks on the server | Built, see below |
| 2. Reminders on screen: the card with its buttons, "Coming up", the question about a new time zone | After 1 | Built, see below |
| 3. Scheduled tasks: runs, where they go, a bot that acts on a result | After 1, and once a bot has tools for tasks | Built, see below |
| 4. Their screens, and Inbox | After 3 | Built, see below |
| 5. Scheduled coding tasks | After coding in [stage-4-tasks.md](stage-4-tasks.md) | Built, see section 8 |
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
- **A bot's change counts at once only with the person's own words for it,** in what they wrote since the last answer, in an answer that they began. If something from outside is in the chat, those words also have to name what it is about. What neither they nor the answer before name is refused there without a card, since most likely only a page wants it, and the bot can offer it in words. Otherwise it is `proposed`, or waits in `wants`, and nothing comes of it before they agree. A bot's change can be taken back once.
- **Forgetting** doesn't stop a reminder. It still comes to the person with its words, and no model reads them.
- **Two things at once:** an answer to a bot can name the `version` that the person saw, and is refused if there is a newer one. Putting off and marking done count as changes.

| What | Value |
| --- | --- |
| Shortest repeat | 1 minute, since times are set by the minute |
| Longest text | 500 characters |
| The tool's description | at most 430 tokens |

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

## 3. Scheduled tasks on the server

A schedule with a `job` starts a task each time, and its `words` are what the task is to do. The clock, the time zones, consent, changes and undo are those of reminders. `packages/server/test/runs.test.ts` has the cases.

### What is saved

- **`schedules.job`**: `title`, `to` (where the result goes), `act` (what the bot does with it, or null), `tell` (each time, only what is new, or once and then it ends) and `model` (null for the bot's own).
- **A run is a row in `comings`** with `task`, its chat. The row and the chat are one transaction, and the chat's ID is made of the person, the schedule and the moment, so none begins twice. `reaches`, `act` and `tell` are copied into the row, so a run ends as it was set when it began. `old` says that the schedule was changed meanwhile, `how` how it came out, and `tried` that the person had it done beside its times.
- **Execution, delivery and what follows are apart:** the state is in `tasks`, `delivered` says when the result went out, and `acted` names the message that asked the bot to act. All three change in the transaction in which the task ends.
- **Inbox is `comings.inbox`**, a view of the runs. The conversation is the run's own chat, with its own read state. There is no copy.

### Rules

- **A run is its bot's own work.** Unlike a task from a chat it has the bot's personality and instructions, what the person wrote about themselves, and `search_memory`. Its parent is the Bot Chat, so it stays when the chat it was asked for in goes.
- **One at a time.** While a run of a schedule is open, also while it waits for the person, the next time waits for it. Once it is over, the newest that came up meanwhile is done once, or none if `missed` is `skip`, as with what Fenir misses while it is off. Until then it counts as `skipped`. One whose words were forgotten stays that.
- **Where it goes:** Inbox by default, the chat it was asked for in, the Bot Chat, or only its history, where it isn't news. One that failed or waits is in Inbox whatever was set. What the person has a run do later, in its own chat, stays there.
- **Report only asks no model.** With `act`, a card `result` in the Bot Chat wakes the bot, once. It holds what was agreed, and in `for` the bot that did the run, which the server writes. The report has the outside mark 2 for good.
- **Another bot can act on it,** in its own Bot Chat (`by` in `job`, and in `comings` for the run under way). In the card `for` is then still the bot whose run it was, and `by` the one that acts. That one answer may do only what both bots may, by the same rule as work that is handed over: `beginsFor` in `handing.ts` saves for whom it is in `works_for`, and `worksFor` reads it. Tasks it starts, the answer that goes on with those, and runs it sets up have both bots' rights too. The next answer, which the person began, has its own bot's again. "Always" is then for these two bots, and "in this chat" isn't offered. What it sets up stays with the first bot and comes back to the one that acts, and a command in it needs the person's yes where the two bots may do different things with commands. It can't hand the work on to a third bot, and only the person chooses who acts. If that bot is deleted, the result goes to Inbox and says so. If the first one is, what was left of its work may do nothing more.
- **That answer goes on with the work.** It sets, changes and cancels schedules and starts tasks for what was agreed, without asking (Eric, 2027-01-01). What it is for comes from what the person set or agreed to, `covers` in `follow.ts`, however many follow-ups lie between, and never from the result. What only the result wants is refused, without a card. A change on a result keeps in `agreed` what the person had agreed to, so the bot's own words never widen it. Once the person pauses or cancels it (`ended`), takes `act` away or has it forgotten, nothing follows any more from it or from what was set for it, also from an answer that is under way, and only they turn it on again or have the same set for the same moment again. Canceling it cancels what was set for it, and taking back a bot's cancel brings both back. What the person set by themselves is never changed on a result: a card asks them if it is about the same thing, and it is refused if not. Where several results came before one answer, each follow-up belongs to the one that says the most of it, and its result goes where that one's goes. `parent` is the one whose result led to it, and its settings count unless the bot says otherwise, its model included. The person changing it makes it theirs. Whoever builds handing work to another bot adds `mayRun` with `for`, and only then can another bot be picked. If the person writes meanwhile, the next answer is theirs, with its normal rights.
- **Nothing is set twice.** The same moment for the same purpose, with the same words or the same name, is the one there is, also when another result asks for it again, names another time zone or moves one there.
- **Only looks that lead nowhere are held back.** There is no limit on how many follow-ups there are, how soon or for how long. When the last three found the same within a day, the next one waits twice as long as the one before, an hour at most, and there is one of them. Anything new ends that, and a number is something new, a time on the clock isn't. What a bot had repeat by the minute waits in the same way, and what the person set keeps its times. Rounds of tasks that bring nothing new end as `loops.ts` says.
- **It can stay quiet.** With `tell` other than always, a run may end with `nothing`. Then it stays in its history, read, without a notice, and its bot doesn't act on it. With once, the first run that ends as done ends the schedule. One that did only part of its work, or was only tried, doesn't.
- **It knows its last report.** A run's first message holds what the one before had said, at most 4,000 letters, as a model may read it by then, without what was said there later. If that had an outside mark, so has the run.
- **Failures in a row pause it,** after three unless the person sets another number or never (Eric, 2027-01-01), and the last one says so in Inbox. The number is the person's, for all of their scheduled tasks. A change, a pause or a good run begins the count anew. A tried one doesn't count.
- **Runs are work like any other** (Eric, 2027-01-01). They take all the places for tasks that a person has set, in the order in which they came, and all of a limit on a shared model. Nothing is kept aside for what the person starts themselves.
- **A change or a pause** lets a run end under its old terms, and a cancel stops it. `act` is dropped in each case.
- **Each goes with the model that the person picked for it in the form or named in the chat, or else the one for its bot's tasks, or else the one that set it:** the model of the chat in which a bot did, which stays with it, or its bot's if the person set it in the form. A Claude or ChatGPT plan counts like any other model and needs no pick or yes of its own. A name that fits several or none is told to them, never guessed, and what a bot read can't choose one. The form says when a plan is used (Eric, 2027-01-01). Anthropic's and OpenAI's pages, read on 2026-12-30, say nothing about scheduled runs in an app like this. OpenAI recommends a key for work by program.

### Routes

| | |
| --- | --- |
| `job` in `POST` and `PATCH /v1/schedules` | `title`, `to`: inbox, chat, bot-chat or history, `act`, `tell`, `model`. A reminder never becomes a scheduled task, or the other way round |
| `POST /v1/schedules/:schedule/turn` | `what`: also `try`, which does it once now and moves none of its times |
| `GET /v1/schedules/:schedule` | Also `used`, about how many tokens its runs of the last 30 days took, without those that were deleted and without what followed from them |
| `GET /v1/schedules` | Also `fails`, after how many failures in a row one is paused, or null for never |
| `PUT /v1/schedules/fails` | `fails`: from 1 on, or null |
| `GET /v1/inbox` | `before`. The runs, those that nobody has read first, each with its chat and the first of its bot's last words, `said`, which are read from the chat. Reading, answering and deleting one go through the routes of chats |

The tool `reminder` has `task` for it, and is at most 430 tokens.

## 4. Scheduled tasks and Inbox on screen

- **Inbox** is `/inbox`, on the menu with how many nobody has read (Eric, 2026-12-31). Home has its last three once there is something in it. Whether one is new is the run's own read state, so opening it on one device reads it on all. New ones come first, and all keep their places while one looks.
- **An item is the run's conversation.** Its first message leads to its schedule, by `task.schedule` of the chat.
- **`/coming-up/<schedule>`** has one scheduled task and each time it was due: how it came out, about how many tokens it took, whether it was tried or ran as it was set before, or that it was left out. Try now is there and under Coming up. A result that only stays with its schedule is found there.
- **The form** asks for a name, what it should do, when, where the result goes and which model. Letting the bot act on the result is off, and turned on it asks for what the bot should do.
- **A bot's change** shows all of that before the person says yes, the plan it would use included.
- **In the Bot Chat** a result that the bot acts on says that the person wanted that.

## 7. Checks without a model

A script on the same clock, as a run without a model. A bot is only asked when the check finds something. It uses commands from stage-4-tasks.md, and nothing of its own to start or stop them.

### Rules

- **Its command comes first, and no model.** Nothing printed and code 0 means that all is well: it stays with its schedule and nobody hears of it. Everything else is something found, also a code other than 0 with nothing printed.
- **The same as last time isn't told again,** unless the person chose each time. All of a long output counts, also the middle that isn't shown. What can't be compared, and what the bot failed at the last time, counts as new, and a try by hand changes nothing.
- **What it found goes where the result goes,** as its own kind of message, `found`, never as something that a bot or the person said. Without words for a bot no model is asked, and the person can go on with it as with any result.
- **With words for a bot,** the bot gets them as the task and what was found as information.
- **The yes is for this command, there.** One that the person sets or changes counts as allowed for its schedule, with its sites. A yes that was given while the bot's commands were in a box is none for one without a box. If its bot is set to ask first later, it doesn't run until the person sets it again. If it is set to never ask, it runs as all of that bot's commands do. One that a bot sets or changes asks first wherever the bot's commands would ask, with the command in view. A bot that may not run commands has none.
- **One that couldn't run, or nobody knows how it ended,** is in Inbox and counts as failed, toward the number in a row that the person set for a pause. So does a bot's run on what it found, if that fails.
- **A bot that may do less now** starts nothing that was still waiting for its computer. What can never run there, such as one that may take longer than that person's commands can, is refused when it is set.
- **Checks that a bot repeats by the minute keep their times,** also while they find the same, since they ask no model.
- **Changed or paused while it runs,** its command ends as it was set and nothing follows. Canceled, it is stopped.
- **A restart** waits for the same command, by the ID of its time.
- **It takes as long as it needs** (Eric, 2027-01-01). A limit is optional, for each schedule, and as long as one likes. Only one that the owner set for the household's commands also counts for a member's.
- **One that isn't over is watched, not ended.** Its schedule says for how long it has been going, whether it waits for its computer, and whether that is out of reach. The person is told once, in the Bot Chat and as a notice, when it has run three times as long as the longest of the last ten and at least 10 minutes, or an hour if there was none before, or when it couldn't start for an hour. It goes on.
- **No two of a schedule at a time.** The newest that comes due meanwhile is done once it is over, or left out if `missed` is `skip`. Its page says which, one line for all that follow each other. One that comes only once stays in the list of `GET /v1/schedules`, as `over`, for as long as its check runs, so that it can be stopped.
- **The person can stop a run at any time.** That is no failure, and the schedule goes on.
- **What surely went wrong is no matter of time.** A runner that lost it, or was removed, ends it as unknown. The whole of a long output is waited for as long as more of it comes. Once nothing new came for 10 minutes, what there is counts.
- **A follow-up that a bot sets for a result** has the same command, and the yes for it, unless the bot says otherwise. Another command asks first only where the bot's commands would ask.

| | |
| --- | --- |
| `job.check` in `POST` and `PATCH /v1/schedules` | `command`, `sites`, `minutes` (null or left out: no limit). `words` may be empty then |
| `run.how` in `GET /v1/schedules/:schedule` | Also `same`. `run.task` is null when there is no conversation. `run.checking` is there while the command runs or waits for its computer, with `away`, `late` and `stopping`. `run.began` and `run.took` are about the command. `busy`: left out because the one before wasn't over, and with `waits` only until that is |
| `now` in a schedule | The run that isn't over |
| `POST /v1/schedules/:schedule/turn` | Also `stop`, which ends that run. With `due`, only if it is still the one from then |
| `checks` in `GET /v1/schedules` | The bots that can run a command first |

### On screen

Coming up has Add a check where a bot may run commands. It starts as every day, told only what is new, with no bot looking into it. Its page shows the command, the sites and how each time went.

### The command

`packages/server/src/checks.ts` is the command side. `run` takes whose it is, the bot, the schedule, the command and an ID made of the time that is due, and says how it ended.

- **One time runs it once.** Asked for again with the same ID, after a restart too, it waits for the same command.
- **Nobody is there to say yes.** What the bot's setting would ask about doesn't run and comes back as `person`. What the person always allows runs.
- **The walls are those of a chat's command.** A member's and a guest's is in a box.
- **It has a folder of the schedule's own,** so that a check can remember what it saw. The folder goes when the bot is deleted.
- **What it prints is from outside,** and whether nobody knows how it ended is a result of its own, `unknown`.

## 8. Scheduled tasks that change code

`job.repository` in `POST` and `PATCH /v1/schedules` is one of the person's repositories. Null takes it away, and left out of a change it stays. All else is as for a task in a repository, see section 3 of [stage-4-tasks.md](stage-4-tasks.md).

- **Each run has its own copy and branch,** from the newest state then. It doesn't go on with the branch of the run before, but hears what that one said at its end.
- **Nothing is brought in by itself.** A run asks before it pushes or merges where any task of its bot would, and the person says "Looks good" in the run's own chat.
- **With a check first,** the command runs in the schedule's folder, and a copy is only made when it found something for the bot to do.
- **A bot names the repository** as for `start_task`: one that Fenir doesn't know yet is added if the person named it, or else they are asked. A follow-up works in the same one. What came of a run never moves the work to another repository. The person can name others that what follows may work in too (`also`, by ID), and those need no second yes. Follow-ups have no copy of that list: it counts as it stands at the task, or at a follow-up that they gave one of its own, and taking one away reaches all. A follow-up that the person changes stands on its own from then on, with only what they allowed there. If a bot sets that after it read something from outside, the person sees it on a card first. If they only mentioned one when they set the task up, they are asked, and about any other nobody is.
- **If the repository was removed, or the bot may not run commands any more,** the run fails, says so in Inbox and asks no model. It counts toward the number in a row that the person set for a pause.
- **If the newest state can't be had,** the run waits and asks the person, as any task does, and what comes due meanwhile follows the schedule's `missed`.
