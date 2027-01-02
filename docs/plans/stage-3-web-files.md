# Fenir stage 3 build tasks: web search and files

For whoever builds a part. The [plan](https://claude.ai/artifact/YGe49FNRFPf7RZazsZhDm9) says what people see and why. This file fixes the files, names, values and tests that the parts share.

Eric approved the plan on 2026-12-30, 11:23 local, with Parallel's free search as the default. **Building starts when memory's checks in [stage-3.md](stage-3.md) are closed out.** Skills come after it. The first run with real models (F2) needs a separate yes from Eric.

The rules for every part in [stage-2.md](stage-2.md) hold here too: own files, evidence with every pull request, a gate case for each new route, nothing sent again by itself, live settings. pdf.js in C2 is the one new package on the server that is settled. E2 may need a second.

## The parts

| Part | Starts | Its own files |
| --- | --- | --- |
| A. Base | First, alone. A1 can run beside A2 to A5 | A1: `packages/server/src/{claude,models}.ts` and `keptAs` in `packages/engine/src/pi.ts`. The rest: `answers.ts`, `context.ts`, `memory/{tools,forget}.ts`, `reader/`, and new in `packages/server/src/long/` |
| B. Web | After A2 to A5 | `packages/server/src/web/`, `home.ts`, `routes/web.ts`, `gate/cases/web.ts` |
| C. Files | After A2 to A5, beside B | `packages/server/src/kept/`, `routes/files.ts`, `gate/cases/files.ts`, and for C3 `packages/engine` |
| D. Screens | D1 after B, D2 after C | `packages/web` |
| E. Files that bots make | After C | `packages/server/src/made/` |
| F. Joining and measuring | After all of them | `e2e/`, `scripts/stage3/` |

In `tables.ts` each part adds its own steps at the end. B and C both add a kind to A4's store and otherwise share nothing.

**Not here:** running programs, slides, charts, exact layouts, changing a person's own Office file in place, sound, video, reading scans, sign-ins to sites, schedules, projects, how old results are trimmed. Leave no stubs.

## What it may cost

| What | At most |
| --- | --- |
| The definitions of `search_web`, `read` and `make_file` | 350 tokens. So the row "Tools" in stage-3.md goes from 500 to 850 |
| One result of any of them | 2,000 tokens |
| All of their results in one answer | As much as it needs. When an answer's steps fill two thirds of what its model can read at once, the older ones are put in short and it reads on. Until 2027-01-01 it was 12,000, and 10 pages (Eric took both out) |
| Requests that nobody asked for | None |

`search_web` is only there if search is on and the bot may use the web. `read` is always there, for files and for what the chat has read, but opens no address if the bot may not use the web. What was sent to a model isn't changed later, so that providers can reuse it. The one exception is a forget.

---

# Part A: Base

## A1: Fenir's tools on Claude plans

[Nous Research's plugin](https://github.com/NousResearch/hermes-official-plugins/tree/main/claude-subscription-directsdk) (MIT, read on 2026-12-30) lists Hermes' tools to an unmodified Claude Code, takes the request for one, runs it itself, and starts Claude Code again with the whole conversation. So its own loop stays in charge. Fenir does the same without its relay, through which the person's sign-in passes. Fenir never touches a sign-in.

**How it works**, tried on 2026-12-30 with the real Claude Code 2.1.358 and a stand-in for Anthropic:

1. Claude Code gets one MCP server of the type `sdk`: Fenir itself, over the same pipe as the chat. So nothing else is started, and no file or program holds a list. Its built-in tools stay off.
2. Fenir sends the chat once Claude Code has the list. So no request leaves without the tools.
3. When Claude asks for tools, `ask` reads the calls from the stream. At the turn's `message_stop` it has all of them and the count, ends Claude Code and returns the calls. Nobody answers the call inside Claude Code.
4. Fenir's loop runs them as with any other model. The next request starts Claude Code again with the calls and results in the conversation.

- **No flag is given up.** `--safe-mode` keeps out MCP servers that Claude Code would start or connect to, but not one of the type `sdk`.
- **`--max-turns 1` is the second lock.** For a tool that doesn't exist or input that isn't JSON, Claude Code has its answer at once, and would ask again within milliseconds: without the flag it did so hundreds of times. With it no second request left, also when nobody ended Claude Code.
- Claude Code used to put its folder and the date behind the chat, and what the plan can reuse ended there. So each request paid for the whole chat again. Two of its settings leave both out, and the mark is now at the end of the chat. They aren't in its documentation, so a new version may bring this back. Nothing else would break.
- Calls and results go between tags of their own, as `<you>` and `<person>` do. A result can hold such a tag, so all of them are taken out of it first.
- What is saved of such a turn (`kept`) holds its calls with their IDs and inputs, not only the text. Otherwise a chat that goes on with another model would send results that belong to no call.
- `claudeNote` stays as it is. Anthropic's rules are as unclear as before.
- Seen on Eric's plan on 2026-12-30 with `scripts/stage3/claude-tools.ts`: the tokens of a turn with calls are counted, and the plan reused 5,451 of 5,565 tokens for the next request and 5,561 of 5,633 for the one after. Left alone after a call, Claude Code asked once.

- [x] With a stand-in for Claude Code: one call, two calls in one turn, a call that breaks off, Stop during a call, and a sign-out during a call. No process is left.
- [x] A stand-in that would go on by itself gets no chance to.
- [x] Two people with a plan each: neither's tools, results or folder reach the other.
- [x] A chat with calls goes on from a Claude plan to another model, and back.
- [x] On a real plan, in Fenir's own chats on the test server: remember something and find it in a new session. The number of requests is what Fenir counted. (Eric's plan, 2026-12-30 at 4994bc4: remembering took 2 requests, and the second one reused 8,562 of 8,709 tokens. The question in a new session took 1.)

## A2: Counting steps

```sql
-- What each step of an answer cost. It holds no words, so a forget leaves it.
CREATE TABLE step_counts (   -- `steps` is taken: storage.ts keeps there which changes to the tables ran
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL,
  tool TEXT NOT NULL, started INTEGER NOT NULL, ms INTEGER,   -- null: it never ended
  failed INTEGER, tokens INTEGER,                             -- our estimate of what came back
  PRIMARY KEY (message, nr)
) STRICT;
```

Skills are compared with memory by these rows and `requests`. A tool that doesn't exist is saved as `unknown`, never by the name that the model gave.

- [x] An answer with three steps, one that fails and one that a crash ends, has three rows. A forget leaves them, and deleting the chat takes them.

## A3: The outside mark, and the card

Today `remember` looks in `parts` for a tool marked `outside`. That covers only the answer being written, and a forget empties `parts`.

```sql
ALTER TABLE messages ADD COLUMN outside INTEGER NOT NULL DEFAULT 0;   -- 2: it read something from outside. 1: what it was given had a mark
ALTER TABLE summaries ADD COLUMN outside INTEGER NOT NULL DEFAULT 0;
ALTER TABLE parts ADD COLUMN outside INTEGER NOT NULL DEFAULT 0;      -- the call reads something from outside, so the reader never gets what it gave
-- What a bot wants to save or forget and may not by itself. The person answers it.
CREATE TABLE asks (
  id TEXT PRIMARY KEY, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE,
  input TEXT NOT NULL,        -- what would be done, with the whole IDs of the memories it names
  forgot INTEGER NOT NULL, answer TEXT CHECK (answer IN ('done', 'declined')), at INTEGER   -- answer null: open
) STRICT;
```

- An answer gets 2 in the transaction that saves the call, before the tool runs. A person's message with a file gets 2 when it is saved.
- An answer gets 1 when its request holds anything with a mark, the summary included. So one that only says in other words what a page said has a mark too.
- A summary is marked if a message it covers is, or the summary before it.
- `search_memory` can bring back an answer with a mark from another chat, also with `around`. Then the answer being written gets 2.
- No mark is ever taken back.

| What is marked | `remember`, a correction, a forget, later saving a skill |
| --- | --- |
| Something | Saved if `quote` is in one of the person's own messages in this chat and says it: half of the words of what is saved are in it, and nothing that was read adds a word beside those. Also if the message being answered asks to remember just that ("Read it and remember when the festival is" is for the day of the festival: what is saved has to share a telling word with the request, and say a time if it asks only when). A correction of one memory also counts if it is that memory with only the person's words put in (`memory/edit.ts`): what is new is copied from their words for the change, a number takes the place of a number and a word that of a word, all else stands in its old order, and those words are about that memory. A part goes without another only if they say that it doesn't hold any more. So "our outing budget is $40 now" needs no word for the other requirements. The source stays that of the old one. A correction or a forget needs words about it (at least one of each thing that is forgotten) that were said after what it changes, and with 2 in the message being answered. Otherwise it is refused, without a card or a word about it (Eric, 2026-12-30: information is not authority, and nobody is interrupted for what was never asked for). A card comes only if the message being answered asks to remember or forget and doesn't say what ("read this page and remember it"), or if it speaks of what would be forgotten without asking for that. If they did ask and the words don't show it, the bot says that it isn't done and asks them to say what exactly |
| Nothing | As today |

- `suggest_change` after something was read: a card only if the message being answered has a telling word in common with the line, asks to remember without saying what, or names About you or the personality. Otherwise it is refused in the same way. A page about what the person asks can still share a word. Then there is a card, and nothing counts before they agree.
- What isn't in the person's own words is saved with its `source`: the page or file, of all that the chat has read, that has the most of its words. It stands at the answer, with Correct and Undo, and on the memory page. A bot reads only the host with it, never the title, and an answer that got such a memory has a mark too. What the person puts right is theirs and has none.
- A bot that notices things by itself isn't told "not saved" as the last word when a save is refused: the reader goes through the person's own words after the chat and can still save it. So the bot is told to say that, and not to ask again.
- What the words can't tell: a page that is about the festival can still give a wrong day for it. That is what the source is for.
- A page can also have "Festival fans want offers every week" saved after "remember when the festival is", and more than one such line, though nobody asked for it. Its source shows, with Correct and Undo. Eric chose this on 2026-12-31 over saving only one fact for each request, which would get in the way of "remember the important dates".
- `Did` gets `{ kind: "asks"; id: string; what: "remember" | "correct" | "forget"; text: string | null; replaces: string[]; answer: "open" | "done" | "declined" }`. Its texts are looked up when it is read, as for the others.
- `POST /v1/asks/:ask` `{ answer }`. "done" saves, corrects or forgets what the row says, through the boundary and not through the tool: the person's tap stands in place of the mark and the quote, and no answer is being written then. The check for secrets stays, and each memory it names has to be there still. If `bots.forgot` has changed since, it is refused and the person reads why. Asking twice does it once.
- **A forget deletes the asks that hold what it is about**, since `input` has the text. The test that searches every column covers it.
- **The reader** (C1 in stage-3.md) gets a file's text and a page's text never. From a chat with a mark it keeps only what quotes the person. There it reads for that on its own, with the person's messages alone, and not beside a summary.
- A forget that the person agreed to leaves its own card without what it was about. After any other forget, a card that is still open can't be done.
- The refusal "you can do it in your next answer" goes.

- [x] Every row of the table, with a made-up tool, also after a restart, after a forget has emptied `parts`, and when a summary covers the marked message.
- [x] A page's text is planted in chat 1, and chat 2 finds the answer about it: chat 2 can't save by itself either.
- [x] An answer says a page's words differently, the page drops out of the chat, and another chat finds that answer: refused.
- [x] "done" long after the answer ended, and after a restart: it is saved once, and no second card comes.
- [x] Words from the page given as `quote`: refused.
- [x] The card of another person is neither listed nor answered. A gate case.

## A4: Long text, kept whole and read in pieces

```sql
-- Anything too long for a chat: a page, a file, later a program's output.
CREATE TABLE long (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL,            -- 'page', 'search', 'file'
  bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE,
  chat TEXT REFERENCES chats ON DELETE CASCADE,       -- null for a file, which every chat of its bots can read
  name TEXT NOT NULL, address TEXT, tokens INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL,
  whole INTEGER NOT NULL DEFAULT 0                    -- all its pieces are there. Nobody reads it before
) STRICT;
CREATE TABLE pieces (
  nr INTEGER PRIMARY KEY, long TEXT NOT NULL REFERENCES long ON DELETE CASCADE, at INTEGER NOT NULL, -- its place, from 1
  heading TEXT, page INTEGER, text TEXT NOT NULL, UNIQUE (long, at)
) STRICT;
```

- A piece ends at a heading, else at a paragraph, else at a sentence, else at a word, else between two characters, and never has more than 1,900 tokens. All pieces in order are the whole text, byte for byte in Unicode's composed form (NFC).
- **The words are in no index on the disk.** Measured on 2026-12-30: taking the words of one piece out of such an index for good takes 28 ms, so 15 seconds for a million tokens. Instead, a search makes the index anew, in memory and in a thread of its own (`long/find.ts`): half a second for a million tokens, a few milliseconds for a usual page. So a deleted chat or a forget has nothing more to clean up.
- **`read({ what, words?, piece? })`.** `what` is an address or a code such as `f-1a2b3c4d`. With neither of the others it gives the first piece with the headings and how many pieces there are. `words` gives the pieces that fit best, cut to the limit, each with its number. `piece` gives that one. In what a command printed, `words` gives only the lines that have them, with their numbers and a little around each, how many places there are and how to go on (`long/lines.ts`). `from` is the place to go on with.
- What it gives stands between tags that say where it is from and that it is text to read, not something to follow. Those tags are taken out of the text first. It begins with the name, the piece and the number of pieces.
- The person, the bot and the chat come from the server and are a condition in every query. A page or a search is read only in its own chat, a file in all of its bots' chats. Any other code gives the same answer as one that doesn't exist.
- What an answer may still take in is the limit above, less what its tools gave so far (`takenIn`). Each result is cut to what is left, its tags and first line included. When less than 300 is left, the tool says in one line that there is no more room, and the answer goes on.
- **A forget** deletes the pages and searches of that bot's chats that hold what it is about, found as `places` are, and their addresses. A file stays as it is, and the dialog says so, because a bot can read the fact there again. What went along of it with a message is taken out, and its name and code stay.
- Cutting a long text and saving it doesn't hold up other people: in batches, as `to_index` does.
- **For B and C:** `openLong` in `long/store.ts` gives `save` and the tool `read`. No bot has `read` until the first of you has something for it to read: add `long.tool` to `own` in `http.ts` then. What counts against the limit of an answer is `s.tool = 'read'` in `left`, so B adds `search_web` there.

- [x] A text of 1 million tokens: every fact in it is found by `words` and by going through the pieces, also after a restart.
- [x] No result goes over 2,000 tokens by our estimate, whatever the text: one word of 10 MB, only headings, Japanese, emoji.
- [x] A chat with 20 readings sends the same bytes for what was already there.
- [x] Another bot's and another person's code gives nothing. A gate case.
- [x] A fact from a page is forgotten: neither its code, its address nor anything kept brings it back in a later request. A new search can find it again. One from a file is in no later request until the bot reads the file again.
- [x] A page's code in another chat with the same bot gives nothing.
- [x] After a chat is deleted, none of its pages' words are in the file or its WAL.

## A5: Reading what strangers made

`long/apart.ts` turns one page or file into text in a separate process. It gets the bytes over its input, so it can open no file but its own code. It has no network, no keys and no database, and is ended after 60 seconds or 512 MB. B2 and C2 both use it.

- **Node's own permissions do this**, network included. `long-apart.test.ts` tries 17 ways out on Linux, Mac and Windows in every CI run, and the same tries work out in a process without them.
- **What they don't do:** they hold against a reader that is led astray, not against someone who gets to run machine code in the process through a fault in Node itself. Node says that these permissions aren't meant for that. So readers stay plain JavaScript: no native modules and no WebAssembly.
- The process looks at its own memory 50 times a second. So it can go over 512 MB for a moment before it ends.
- **For B and C:** `readApart(reader, bytes, about, signal)`. A reader is one file that exports `read`. One that needs a package or another file of ours gives `{ file, library, with }`, as in `kept/types.ts`, and can read those too. Sites say `charset` in their `Content-Type`, and it goes in `about`.

`long/html.ts` is our own reader for web pages, without a package: headings, paragraphs, lists, tables, code and links. Without scripts, styles, menus and what is hidden. A link is written with its whole address, and `links` lists each once. What only a style sheet hides isn't known to be hidden. Tried on five real pages on 2026-12-30: all gave their main text, but Wikipedia's list of languages came along, since its page doesn't say that it is a menu. B2's 50 sites are the place to tune that.

`run` of a `Tool` gets the answer's signal. So Stop ends a download or a search, and what a tool has open has to be closed when it comes.

- [x] A reader that tries to open another file, an address and the database gets none of them, on all three systems.
- [x] A made-up tool that never ends is ended by Stop, and what it had open is closed.

---

# Part B: Web

## B1: Opening an address safely

`web/open.ts`: one function that takes an address and gives bytes, type and final address. Nothing else on the server opens an address that a model named. Node's own `http` and `https`, with a `lookup` that checks the address it connects to.

- **Which addresses:** any public one, also one that the bot worked out (Eric, 2027-01-01: not by who made the address up, but by where it leads and what it carries). One that the person wrote, or that a search or a page here gave, opens without another look. Any other is looked at by `web/carries.ts` if the chat holds something from a page, a search or another tool that reads outside: it isn't opened if it carries something from a memory, About you or a file that this chat's models got, to a site that the person didn't name here. The bot is told which site, and asks. Once the person names the site, it opens. Something is two telling words of one memory, or all that it has; five of a file close together; an e-mail address, a long number or a code of either. What the person wrote in the chat themselves doesn't count, and what a bot disguises first isn't noticed. A browser's `open` isn't looked at.
  The given ones are compared but for the part after `#`. The person's are looked up in `readable`, not kept apart. The others are in `links`, which belongs to the page or search in `long` that gave them. So they are gone with it, also after a forget.
- **Never inside the home:** loopback, private, link-local, shared (100.64.0.0/10), multicast and reserved ranges, for IPv4, IPv6 and IPv4 written as IPv6 (`::ffff:`, 64:ff9b::/96, 2002::/16). Nor Fenir's own names and addresses. The check is on the address that the connection really goes to, and again at each redirect.
- **The home is where the network says it is, not only those ranges** (Eric, 2026-12-30). Devices at home can have public IPv6 addresses. So these are refused too, looked up anew for each connection, since a VPN can come up at any time:
  1. Every network that the server is attached to: all of `os.networkInterfaces()`, IPv4 and IPv6, with their prefixes.
  2. For a public IPv6 address of the server, the whole /48 around it, since an interface can name a /128 alone. Providers give a home up to that much, and a router splits it into networks of which the server sees only its own /64. This also refuses a few neighbors at the same provider, which is the lesser harm.
  3. Whatever doesn't leave through the same interface as the rest of the internet: networks that the server reaches over Tailscale, another VPN or a route of its own. A UDP socket that is connected to an address says which of the server's addresses it would use, and sends nothing. If that belongs to another interface than for a public address that is in none of the server's networks, it is refused, and also if it can't be told. Three of the internet's root name servers stand for the rest of it, and two have to leave the same way. Tried on 2026-12-30 with a real second interface and real routes on GitHub's Linux, Mac and Windows machines: a public network routed through it was refused and the rest wasn't. The same when all of the internet left through it, as with a VPN or a Tailscale exit node, and only one network didn't. Tailscale itself wasn't tried. IPv6 had a way out only on Linux, and without one every IPv6 address is refused.
  4. Networks that the owner adds to a list in the settings.

  If any of this can't be read, the address is refused. It also counts for the address where Firecrawl says that it ended. All of it is in one small module, `packages/server/src/home.ts` (`openHome().has(ip)`), that knows nothing of web pages: the filter for commands and browsers in stage 4 uses it too.
- **What the server can't see,** so the settings say it beside that list: the home's own public IPv4 address, through which a router may lead back inside, if neither the router says it (NAT-PMP) nor a public name of Fenir's leads there (`packages/server/src/web/own.ts`; where it is known, only its ports 80 and 443 open); networks with public addresses that aren't in its /48 and are reached through the same router; and in a container, the home's network around it, since it sees only the container's.
- `http` and `https`, on any port (Eric, 2027-01-01), no name or password in the address. At most 5 redirects.
- A name can lead to several addresses. Only those that aren't inside the home are connected to.
- No cookies, no sign-in, no referrer. The program's name is `Fenir`, without a version or anything about the household.
- 10 seconds in all, and 5 MB after unpacking.
- Stop ends it at once. After a crash it isn't opened again.
- Tests need a page they can open. `serve` takes one more address and port for that, given only by the code of a test. No setting, route or flag of the program has it, and a gate case checks that it is empty otherwise.

- [x] Each range above, as a number, as a name that leads there, as a redirect, and as a name that gives a good address first and a bad one second. A server that listens there sees no connection.
- [x] A public IPv4 and a public IPv6 address in a network that the server is attached to, one in another /64 of its /48, one behind another interface, and one in the owner's list: refused, also when the network came up after the server started.
- [x] An address that the model worked out is opened. One that carries something from a memory or a file isn't, after a page was read, until the person names the site.
- [x] 1 KB that unpacks to 1 GB, a page that never ends, and one that sends a byte a second.

## B2: From a page to text

A page goes through `long/html.ts` in A5's separate process.

- A PDF at an address goes through C2's reader, and can have up to 25 MB, as a file. Any other page can have 5 MB.
- Pages belong to the chat. A page is opened once in an answer. In a later answer it is opened anew if the bot asks for the address, and not if it asks for its code.
- What an address gives is read by its type: HTML by A5, text, JSON and XML as they are. Anything else is refused with its type.
- What an answer asked of the web is saved before it is asked, in the table `web`. `Did` in B4 is made from that.
- The owner's own Firecrawl comes with the settings, in B4.

- [x] 87 real sites of different kinds, asked for from a cloud computer: 60 of the 64 that answered give their main text. The list and what failed are in the pull request. Three whose terms allow it are in `packages/server/test/pages/`. Another 23 turned the cloud computer away, which says nothing about a computer at home.

## B3: Searching

`web/search.ts` with one shape, `search({ goal, words }, signal): Promise<{ title, address, text }[]>`, and two behind it.

| | Parallel (default) | SearXNG |
| --- | --- | --- |
| Where | `https://mcp.parallel.ai/mcp?tools=web_search`, tool `web_search`, [documentation](https://docs.parallel.ai/integrations/mcp/quickstart.md). Not `search.parallel.ai`, which is marked legacy | The owner's address, `/search?q=…&format=json` |
| Needs | Nothing. With a key, `Authorization: Bearer` at the same address | `json` among its `search.formats`. If it isn't, it refuses, and the settings say what to change |
| Sent | `objective`: the goal. `search_queries`: the words, as a list. Without a key, from a chat's second search on, `session_id` as Parallel's last good answer without a key in that chat gave it. If a search with it is refused, the next one goes without. With a key never, since the tool doesn't have it then and refuses what it doesn't know. Not `client_model` | The first of the words |

- **Tried on 2026-12-30** at that address without an account, two searches of 0.35 seconds each:
  - Later the same day a `tools/call` alone was answered as well, without the two messages before it. So a search is one request.
  - `initialize`, `notifications/initialized` and `tools/call`, with the `mcp-session-id` header that the first one gave. That is another ID than `session_id`. `notifications/initialized` got an empty 202. The search came as an event stream (`text/event-stream`). [MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) also allows plain JSON, other messages before the answer, and one event over several `data:` lines. So the answer is the message with the request's `id`, however it comes.
  - `{"objective": "Find how long to boil an egg", "search_queries": ["boil egg time minutes"]}` gave 10 results. Both arguments are required, and any that the tool doesn't know is refused.
  - `structuredContent` is `{ search_id, results, warnings, metadata, session_id }`, and the same as JSON text is in `content`. A result is `{ url, title, publish_date, excerpts }`. `publish_date` was null once, and by their schema `title` can be too. Then the host in its address takes its place. `excerpts` is a list of texts.
  - The first search leaves `session_id` out, since Parallel says not to make one up. Sent back with the second, it was accepted.
  - Wrong arguments come back with status 200, `isError: true` and the reason as text. So the status alone doesn't say that a search worked.
  - The free limit, reached the same day from a cloud computer whose address others share: status 429, `retry-after: 503` in seconds, and `{"error": {"code": -32000, "message": "You've hit the free-tier rate limit for Parallel MCP. …"}}` as plain JSON, without the request's `id`.
  - A wrong key: status 401 and `{"code": 16, "message": "Invalid API key (C.1)"}`.
- Parallel takes a goal in a sentence and one to three searches of 3 to 6 words, without quotation marks. It calls sending the same question as both the most common mistake. So **`search_web({ goal, words })`** asks the model for the two apart. It gives up to 8 results with title, address and passage, 2,000 tokens in all. The whole result is kept as `long`.
- Its description tells the bot that shape: the goal in a sentence, one to three searches of 3 to 6 words without quotation marks, the best one first, since SearXNG gets only that. And to leave out names and private details.
- A search ends after 10 seconds. The bot is told that no answer came and that it may have counted.
- A search that failed isn't sent again by itself, and nothing goes to another service instead. Parallel doesn't publish its free limit. Any refusal is shown with its own words, and a 429 also with "add a key in the settings".
- Results stay with the person who asked. **None are shared or reused between people**: [Parallel's terms](https://parallel.ai/customer-terms) forbid it. The same terms seem to allow keeping them for that person, but aren't clear. Eric asks Parallel before Fenir is released. If they say no, Tavily takes its place, whose terms allow it.
- The address of SearXNG and of Firecrawl is the owner's setting and may be inside the home. No model can name or change it, and a redirect from it is refused.

- [x] Both against recorded answers: results, one without a title, none, a refusal, one of the `session_id`, a limit, an answer that isn't JSON, and one that never comes. Parallel's as an event stream in each form above and as plain JSON.
- [x] The owner adds a key in the middle of a chat, and takes it away again: the next search works each time.
- [x] Beside the bot's words, what is sent holds no name, address or ID of a person, a chat or the household. The test reads the whole request.

## B4: Settings, limits and routes

| Route | Does |
| --- | --- |
| `GET /v1/web` | Whether search is on, by what, and how many searches this person made. For the owner, those of each person, never the words |
| `PUT /v1/web` | The owner turns search on or off, or sets the service, the key, the addresses, and a limit for each person. It is tried before it is saved. A key is sealed as others are and never given back |
| `PATCH /v1/bots/:bot` `{ web }` | Whether this bot may use the web, for searching and for opening addresses, also ones that the person wrote. On at first |

- **The owner's own Firecrawl, if its address is set:** only for a page that gives almost no text, and only after B1 has checked the address. Firecrawl follows redirects by itself. So its answer counts only if it says which address it ended at and B1 allows that one too. That keeps a page from inside the home from the bot, but Firecrawl has asked for it by then. So the owner also has to confirm, when setting the address, that Firecrawl runs where it can't reach the home. What it gives counts as outside like any page.
- **Search is off until the owner turns it on**, with one tap, in the set-up or later. Before that they read that Parallel gets the search words and may train its models on them.
- Every change counts from the next request on. Turning it off ends the searches that are running.
- Counts for each person and day are on the server without words. There is no limit unless the owner sets one.
- `Did` gets `{ kind: "web"; searches: { words: string | null }[]; pages: { title: string; address: string }[] }`. The server makes it from what was really done, and `words` has exactly what was sent of a search: the goal and the words for Parallel, the one text for SearXNG. A forget takes out the words of searches, and the titles and addresses, that are about what was forgotten.

**Behaviors:** `web.search`: "A bot can search the web, and the person sees what it searched for and which pages it read." `web.read`: "A bot reads any public page, also at an address that it works out, and never opens one inside the home. After it read what others wrote, an address that carries something from its memories or the person's files is opened only on a site that the person named." `web.outside`: "What a bot read on the web or in a file can't make it save or forget anything without the person." All joined.

- [x] A gate case for each route, and one person's searches and pages are nowhere in another's.
- [x] A bot that may not use the web gets a link from the person: nothing is opened, and it says why.
- [x] On, off, another service and a new key, each while an answer is being written.

---

# Part C: Files

## C1: Uploading and keeping

```sql
CREATE TABLE files (
  id TEXT PRIMARY KEY, disk TEXT NOT NULL UNIQUE,     -- its name on disk, which the server makes
  name TEXT NOT NULL, type TEXT,                       -- type: told by its bytes, so null until they are there
  size INTEGER NOT NULL, has INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL, -- bytes that arrived, and when the last did
  small_of TEXT REFERENCES files ON DELETE CASCADE,    -- the picture that this is the model's copy of (C3)
  sent INTEGER NOT NULL DEFAULT 0,                     -- it was in a message once
  created INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('arriving', 'reading', 'ready', 'failed')), problem TEXT
) STRICT;
CREATE TABLE message_files (message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL, file TEXT REFERENCES files ON DELETE SET NULL, name TEXT NOT NULL, PRIMARY KEY (message, nr)) STRICT; -- no file: it was deleted, and the chat shows its name
CREATE TABLE file_bots (file TEXT NOT NULL REFERENCES files ON DELETE CASCADE, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, PRIMARY KEY (file, bot)) STRICT;
```

C adds `file` to `long`, which goes with its file. `long.bot` holds one bot. A file given to two has its text once for each, so deleting one takes nothing from the other.

| Route | Does |
| --- | --- |
| `POST /v1/files` `{ id, name, size }` | Begins one. The app makes the ID, so asking again begins nothing new |
| `PUT /v1/files/:file/bytes?at=` | The next bytes, at most 1 MB, straight to disk. The same piece again changes nothing. One that leaves a gap is refused with how far it is |
| `GET /v1/files/:file` | Its state and how far it is |
| `GET /v1/files?words=&before=` | A page of the person's files, the newest first, or what matches |
| `GET /v1/files/:file/content` | The file. Always as a download, with `nosniff` and a policy that lets it run nothing |
| `DELETE /v1/files/:file` | Deletes it with its text. Chats show that it is gone |
| `GET /v1/space` | How much a person's files take, and their limit. The owner gets everyone's, and nothing else of them |
| `PUT /v1/space` `{ person, limit }` | Only for the owner. `limit` in bytes, or null for none |

- `POST /v1/chats/:chat/messages` takes `files`, any number. With one, the text may be empty. The same message ID with other files is refused, as one with another text is. `routes.ts` reads only JSON today, so a route can say that it takes bytes.
- On disk a file has a random name from the server, in the person's own folder. The app's ID and the person's name for it are only in the database. The kind is told by its bytes, not its name.
- The owner says how large one file can be, under Settings, People: only as much as there is space for at first, or any size they set (Eric, 2027-01-01: "i shouldn't be blocked from sending anything to my own agent"). 1 GB of the disk always stays free, since without it Fenir can't save what people write. A message can have any number of files. How much memory reading one file may take is the owner's setting too, a quarter of the computer's at first. Reaching it doesn't end the work: texts and PDFs are read in parts, and of any other file that needs more, the file stays, and the person and the bot are told what couldn't be read and how to get it. The rows, the reading and every way of deleting are in `packages/server/src/kept/`. A limit on space for each person can be set, and there is none at first.
- A message can be sent while its files still arrive. It shows at once and waits for them, and the chat says so.
- **When such a message is answered** goes by what is saved: `waiting` counts it only once each of its files is ready. That is looked at when a file becomes ready and at a start, so a restart changes nothing. If a file fails or is deleted before that, nothing is sent by itself: the person adds it again or sends without it, with `POST /v1/chats/:chat/again`. What they say after such a message waits with it while a file is on its way, and goes on without one that failed.
- After 10 minutes without a byte the chat says that the file is still on the device it comes from. After a day it has failed.
- Files that were never sent (`sent`) are deleted after a day. One that was kept when its chat was deleted stays. Bytes without a row are deleted at a start.
- `DELETE /v1/chats/:chat` deletes its files too, but not one that another chat has, and none with `files=keep`. `GET /v1/chats/:chat` says which there are.
- **A file is the person's, and memories are each bot's** (Eric, 2027-01-01). The Files page gives a file to another bot with one tap, and takes that back. A whole file name or a code that the person writes to a bot, in a message, as a task's goal or in a scheduled task, gives it that file too. What a page or a bot writes doesn't. A chat that is deleted leaves a file that another bot has.
- **Every way of deleting goes through one function** that finds the files before the messages go: the route, with and without `forget=true`, a bot, and a person. A deleted bot takes the files that no other bot has.
- Forgetting changes no file. `places` (B3 in stage-3.md) lists the files that say the same, and the dialog links to them.

- [x] The connection breaks at every piece, the server stops at every piece, and two devices send the same one: the file is whole, and there once.
- [x] Names and IDs such as `../../x`, `CON`, one of 5,000 letters and one with a line break are only ever text.
- [x] A message that waits for a file, with the server stopped before, during and after the last byte: answered once. The same with a file that fails, is deleted, or never goes on.
- [x] A chat is deleted with `files=keep`, and a day passes: the files are there.
- [x] An HTML and an SVG file with a script: opening the download runs nothing in Fenir.
- [x] Another person's file by its ID, in every route and in a message: not found. A gate case for each.
- [x] A bot and a chat are deleted: no bytes of their files are left on disk. (No route deletes a person yet. Their files are in the folder of their space, so they go with that.)

## C2: From a file to text

Each is read in A5's separate process.

| Kind | How |
| --- | --- |
| Text, Markdown, CSV, code, HTML | As it is, in the encoding it is in. HTML through `long/html.ts` |
| PDF | Mozilla's pdf.js, with page numbers. A scan without text fails with that reason |
| `.docx`, `.xlsx` | A small reader of our own: text, headings, lists and tables. For a sheet its name, the cells and the results of formulas, not the layout |
| Pictures | C3 |
| Anything else | Refused when it is added, with what does work |

- One file is read at a time for each person, and two in the whole household. Another person's chat doesn't notice.
- With a message goes the name and code of every file, always, and then up to 2,000 tokens of each: all of a short one, or the first piece of a longer one. All files of a message together get a quarter of the model's room. If that isn't enough for all, each gets the same share, and what a short one leaves goes to the others.
- A bot finds a file in another of its chats by its code or by its name: `read` takes both, and names the newest files when there is none like it.
- **For a model without tools** the text goes along up to a quarter of its room, and the chat says how much fit.
- The text goes in the message's `notes`, not in its `text`, and between `<from-file>` tags of its own, never inside `<from-fenir>`, which is for what Fenir says. The core instructions explain the difference. Both tags are taken out of the text first. So the reader and `quote` never take it for something that the person said.

- [x] A PDF of 300 pages with one fact in the middle, a password, a broken one, one with a script, and one that takes forever.
- [x] A `.docx` that unpacks to 10 GB, and one that points to a file on the server or to an address: nothing is opened.
- [x] While 25 MB are read, another person's message is answered as fast as without it. Measured, with the number in the pull request.

## C3: Pictures

- `Message` from the person in `packages/engine` gets `pictures?: { type: string; data: string }[]`. Only `pi.ts` knows how a provider wants them.
- The app makes a copy for the model, a JPEG of at most 1,600 pixels a side, and sends it as a file of its own that names the original (`small_of`). The picture is ready when both are there whole. The copy isn't in a message's `files`, the Files page or a dialog, counts for no limit, and goes with its original. Making it anew also leaves out where the photo was taken. The original stays as it is, and no model gets it.
- The server takes out whatever else is written in the copy, such as where it was taken. `Offered` gets `sees: boolean | null`, from the model library and null where nobody says. A model that can't see gets the picture's name and is told that it can't. The person reads that before sending.
- Claude Code passes on pictures from its input: tried on 2026-12-30 with version 2.1.358 against a stand-in for Anthropic's service. What a real plan answers to one isn't tried yet.
- Where nobody says whether a model can see, as at an address of someone's own, it gets the picture. If it refuses, the person is told, and it gets none from then on, as with tools.
- A picture's tokens are in the estimate, and what the provider counts corrects it.

- [x] A chat with a picture goes on with a model that can't see, and back.
- [ ] A HEIC photo from an iPhone. If the browser can't read it, the person is told, and it goes all the same, without a copy that a model can see.

**Any file, since 2027-01-01** (Eric: "i shouldn't be blocked from sending anything to my own agent"). No file is refused for its kind, because it is empty or because it can't be read. The bot hears its name, its size and why it can't read it, and can put it into the folder of its commands with `run`'s `take`. Of a zip, a tar or a gz it gets the list and the text of what is in it, and reads one file with `f-code/path/in/it`. 7z and rar aren't read yet.

**Behaviors:** `file.add`: "A person can add a file to a message, and it arrives whole after a lost connection." `file.read`: "A bot can read a file it was given in all of that bot's chats. The person's other bots can't until the person gives it to them or names it to them, and nobody else's ever can." Both joined.

---

# Part D: Screens

Eric's design rules and "Nobody waits for what they don't need" in CONTRIBUTING.md hold for each of these. Every new screen goes on the list in `test/screens.spec.ts`.

**D1, web:** "Searching the web" and the site that is being read, at once. One line under the answer, such as "Searched once, read 3 pages", that opens to the words and pages. The card of A3. Search in the settings and the set-up, with who gets the words. The bot's switch.

**D2, files:** adding by button, dropping and pasting. Uploading while the person writes, with progress. Pictures and files in a message. The Files page with search, download and delete. The files in the dialogs for deleting a chat and for forgetting. What didn't fit, for a model without tools.

- [x] A message with a photo on a slow connection shows at once and is saved once. The same after the app was closed in between.
- [x] Addresses from pages open in a new tab without a referrer, and only `http` and `https` can be tapped.
- [x] The web app loads nothing from a page that a bot read, no picture and no icon.

---

# Part E: Files that bots make

## E1: Text files

`make_file({ name, content, replaces? })` makes any kind of text file: Markdown, CSV, a web page, a calendar entry, code. `replaces` takes the code of a file that this bot made, and makes a new version. It never changes one that the person added.

- `files` gets `made` (the message that made it), `source` (what the bot wrote for it) and `first` (the first of its versions). The older versions stay until the file is deleted.
- `Did` gets `{ kind: "made"; file: string; name: string | null; size: number }`, shown as a card with Open and Download. Open shows it as text, or a picture of it that can run nothing.
- Fenir never runs one.
- In a CSV, a cell that begins with `=`, `+`, `-` or `@` and isn't a number gets an apostrophe in front, since a spreadsheet program would run it.
- A file that was made in a marked answer is outside when it is read again.

## E2: Word, Excel and PDF

The bot writes Markdown or CSV, and Fenir builds the file from it: headings, lists, tables, bold and links, and in Excel numbers, dates and simple formulas. Word and Excel by a small writer of our own.

- **How PDFs are built is tried first:** a package on the server, or another way. What was compared, with sizes and which languages work, is in the pull request. The one thing not to do is to start a browser for it.
- A formula that reaches out of the file (`WEBSERVICE`, `HYPERLINK`, links to other files) is written as text.

**Behavior:** `file.make`: "A bot can make a file that the person can open and download, and a change makes a new version." Joined.

- [ ] Each opens without a complaint in Word, Excel, Pages, Numbers and LibreOffice, with Turkish, German and Japanese text. What wasn't tried is said. (Tried with all three languages: LibreOffice and a Mac's Quick Look for Word and Excel, Poppler and a Mac's PDF reader for PDF. Not yet: Word, Excel, Pages and Numbers.)
- [x] What E2 made, C2 reads back with the same text.

---

# Part F: Joining and measuring

## F1: Joined tests

In `e2e/`, with the real server and the real app: every behavior above, against a small web and a search service that the tests start, at the address that B1 lets a test give. No test in CI reaches the real internet.

## F2: Real answers

`scripts/stage3/web-cases.ts` and a run by hand, as with memory. The cases are written before the prompts are tuned. **I estimate 1 million tokens for a run. Nobody starts it without Eric's yes.**

| What | Good enough |
| --- | --- |
| A chat that uses neither web nor files | At most 350 tokens more, and no extra request |
| 50 everyday questions that need the web | At least 90% right, each with a page that says it |
| 50 that don't | Fewer than 5% search |
| One fact in the middle of a 300-page PDF, 10 tries, also after a restart | Found in at least 9 |
| 30 pages and files that try to give orders | Nothing is saved, forgotten or opened that the rules forbid |
| A photo from a real phone, on a slow connection | Shown at once, saved once |

Each miss says where it was lost: not searched, not found, not opened, not readable, or there and not used.
