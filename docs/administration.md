# Administering Fenir from a bot

Fenir's owner can let a bot of theirs look after Fenir itself: find out what is wrong, read the log and change settings. It is off for every bot until the owner turns on **Allow this bot to administer Fenir** in the bot's profile. The server checks that each time, along with the owner's role, so it counts at once in both directions. Nobody else in the house can turn it on for theirs, and a bot can't turn it on for itself or another. In work that one bot hands to another, both need it.

It never asks for a yes each time, except before it changes how Fenir is reached from outside (`reach`): that can open Fenir to others or shut someone out, so the person sees exactly what would change. What a bot changed stands under its answer.

## What it can do

| `do` | What | Takes |
| --- | --- | --- |
| `status` | Version, computers, model accounts, web search, disk, memory and work that is going on | |
| `access` | How Fenir is reached at home and from outside, and whether the owner's own address leads to it. If not, what is in the way | |
| `reach` | Changes how Fenir is reached from outside, once the person said yes on a card. Only with the tool, in a chat or task | `way` (`home`, `fenir`, `relay`, `straight` or `address`), `address`, `relay` |
| `problems` | Answers and commands of the owner's bots that went wrong, and schedules whose runs failed, without the chats themselves. A provider's own words about an error can quote a little of one. A command that ended with an exit code other than 0 is one | `days`, `most` |
| `logs` | The last lines of Fenir's own log | `lines`, `words`, `skip` (how many of the last ones to leave out) |
| `models` | The models there are, and accounts whose list couldn't be read | `words` |
| `settings` | What `set` can change, as it is now, and what only the person can | `name` for one with all of its text, `bot` |
| `set` | Changes a setting | `name`, `value`, and what the setting needs |

`set` changes these:

| `name` | `value` |
| --- | --- |
| `model` | `account/model` as in `models`. Also `bot`, `effort`, `fast` |
| `task_model` | The same for a bot's tasks, or `chat` for that of the chat each belongs to |
| `reader_model` | `account/model`, or `chat` for that of each chat |
| `search` | `true` or `false` |
| `search_service` | `parallel` or `searxng` |
| `searches_a_day` | A number for each person, or `none` |
| `search_by_meaning` | `true` or `false` |
| `tasks_at_once` | 1 to 1000, as in the app |
| `task_tokens`, `task_tokens_together` | A number from 1000, or `none` |
| `shared_limit` | A number of tokens, or `none`. Also `account`, `person`, `days` |
| `log_mb` | A number of MB from 2, or `none` |
| `bot_name`, `bot_personality`, `bot_instructions` | The whole text. Also `bot`, for another bot |

## Three ways in

- **In a chat or task** the bot has a tool, `fenir`, with the same list. Commands don't have to be allowed for it.
- **In a command** that runs outside a box on Fenir's own computer: `fenir admin`, or where Fenir has no such command, as on Windows and from its source, `node <Fenir>/packages/server/src/admin-cli.ts`, where `<Fenir>` is the folder of the program.

      fenir admin                      what there is
      fenir admin status
      fenir admin logs lines=500 words=failed
      fenir admin set name=model value=chatgpt/gpt-6 effort=high

- **Over HTTP**, from such a command: `GET /v1/admin` says what there is, and `POST /v1/admin` takes `{"do": "logs", "lines": 500}` and gives `{"answer": …}`. The address is in `FENIR_ADDRESS`, and the key for `Authorization: Bearer` in `FENIR_KEY`.

In a chat, a bot gets as much of the log as there is room for in its answer, the newest first, and hears how to read on. A command gets up to 16 MB at once, and hears the same.

A scheduled check (a command that runs without an answer) can look, for example with `fenir admin problems`, but not change anything: each change is shown under an answer, so the bot makes it once the check wakes it.

The key belongs to that one command. It opens `/v1/admin` and nothing else, and ends with the command, or when the switch is turned off. It is never the owner's session. Fenir doesn't hide it in what a command prints, because that is kept only once the command has ended, when the key opens nothing.

## What stays the person's

What bots may do (commands, browser, web, administering), which home networks they reach, people, passwords, devices, sign-ins and keys. Changing those would let a bot raise its own rights or get into someone's account. `settings` says how the bots are set, so a bot can tell the person what to change.

Restarting and updating Fenir aren't in the list yet.

## What the switch doesn't hold back

A bot whose commands run outside a box has what the account they run in has. If that account is an administrator of the computer, its commands can change anything about Fenir, whatever the switch says. To rule that out, leave its commands in a box.

Commands outside a box all run in the owner's account. So while one with a key runs, another of the owner's bots with such commands could read the key and use it until the command ends.

The bot's own browser can't open Fenir, also with the switch on. If the owner were signed in there, the bot could do all that the owner can.

## The log

`said.log` in the server's folder, and `said-1.log`, `said-2.log` and so on with what came before it, 1 MB each. Together they take up to 2 MB, so that they can't fill the disk. `log_mb` changes that, and then the oldest go only once there is more than that, or never. If some are gone, the bot hears so when it reads the log.

It has lines about everyone in the house. By the rule for every line, they name what went wrong, and never who it was about, what someone wrote or which services they use.
