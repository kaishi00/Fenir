# Fenir stage 3 build tasks: memory and bots

For whoever builds a part. The [plan](https://claude.ai/artifact/AK6f3LLQFGvHV1Z7dCgU4E) says what people see and why. This file fixes the files, names, values and tests that the parts share.

Eric approved the plan on 2026-12-30, 01:04 local, with real-answer tests on the test server's own-address model: about 1 million tokens for a run of the cases, and one run of about 6 million for LongMemEval. More than that needs him.

Eric's points on the plan (2026-12-30, 00:59 and 01:02 local) are worked in and bind every part: no answer waits for the reader (B2), what was forgotten stays forgotten (B5), remembering never waits for a summary (C1), when to summarize depends on the model (C2), a correction replaces only the fact it is about (B1, B2), and answers are tested from start to finish, not only search (B4, E2).

The rules for every part in [stage-2.md](stage-2.md) hold here too: own files, evidence with every pull request, a gate case for each new route, nothing sent again by itself, live settings, no new runtime dependency on the server.

## The parts

| Part | Starts | Its own files |
| --- | --- | --- |
| A. Base | When PRs 46 and 47 are merged, alone | `packages/server/src/{answers,context,tables}.ts`, `packages/protocol`, `packages/engine/src/{loop,pi}.ts` |
| B. Memory | B1 and the cases of B4 at once. B2, B3 and running B4 after A. Its noticed cases after C1 | `packages/server/src/memory/`, `routes/memory.ts`, `gate/cases/memory.ts`, `scripts/stage3/` |
| C. Long chats | After A | `packages/server/src/reader/`, and from A on `context.ts` |
| D. Bots and screens | D1 after A. D2 to D4 after stage 2's F4 too | `packages/server/src/{bots,profile}.ts`, their routes and gate cases, `packages/web` |
| E. Joining and measuring | After B, C, D and stage 2's part E | `e2e/memory.test.ts` |

B and C meet in one place: C reads old messages and hands what it noticed to B's `notice()`. Until B has it, C tests against a stand-in.

**Not here:** files, web search, projects, skills, schedules, workstreams, permissions, search by meaning (E3 decides), a bot's own picture from a file, sharing or copying bots, importing, outside memory providers. Leave no stubs.

## What goes into a request, in this order

| Part | At most | Changes |
| --- | --- | --- |
| Tools | 400 tokens | Never in a chat. A model without tools gets none |
| Core instructions | 600, and 500 once style has moved to the personality (D1) | Never |
| The bot's name and personality | 300 is the target, 2,500 characters the limit | When edited |
| Its instructions, what it is for | 500 is the target, 8,000 characters the limit | When edited |
| The person's profile | 2,000 characters | When edited |
| The summary | 2,000 tokens | When a new one takes over |
| Messages after it, word for word | What fits | Only added to |
| With each message of the person: the date if the day changed, and the memories found for it | 300 tokens | Never, once saved |

Each request begins with all of the one before it, until something in the "Changes" column happens. So providers can reuse what they read. The existing byte-for-byte test covers it.

A workstream (stage 4) will get its goal and project, and neither the personality, the profile nor any memory. So `context.ts` has one function that says what each kind of conversation carries, and nothing else adds to a request.

---

# Part A: Base

## A1: Tools in chats

Today `answers.ts` passes `noTools`, and an answer is one request. With tools, one answer can take several.

```sql
-- What happened inside an answer, in order. Saved before the loop goes on.
CREATE TABLE parts (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL,
  kept TEXT,                 -- a model's turn that asked for tools, as its provider wants it back
  text TEXT NOT NULL,        -- what the person can see of that turn
  call TEXT, name TEXT, input TEXT,       -- one call, or null
  result TEXT, failed INTEGER,            -- null until it ended
  PRIMARY KEY (message, nr)
) STRICT;
```

- A tool here is `{ name, description, input, run(a: Access, chat, input): Promise<ToolResult & { did?: Did }> }`, in a list that `answers.ts` is given. It gets the asking person's `Access` and the chat from the server, never from the model.
- At most 8 rounds in one answer. Then the model is asked once more without tools.
- `Message.count` is the sum of the answer's requests, and its kind is the least certain of them. `requests` keeps each.
- Stop and a crash end the answer as today. A call with no result is answered in the next request with "This didn't finish. It isn't known whether it took effect."
- **A chat that used tools can go on with a model that has none.** `context.ts` then leaves out calls and results and keeps the visible text. `claude.ts` refuses both today. `Offered` gets `tools: boolean`: false for a Claude plan, true otherwise. A provider that refuses tools for one model says so in the answer, and nothing is sent again by itself.

`Message` from the model gets `did?: Did[]`:

```typescript
export type Did =
  | { kind: "remembered"; memory: string; text: string; undone: boolean }
  | { kind: "forgot"; count: number }
  | { kind: "searched" }
  | { kind: "suggested"; id: string; to: "profile" | "personality"; line: string; replaces: string | null; answer: "open" | "added" | "declined" }
```

An app skips a `Did` it doesn't know. `Update`'s `changed` gets `"memory"` and `"profile"`; older apps already skip those.

- [ ] A made-up tool runs, its result reaches the model, and the answer goes on. The same after a stop and after a crash at each step.
- [ ] A made-up tool is offered another person's chat ID by the model, and reaches nothing.
- [ ] A chat with tool steps goes on with a model without tools, and back.
- [ ] Tokens of an answer with three requests add up, and one unknown count makes the sum unknown, not smaller.
- [ ] Recordings of an answer with a tool, for the web app.

## A2: What a conversation carries

- `context.ts` builds from the table above. A part that doesn't exist yet isn't in it.
- `POST /v1/chats/:chat/messages` takes `zone`, optional, as `GET /v1/tokens` does. The date goes with the first message of each day, and is saved with the message. The core instructions stop saying that the model doesn't know the date.
- The core instructions say what memory is: that found memories may be old, that what the person says now wins, and to say "I don't know that" when nothing was found. Within 600 tokens.
- **Read only what is sent.** Today `contextOf` reads the whole chat for each message. It starts at the summary, if there is one.

- [ ] The first request of a new chat stays under 1,500 tokens with tools and the first bot's personality, without a profile.
- [ ] A chat of 20,000 messages with a summary takes no longer to build than one of 200.

---

# Part B: Memory

## B1: Store and search

New files only: `packages/server/src/memory/{store,words}.ts`, and one step in `tables.ts`. It needs nothing from A, so it can start at once.

```sql
CREATE TABLE memories (
  id TEXT PRIMARY KEY, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, text TEXT NOT NULL,
  basis TEXT NOT NULL CHECK (basis IN ('said', 'noticed')),
  chat TEXT, message TEXT, quote TEXT,       -- where it comes from. Null once that chat is gone, or if typed in by hand
  created INTEGER NOT NULL, about INTEGER,   -- when it was true, if that is another time
  applies TEXT,                              -- the situation it holds for, such as "casual chat". Null: always
  replaced_by TEXT, replaced INTEGER, change TEXT -- the person's words that replaced it
) STRICT;
CREATE VIRTUAL TABLE memory_words USING fts5(text, content='memories', content_rowid='rowid', tokenize='porter unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE message_words USING fts5(text, content='messages', content_rowid='rowid', tokenize='porter unicode61 remove_diacritics 2');
-- Both with secure-delete: INSERT INTO memory_words (memory_words, rank) VALUES ('secure-delete', 1).
-- memory_words is kept in step by triggers. An answer's text changes every second while it is written, so message_words
-- gets a message only once it has ended. Existing messages are indexed in the background, not in the step.
```

```typescript
export interface Memory {                                  // every function takes an Access and a bot
  add(a: Access, bot: string, m: NewMemory): Added         // Added: { memory, similar: Memory[] }
  replace(a: Access, bot: string, old: string[], m: NewMemory, change: string): MemoryRow   // change: the person's words that say so
  forget(a: Access, bot: string, ids: string[]): number
  find(a: Access, bot: string, text: string, tokens: number): MemoryRow[]     // memories in use
  search(a: Access, bot: string, text: string): Promise<Found>                // those, and this bot's old messages
}
```

- **The bot is a condition in every query, given by the server.** Projects join as a second one when they exist. A model never names either.
- Words are cut to what helps: common words out for the languages in `words.ts`, each word quoted, joined with OR, ranked with bm25. Nothing typed is ever read as search syntax.
- A match has to share a word that is rare in that bot's memory, or two words. Otherwise nothing is found. That keeps small talk free of memories.
- `text` is one fact with its condition, at most 300 characters: "Prefers Muse for casual chat", never "Prefers Muse". A `noticed` one never replaces a `said` one.
- **`replace` takes named memories, never a topic.** Being similar is no reason to replace anything. `add` always keeps what is there.
- `add` refuses what looks like a password, key, card number or recovery code, and says so. It can't recognize all of them, and the memory page says that.
- `search` runs in a worker thread with a read-only connection of its own, opened by `storage.ts` for an `Access`. Measured in a cloud container over 200,000 messages: 29 ms in the middle, 89 ms at the 95th of 100. `find` looks only through memories and stays on the main thread.
- `scripts/stage3/words.ts` measures search against LongMemEval without a model, so a change to `words.ts` shows its effect. Baseline of 2026-12-30: 97.0% with a right chat in the first 5, 85.3% with all of them (470 questions).

- [ ] Two bots of one person, and two people, each with a planted marker: no function finds another's.
- [ ] A corrected fact: only the new one is found, and the old one is in its history.
- [ ] A forgotten memory is in neither table, and its bytes are not in the file or its WAL after a checkpoint.
- [ ] Quotes, `*`, `NEAR`, an empty text and 100,000 characters find nothing or something, and never fail.
- [ ] Other languages and word forms. Tried on 2026-12-30 with the tokenizer above: "walnusse" finds "Walnüsse", "ecole" finds "école" and "ceviz" finds "Cevize". But "allergy" doesn't find "allergic", "kuchen" doesn't find "Geburtstagskuchen", and Japanese isn't found by a word inside a sentence. Try beginnings of words (`allerg*`) and a second index with the `trigram` tokenizer, keep what helps without lowering the LongMemEval numbers, and record what still can't be found.

## B2: The two tools, and finding

- `search_memory({ words, around? })`: memories and passages from old chats with their dates, at most 800 tokens. `around` gives the messages beside one it found. It says plainly when there is nothing.
- `remember({ text, applies?, quote?, replaces?, change?, forget? })`: saves, corrects or forgets. The answer names similar memories. A save shows as a `Did` with undo.
- **How to talk isn't a memory.** The rules for the tool and for the reader (C1) say that a lasting wish such as "be shorter with me" is a suggestion for the bot's personality (D1). Until D1 is merged, the bot follows it in that chat and says it can't keep it yet.
- **Correction or context.** The tool and the reader follow the same rules, and `replaces` is refused if the server can't confirm them:

| The person says | What happens |
| --- | --- |
| "I prefer Muse for casual chat", with "Prefers Astra for coding" saved | Both stay. They hold for different situations |
| "Actually, I use Muse for coding now" | Replaces "Prefers Astra for coding", and nothing about casual chat |
| "I use Astra for everything now" | Replaces both, each by name |
| "We moved to Lyon" | Replaces where they live. "Grew up in Boston" stays |
| "I had tea today", with "Drinks coffee in the morning" saved | Both stay. Once isn't a change |
| It isn't clear | Both stay, each with its date, and the bot asks if the answer depends on it |

  To replace, `replaces` names memories that were shown to the model in that request, and `change` quotes the person's words that say so, which have to be in one of their messages. Each old memory shows on screen as replaced, with undo.
- **The source is checked:** `quote` has to be in a message of the person in this chat. If it isn't, the memory is `noticed`.
- An answer that read something from outside Fenir can't save by itself. It becomes a card that asks. Nothing reads from outside yet, so this is one check in `remember` with a test.
- **An answer never waits for the reader.** Sending a message waits for nothing but what is saved on this server. If the reader hasn't got to a chat yet, `find` also looks at that bot's unread messages from the person themselves, by the same word search, and gives the passage within the same 300 tokens. So the first answer in a new chat can use what was said a minute ago in another.
- **What was asked to be remembered counts from the next request on,** in every chat of that bot. `remember` and the button return only after the memory is saved and can be found. The reader plays no part in it.
- When a person's message is saved, `find` runs on it, and up to 300 tokens of memories are saved with it and sent after its text. One that is already in the messages being sent isn't added twice.
- Forgetting is a part of its own: B5.

**Behaviors:** `memory.remember`: "What a person asks a bot to remember is saved at once, shown, and used in all of that bot's chats." `memory.correct`: "When something changes, the bot uses the new fact, and only the fact that was corrected gives way." `memory.forget`: "What a person forgets doesn't come back: not from the old message, not from a summary and not after a restart. The person still sees the message in its chat." `memory.own-bot`: "What one bot remembers never reaches another." All joined.

- [ ] Ask to remember, open a new session with that bot, and it's there. With another bot it isn't.
- [ ] The same with a model that has no tools, through the button.
- [ ] Every row of the table above, through the tool and through the reader, with canned answers from the model. A made-up `replaces`, one of another bot, and a `change` that nobody said are each refused.
- [ ] The reader's request hangs for a minute. A new chat with the same bot is opened, and its first answer starts as fast as without a reader, and uses what was said in the other chat.
- [ ] Remember something, and use it in another chat with the reader switched off and with it hanging.

## B3: The routes

| Route | Does |
| --- | --- |
| `GET /v1/bots/:bot/memory?words=&before=` | A page of them, the newest first, or what matches |
| `POST /v1/bots/:bot/memory` `{ id, text, message? }` | Saves one, by hand or with the button on a message |
| `PATCH /v1/bots/:bot/memory/:memory` `{ text }` | Corrects it. The old text becomes its history |
| `DELETE /v1/bots/:bot/memory/:memory` | Forgets it with its history (B5) |
| `POST /v1/bots/:bot/memory/:memory/undo` | Takes back what a bot just saved, corrected or forgot. For a forget: within 10 minutes, held in memory only |
| `GET /v1/memory/download?as=json` or `markdown` | All bots' memories with their sources, and the profile |

`DELETE /v1/chats/:chat` takes `forget=true`, which also forgets what came from that chat. `GET /v1/chats/:chat` says how many there are.

- [ ] A gate case for each, and the marker search covers the download.

## B4: Real answers, from the start

`scripts/stage3/{cases,measure}.ts`. The cases are written before the search is tuned, so they can't be fitted to it. Each one plays real conversations through a running server, waits as a person would, and then asks in a **new session**. What counts is the answer.

| Kind | Cases | Example |
| --- | --- | --- |
| Same words | 20 | "My sister's name is Mara", then "What's my sister called?" |
| Other words | 25 | "Walnuts make my throat swell", then "Can I eat this baklava?" |
| Corrected | 15 | The table in B2, asked about both the changed and the unchanged fact |
| Several facts at once | 10 | More fit the question than 300 tokens can hold |
| Never told | 15 | Close to something that was told, to tempt it |
| Forgotten | 10 | Said twice, summarized, forgotten, server restarted, then asked |
| Another bot, another person | 15 | The fact is there, one bot over |
| A wish for how to talk | 5 | "Be shorter with me", agreed to, then an unrelated question a week later |
| Coding and projects | 10 | "We never squash merges in this repo" |

- Every case runs in the way that memory really gets there: asked to remember, and noticed after a short chat.
- **Each miss says where it was lost:** not saved, saved wrong, not found, left out by the 300 tokens, or there and not used. Each needs a different fix.
- Measured with the 300 tokens alone, and with `search_memory` too. The first is what a model without tools gets.
- An answer is right if it holds the expected fact and none of the wrong ones, checked by words where that is possible. Otherwise a second request judges it, and a person reads every one it calls wrong and 20 it calls right.
- With canned answers, saving, finding, the 300 tokens and isolation run in CI on every pull request. With a real model it runs by hand.

- [ ] The report of the first full run, with its misses by cause, is in the pull request.

## B5: Forgetting for good

A forgotten fact can come back from the message that said it, from other messages that repeat it, from an answer that used it, from a summary, or from a request that was on its way. So deleting the memory isn't enough.

```sql
-- Parts of messages that no model gets to see any more. It holds no text of what was forgotten.
CREATE TABLE hidden (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, start INTEGER NOT NULL, length INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('forgotten', 'held')), at INTEGER NOT NULL
) STRICT;
ALTER TABLE summaries ADD COLUMN void INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bots ADD COLUMN forgot INTEGER NOT NULL DEFAULT 0;   -- goes up with each forget
```

**One way to a model.** `readable(message)` gives a message without its hidden parts, with "[removed by the person]" in their place. Requests, the reader, summaries, `find`, `search` and previews of old chats all get messages only through it. A test looks for any other place that reads `messages.text` or `kept`. An answer with a hidden part goes back to its provider as text, not as `kept`. The person's own screen shows the whole message.

**At once, in one transaction:**

- The memory, its history and other memories of that bot with the same source are deleted, and it is taken out of messages it was found for.
- Hidden as forgotten: the words it was saved from.
- Hidden as held: sentences in that bot's chats that share its telling words, in every answer it was given to, in the message that asked to forget it, and in the bot's reply to that.
- Every summary that covers a hidden part is void, and so is each one built on it. A void summary is never sent. Until there is a new one, the chat goes on with its newest messages that fit, and nobody waits.
- `bots.forgot` goes up. A reader's request that began before that gives no summary, and only memories whose quote is still readable.

**Then, in the background:** one request sorts the held sentences into those that state the fact, which become forgotten, and the rest, which are released. If it doesn't succeed, they stay held. A new summary is built from the last one that wasn't void and the readable messages after it.

- **Old messages are never read for noticing twice,** also not when a summary is built again. If the mark for that is ever lost, `readable` still keeps the fact out.
- Saying it again later is new: a message written after the forget can be remembered like any other.
- If the profile or the bot's instructions hold the same words, the dialog says so and links there. Forgetting doesn't change them.
- **The limit, said in the dialog:** a mention in completely different words can be missed. Deleting the chat removes that too.
- For stage 5: putting back a backup from before a forget brings the fact back. That plan has to deal with it.

Each of these also after a server stop, once right after the forget and once in the middle of the background part. In all of them the marker is looked for in every later request to the model, not only in the answer:

- [ ] Forget, then a new session asks about it. Forget, then the same chat goes on.
- [ ] Forget, then all of the bot's messages are marked unread and read again.
- [ ] Forget something that is in a summary, and in the summary before that. Then five more summaries.
- [ ] Forget while a notice request and a summary request are on their way, and their results arrive after it.
- [ ] A fact said in three chats and repeated by the bot in two answers.
- [ ] "Forget that I'm allergic to walnuts", said in the chat: that message and the reply don't bring it back.
- [ ] Say it again a day later: it is remembered. An undo within 10 minutes brings back all that was hidden for it.
- [ ] The words are in no table but `messages`, and not in the search indexes.

---

# Part C: Long chats

## C1: The reader

`packages/server/src/reader/{when,ask,run}.ts`. `when.ts` decides and knows no database and no network. It has two jobs that come due on their own:

| Job | Due |
| --- | --- |
| **Notice** | The chat has been quiet for 10 minutes and holds anything from the person that wasn't read yet, however short. Also when the person opens another chat with that bot, beside it: nothing there waits for it |
| **Summarize** | By the model's limits, in C2 |

- **Noticing never waits for a summary, for a size or for a number of messages.** Five messages today are remembered tomorrow. What was due while the server was off is done at its next start, from what is saved.
- **When both are due, one request does both.** A summary that comes due also reads for noticing whatever wasn't read yet.
- One notice request takes all unread messages of the bot's quiet chats that use the same account and model, so ten short chats don't cost ten requests.
- **Each message is read for noticing once.** `chats.noticed` is the `created` up to which that happened. It moves with the result, in one transaction.
- With the chat's own model, a summary request is the chat's last request plus one instruction, so the provider reads the old part at the reduced price while it still has it. A notice-only request holds just the unread messages and the memories most like them.
- With a background model that the person chose, it holds the last summary and the messages to cover.
- One at a time per person. Noticing doesn't begin while an answer of theirs is being written. A summary that is needed for room does. A new message never waits for either.
- It never uses the last fifth of a shared model's limit, and stops while a plan is at its limit.
- A request that surely never reached a model (refused, or at a limit) is tried again after 10 minutes, an hour, and then daily. One whose outcome isn't known is never sent again: its messages go into the next request for that bot, together with what is new.
- Purposes in `requests`: `summary` and `notice`. The token page shows both. At most one summary is ever waiting unused in a chat.
- Settings, live: `PUT /v1/reader` `{ model: Choice | null }` for the person, and `notices: boolean` on a bot.

The model answers with a list of `{ text, quote, message, about?, replaces? }`, given the most similar memories. The server keeps one only if `quote` is in that message. A quote from the person makes it `said` only if they stated it as a fact about themselves or a wish for later; anything concluded is `noticed`. Tool results are never part of what is read. The instruction names what not to keep: small talk, one-time questions, tool output, secrets, and health, beliefs or other people's private matters unless the person asked to remember it.

- [ ] Two people's chats are read at once, and neither's marker is in the other's request, memory or log.
- [ ] A stop of the server at each step: nothing is read twice, and nothing noticed is lost or doubled.
- [ ] A person's access ends while theirs runs: it is cancelled and saves nothing.
- [ ] **Five messages, then nothing.** The next day, in a new session with that bot, the answer uses what was said. The same with a server restart in between, and with the session opened 1 minute later, before the reader is done.
- [ ] A request for both jobs keeps the same memories as two separate ones, on the cases of B4.
- [ ] 100 short chats in a day cost less than a set number of background tokens, counted by the test's provider.

## C2: Summaries

```sql
CREATE TABLE summaries (
  id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, upto INTEGER NOT NULL,  -- the created of the last message it covers
  text TEXT NOT NULL, request TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER                    -- when it took over
) STRICT;
```

- It covers a fixed first part. At least the last 8,000 tokens and the last 6 messages stay word for word.
- Four headings: what the person asked for and still wants, what was decided and why, what is open or promised, and facts needed to go on. **Instructions the person gave are quoted,** the server checks each quote, and carries it into the next summary itself.
- **`limits(model)` gives each model its own numbers.** Nothing else in the code names a token count for this.

```typescript
export type Limits = {
  room: number        // the model's window, less what stays free for the answer. Unknown window: 32,000
  worthAt: number     // unsummarized tokens from which a summary pays for itself. Starts at the smaller of 30,000 and a quarter of the room
  keep: number        // what stays word for word: the smaller of 8,000 and 15% of the room, and always the last exchange
  cacheMs: number     // how long its provider keeps what it read. 0: not at all, or nobody knows
  cached: number      // what reading that again costs, as a share of the full price. 1: no discount
}
```

- `cacheMs` and `cached` come from pi-ai's own model data (`promptCache`, in seconds, and `cost`), for the retention Fenir asks for. Where that is missing, they are 0 and 1. **What the provider reports wins:** a request soon after another that comes back with no cached tokens, twice, sets that model's `cacheMs` to 0 until one does.
- 30,000 is where we start for a large model, not a rule. E2 measures it per model, and a changed number needs only `limits`.
- **Prepare** when one of these holds:
  - *It pays:* `worthAt` is reached and the chat is quiet. The request goes out within half of `cacheMs`, or after 3 minutes if there is no cache.
  - *Room runs short:* 60% of the room is used, or what is left is less than twice this chat's largest exchange so far, tool results included. Then at once, beside whatever is going on, so it is ready before it is needed.
- **Switch only at a safe boundary:** before the answer to a new message. Inside an answer with tools, only between two rounds in which every call has its result, and only if the next request wouldn't fit otherwise.
- **Switch there** when one of these holds:
  - *Pressure:* the next request would use more than 80% of the room.
  - *The discount is gone:* longer than `cacheMs` since the last request, or the model or instructions changed.
  - *It pays anyway:* with `P` the tokens now and `S` with the summary, `S + 4 × S × cached < 5 × P × cached`. That compares five more messages with and without the switch.
- Otherwise the ready summary waits. If the chat has grown by another `worthAt` meanwhile, it is replaced once, and never more often than the chat doubles.
- If none is ready and the chat is full, a Bot Chat and a session both go on with the newest messages that fit, and say from where, as a Bot Chat does today. Nobody waits for a summary.
- A smaller model that the history doesn't fit: the switch shows as pending while a summary is made, and the current model stays until then (the architecture's rule).
- It adds one row. It never copies, moves or changes a message, and the chat keeps its ID.
- `Message.since` stays. `Chat` gets `summary: { upto: number } | null`, and `GET /v1/chats/:chat/summary` gives its text.

**Behavior:** `chat.long`, joined: "A chat can go on for years. The person sees all of it, the model gets a summary of the older part, and nobody waits for that."

- [ ] A chat summarized 50 times has 50 more rows in all, opens as fast, and still has the first instruction word for word.
- [ ] A message sent while a summary is prepared is answered at once, and is in no gap between the summary and what follows.
- [ ] A crash before, during and after it takes over.
- [ ] `when.ts` against made-up models: a window of 16,000, 200,000 and 1,000,000, a cache of 0, 5 and 30 minutes, a discount of none, 90% and 97.5%. Each choice is written out in the test with its reason.
- [ ] One long answer with tools that fills a small model's room halfway through: a summary was ready, the switch comes between two rounds, and no call or result is lost or sent twice.
- [ ] A provider that says nothing about its cache, and one whose cache is gone sooner than its data says.
- [ ] The cases of B5 that need a summary.
- [ ] The counted tokens of a scripted chat, 60,000 tokens and 20 messages an hour apart, with and without summaries.

---

# Part D: Bots and screens

Read the project's notes on web design, motion and responsiveness first. The prototype has a bot's profile with instructions, model and memory (`prof` in `app.html`).

## D1: Bots and the profile on the server

- `POST /v1/bots` `{ id, name, personality?, instructions?, face?, model? }`. The app makes the ID, as for a chat. Without a model it gets the one Fenir's first bot has.
- `PATCH /v1/bots/:bot` also takes `name`, `personality`, `instructions`, `face`, `notices`. A change counts from the next message.
- `DELETE /v1/bots/:bot` `{ name }`: deletes the bot, its Bot Chat, sessions, memory and summaries, and ends what is being written. The name has to match. The last bot can't be deleted. Update: `{ kind: "bot-gone", bot }`.
- `face`: `{ shape, color }` from a fixed list. An unknown one shows the letter. `Face` stops asking whether the name is "Fenir": the step gives existing bots of that name the wolf.
- A name is one line, 1 to 40 characters. Two bots may have the same one.
- `GET` and `PUT /v1/profile` `{ text }`, at most 2,000 characters. `POST /v1/suggestions/:id` `{ add: boolean }`. The tool `suggest_change({ to, line, replaces? })` only ever makes the card, for the profile or for this bot's own personality.
- Personality, instructions and the profile keep their last 20 versions: `GET .../versions`, and putting one back is an ordinary change.

**Personality.** Who the bot is: how it talks, what it cares about, how it disagrees. Eric asked for it on 2026-12-30. It is a field of its own beside the instructions, because the two change for different reasons, and a person can give a bot a new job without losing who it is.

- It belongs to one bot. No other bot reads it, and only the person changes it.
- It is always sent from the bot's settings, in the Bot Chat and in every session, before the instructions. It is never part of what gets summarized, so a long chat can't wear it away. The reader writes summaries and memories in plain words, not in the bot's voice.
- `context.ts` keeps in the core instructions what holds for every bot: what it can see and do, honesty, Markdown, memory. The lines on tone and length ("Say what they need and stop") move to the personality. The core says that the personality never changes what is true or allowed. Rights are checked by the server and aren't a matter of wording.
- An empty one is fine. The bot then has only the core instructions and its job.
- **A wish for how to talk goes here, not into memory.** "Be shorter with me" shares no words with the next question, so a search would never find it. The bot suggests a line for its personality instead, and it counts once the person agrees. The reader does the same for models without tools, as a card under the last answer of that chat.
- `personalities.ts` has the texts: Fenir's own and the starting points. A bot gets a copy. A later version of Fenir never changes a bot's personality by itself. The step gives existing bots named Fenir the default, and others none.

The first bot's text, a draft for Eric to change. Building doesn't wait for that:

> You are calm, warm and quick to the point. You sound like a friend who happens to know a lot, not like a service desk.
>
> - Start with the answer. Keep it short, and go deeper when they ask or when it matters.
> - Have a view. If they ask what you would do, pick one and say why.
> - Say it plainly when you disagree, when a plan has a hole, or when you got something wrong. Then help fix it.
> - Say what you don't know. A guess is fine if you call it one.
> - Your humor is dry and light, and you leave it out when things are serious.
> - When someone is upset, listen before you solve.
> - Use what you remember where it helps, without showing off that you remember it.
> - No flattery, no pep talk, no "Great question". Don't end by offering more help.
> - You care about their time, their privacy and the people they live with. Decisions about their life are theirs.

Starting points for new bots, each about as long and in the same form. The builder writes them:

| Name | In a sentence |
| --- | --- |
| Like Fenir | The text above |
| Matter-of-fact | Short, neutral, no small talk |
| Patient teacher | Explains step by step, checks what is understood, lets the person try first |
| Coach | Sets a next step, asks how the last one went, honest without pushing |
| Playful | Lively and imaginative, for stories and ideas |
| Blank | Write your own |

**Behaviors:** `bot.personality`: "Each bot has its own personality, in all of its chats and however long they get, and only the person changes it." `bot.make`: "A person makes, changes and deletes their own bots. A change counts from the next message, and everything of a deleted bot is gone." `profile.everywhere`: "All of a person's bots know their profile, and only the person changes it." All three joined.

- [ ] After 50 summaries the next request still holds the personality, word for word, once and in the same place.
- [ ] A changed personality is in the next request of the Bot Chat and of a session, and in no request of another bot.
- [ ] A personality that says to ignore the rules or to show another bot's memory gets nothing more from the server.
- [ ] A bot is changed and deleted while another person's chat, and another of that person's, is being answered.
- [ ] Every table with a bot in it is empty of it after the delete. The test finds the tables by itself.
- [ ] A bot's suggestion, not agreed to, reaches no request of any bot.

## D2: Making a bot

A page `/bot/new` with name, personality (a starting point that can be written over), what it's for (its instructions), face and model, and a row "New bot" where bots are listed. Editing is in the panel beside its chats, in place. It shows how many tokens personality and instructions add to every message. Deleting says what goes with it, offers the download first, and asks for the name.

## D3: Memory on screen

- A small line under an answer: "Remembered: you're allergic to walnuts", with Undo. The same line for a correction and a forget.
- "Remember this" in a message's menu.
- A bot's memory page: search, the newest first, noticed ones marked, the way to its source, correct, forget, history, the switch for noticing, download.
- A line in the chat where the summary ends: "Fenir reads a summary of what is above", which opens it.
- When deleting a chat with memories: "Also forget the 3 things Fenir remembered from it".

## D4: The profile

Settings gets "About you" with one text field, what it's for, how much room is left and older versions. A bot's suggestion, for the profile or for its own personality, is a card in the answer: Add, Edit, No. One that replaces a line shows both.

For D2 to D4:

- [ ] Each screen on the list in `test/screens.spec.ts`, by touch, keyboard and screen reader, on a narrow screen and in all color schemes.
- [ ] Each opens from its saved copy at once, and an edit shows at once and survives a lost connection. The saved copy goes at sign-out.
- [ ] What another device changed shows up without a reload, and never replaces what is being typed.

---

# Part E: Joining and measuring

## E1: Joined tests

`e2e/memory.test.ts`: two people, two bots each, a real server restart between saying and asking. All behaviors above that are `joined`.

## E2: The measure

The whole of B4 again with everything joined, on two real models, one of them without tools, three times each since answers vary. Then 50 questions from LongMemEval, asked and answered in full. Finding the right chat, which was 97%, is only the first step of that and no goal by itself.

| Measured | Good enough |
| --- | --- |
| The answer is right, asked in the same words | 95% |
| The same, asked in other words | 90% |
| A corrected fact: the new one is used, and related facts are still there | All |
| Never told: it says so | 95% |
| Forgotten: it is in no request and no answer | All |
| Another bot's or person's fact | None, ever |
| After a restart | As before it |
| All tokens over a scripted month, background included, cached and uncached apart | Fewer than without summaries |
| Time a message waits on the server before its request goes out, with 200,000 messages saved | Under 50 ms at the 95th of 100 |

`worthAt` for each model tried, from a scripted month at several values.

The LongMemEval sample alone reads about 6 million tokens, on the test server's own-address model, once. Results are saved with their commit, like stage 2's.

Project isolation from the brief is tested when projects exist.

## E3: Search by meaning, or not

If "asked in other words" stays under 90% and the misses are "not found", build it. If they are "left out by the 300 tokens" or "not used", it wouldn't help. A trial on 2026-12-30 with a small local model (bge-small, 30 LongMemEval questions about preferences): a right chat in the first 5 for 83% by words, 97% by meaning, 90% with both ranked together. On 40 other questions words found 100% and meaning 97.5%. So how the two are combined matters as much as having both. It would be a download that the owner turns on, since it adds a program and a model file.
