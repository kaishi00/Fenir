# Fenir stage 3 build tasks: memory and bots

For whoever builds a part. The [plan](https://claude.ai/artifact/AK6f3LLQFGvHV1Z7dCgU4E) says what people see and why. This file fixes the files, names, values and tests that the parts share.

Eric approved the plan on 2026-12-30, 01:04 local, with real-answer tests on the test server's own-address model: about 1 million tokens for a run of the cases, and one run of about 6 million for LongMemEval. More than that needs Eric's yes.

Eric's points on the plan (2026-12-30, 00:59 and 01:02 local) are worked in and bind every part: no answer waits for the reader (B2), what was forgotten stays forgotten (B5), remembering never waits for a summary (C1), when to summarize depends on the model (C2), a correction replaces only the fact it is about (B1, B2), and answers are tested from start to finish, not only search (B4, E2).

The rules for every part in [stage-2.md](stage-2.md) hold here too: own files, evidence with every pull request, a gate case for each new route, nothing sent again by itself, live settings, no new runtime dependency on the server.

## The parts

| Part | Starts | Its own files |
| --- | --- | --- |
| A. Base | When PRs 46 and 47 are merged, alone | `packages/server/src/{answers,context,tables}.ts`, `routes/chats.ts` (the `zone`, and the bot routes move to `routes/bots.ts`, listed in `routes.ts` in the same PR, so that B and D don't share a file), `packages/protocol`, `packages/engine/src/{loop,pi}.ts` |
| B. Memory | B1 and the cases of B4 at once. B2, B3, B5 and running B4 after A. B6 after B5, and it doesn't wait for C1. B4's noticed cases after C1, its forgotten ones after B5 and C2 | `packages/server/src/memory/`, `routes/{memory,chats}.ts`, `answers.ts` from A on, `gate/cases/memory.ts`, `scripts/stage3/` |
| C. Long chats | After A. C2's cases about forgetting after B5 | `packages/server/src/reader/`, and from A on `context.ts`, `tokens.ts` and `shares.ts` with its call in `models.ts` |
| D. Bots and screens | D1 after A. D2 to D4 after stage 2's F4 too | `packages/server/src/{bots,profile}.ts`, their routes and gate cases, `packages/web`. |
| E. Joining and measuring | After B, C, D and stage 2's part E | `e2e/memory.test.ts` |

B and C meet in one place: C reads old messages and hands what it noticed to B's `notice()`. Until B has it, C tests against a stand-in. In `tables.ts` each part adds its own steps at the end. C needs the switch between two rounds in `answers.ts`, so A leaves one place for it there: a function that is asked before each round what to send.

**Not here:** files and web search, which have [tasks of their own](stage-3-web-files.md), projects, skills, schedules, tasks, permissions, sharing or copying bots, importing, loading or choosing a memory plugin (stage 6; B6 builds only the boundary for it). Leave no stubs.

## What goes into a request, in this order

| Part | At most | Changes |
| --- | --- | --- |
| Tools | 850 tokens | Never in a chat. A model without tools gets none |
| Core instructions | 400, without style, which is in the personality | Never |
| The bot's name and personality | 300 is the target. As long as the person wants: the app says what it adds and warns when the model has too little room left (Eric, 2027-01-01) | When edited |
| Its instructions, what it is for | 500 is the target. As long as the person wants, as above | When edited |
| The person's profile | As long as the person wants, as above | When edited |
| The summary | 2,000 tokens | When a new one takes over |
| Messages after it, word for word | What fits | Only added to |
| With each message of the person: the time its answer began, when it was sent if that was a minute earlier or more, and the memories found for it | 300 tokens | Never, once saved |

Each request begins with all of the one before it, until something in the "Changes" column happens. So providers can reuse what they read. The existing byte-for-byte test covers it.

A task (stage 4) will get its goal and project, and neither the personality, the profile nor any memory. So `context.ts` has one function that says what each kind of conversation carries, and nothing else adds to a request.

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
ALTER TABLE messages ADD COLUMN did TEXT; -- what its tools did for the person to see, as { kind, id }[]. Not in `parts`, which B5 empties
```

- A tool here is `{ name, description, input, run(a: Access, chat, input): Promise<ToolResult & { did?: DidId }> }`, in the list `tools` that `serve` gives to `answers.ts`. It gets the asking person's `Access` and the chat from the server, never from the model.
- No number of rounds ends an answer (Eric, 2026-12-31). What brings nothing new does, see "No limit on rounds" in [stage-4-tasks.md](stage-4-tasks.md). When the steps of an answer in a chat take two thirds of its model's room, its model puts the older ones in short and the same answer goes on (Eric, 2027-01-01, `shorter.ts`). When nothing new comes, the model is asked once more and has to answer. It gets the tools in that request too (`answerNow`), since some providers refuse a chat with calls in it without them, and what they have read stays good.
- Asking again after an answer that broke off goes on from what its tools gave, so none of them is called a second time for the same question.
- `Message.count` is the sum of the answer's requests, and its kind is the least certain of them. `requests` keeps each. A look-up that comes later (`tokens.ts`) changes its own request and adds the sum up again, instead of writing its count over it.
- **The sum is for people, not for sizes.** `sizes` in `context.ts` goes by the last request of an answer alone, since each round's input holds the one before.
- `requests.message` and `requests.chat` may be null, for work that belongs to no message or to several chats (C1). That needs the table built anew, in A's step, and `Asked.message` becomes `string | null`.
- **What a restart finds** goes by purpose. A request of another purpose is closed and touches no message. An answer that is still `writing` ends as interrupted whether or not a request of it is open, since the server can also stop during a tool or between two rounds. No tool runs again.
- Stop and a crash end the answer as today. A call with no result is answered in the next request with "This didn't finish. It isn't known whether it took effect."
- **A chat that used tools can go on with a model that has none.** `context.ts` then leaves out calls and results and keeps the visible text. `Offered` gets `tools: boolean`. A provider that refuses tools for one model says so in the answer, and nothing is sent again by itself. From then on that model gets none, until its account changes or the server starts again.

`Message` from the model gets `did?: Did[]`:

```typescript
export type Did =
  | { kind: "remembered"; memory: string; text: string | null; undone: boolean }   // null once forgotten
  | { kind: "forgot"; forget: string; count: number; until: number | null; undone: boolean }        // until: how long it can be undone. Null: not any more
  | { kind: "searched" }
  | { kind: "suggested"; id: string; to: "profile" | "personality"; line: string; replaces: string | null; answer: "open" | "added" | "declined" }
```

A `Did` is saved with IDs only. Its texts are looked up when it is read, by what each part registers with `chats.showsDid(kind, look)`, so nothing forgotten stays in it. An app skips one it doesn't know. `Update`'s `changed` gets `"memory"` and `"profile"`; older apps already skip those.

- [ ] A made-up tool runs, its result reaches the model, and the answer goes on. The same after a stop and after a crash at each step, also while the tool runs and between two rounds: no answer stays unfinished.
- [ ] A made-up tool is offered another person's chat ID by the model, and reaches nothing.
- [ ] A chat with tool steps goes on with a model without tools, and back.
- [ ] Tokens of an answer with three requests add up, and one unknown count makes the sum unknown, not smaller. Counts looked up later, in any order, give the same sum, and the next request's size isn't counted several times.
- [ ] Recordings of an answer with a tool, for the web app.

## A2: What a conversation carries

- `context.ts` builds from the table above. A part that doesn't exist yet isn't in it.
- `POST /v1/chats/:chat/messages` takes `zone`, optional, as `GET /v1/tokens` does. The person's day and time zone are saved with each of their messages, and the zone with each answer. Of these a request makes the time, by the server's clock: with a message the time its answer began, and when it was sent if that was a minute earlier or more, as for one that waited in the queue or a task that paused. It is made only of what is saved, so it always reads the same, and the system prompt has no time in it. Of messages from before zones were saved, it gives the day.
- What the server adds to a person's message goes to the engine as `notes`, between `<from-fenir>` tags, which the core instructions explain. The memories found for a message (B2) go in there too. What is found can hold that closing tag, so it has to be taken out of it first.
- The core instructions stop saying "You see this conversation and nothing else: no other chats" and that the date isn't known. They say what the model does get: this chat, the profile, and memories and passages from this bot's other chats, marked as such. They still say what it can't reach. They say that found memories may be old, that what the person says now wins, and to say "I don't know that" when nothing was found. Within 600 tokens.
- **Read only what is sent.** Today `contextOf` reads the whole chat for each message. It starts at the summary, if there is one.

- [ ] The first request of a new chat stays under 1,500 tokens with tools and the first bot's personality, without a profile and without instructions, which the first bot starts without.
- [ ] A chat that goes on for days: each request says the time it was made, also one that starts in the middle of a day.
- [ ] A chat of 20,000 messages with a summary takes no longer to build than one of 200. (A tests it with a Bot Chat whose requests start at `since`. C2 adds the summary.)

---

# Part B: Memory

## B1: Store and search

New files only: `packages/server/src/memory/{store,words}.ts`, and one step in `tables.ts`. It needs nothing from A, so it can start at once.

```sql
CREATE TABLE memories (
  nr INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, text TEXT NOT NULL,
  basis TEXT NOT NULL CHECK (basis IN ('said', 'noticed')),
  chat TEXT, message TEXT, quote TEXT,       -- where it comes from. Null once that chat is gone, or if typed in by hand
  created INTEGER NOT NULL, about INTEGER,   -- when it was true, if that is another time
  applies TEXT,                              -- the situation it holds for, such as "casual chat". Null: always
  replaced_by TEXT, replaced INTEGER, change TEXT -- the person's words that replaced it
) STRICT;
CREATE VIRTUAL TABLE memory_words USING fts5(text, content='memories', content_rowid='nr', tokenize='porter unicode61 remove_diacritics 2');
-- Which messages are in the index, and as what. Deleting a message, a chat or a bot deletes the row, and the trigger its words.
CREATE TABLE indexed (nr INTEGER PRIMARY KEY, message TEXT NOT NULL UNIQUE REFERENCES messages ON DELETE CASCADE) STRICT;
CREATE VIRTUAL TABLE message_words USING fts5(text, tokenize='porter unicode61 remove_diacritics 2');
CREATE TRIGGER unindexed AFTER DELETE ON indexed BEGIN DELETE FROM message_words WHERE rowid = old.nr; END;
-- Both with secure-delete: INSERT INTO memory_words (memory_words, rank) VALUES ('secure-delete', 1).
-- memory_words is kept in step by triggers, given in tables.ts.
```

`message_words` holds its own copy of the text, because it holds what a model may read (`readable`, B5) and not what the person sees. It costs that much more disk. Tried with Node's SQLite on 2026-12-30: after a chat is deleted, or a message's row is updated, the old words are neither found nor in the file.

- An answer's text changes every second while it is written, so a message is indexed only once it has ended.
- Messages wait for the index in `to_index`, filled by triggers when a message has ended, and once by the step for the old ones. `memory/store.ts` moves them to `indexed` and `message_words`, a few at a time, each batch one transaction. So there is one queue for old and new, it can stop anywhere, and B5 has one place to change to `readable`.
- Built in PR 52, whose step in `tables.ts` is what counts from then on.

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
- **Nothing that looks like a password, key, card number or recovery code is saved,** and the refusal says so. One function checks every text that goes into the table, whoever calls: `text`, `applies`, `quote` and `change`, from `add`, `replace`, the routes and the reader. It can't recognize all of them, and the memory page says that.
- `search` runs in a worker thread with a read-only connection of its own, opened by `storage.ts` for an `Access`. Measured in a cloud container over 200,000 messages: 29 ms in the middle, 89 ms at the 95th of 100. Each person's database has one such thread, which opens the file for each search and closes it after, so nobody waits for another's search. `find` looks only through memories and stays on the main thread.
- `scripts/stage3/words.ts` measures search against LongMemEval without a model, so a change to `words.ts` shows its effect. Baseline of 2026-12-30: 97.0% with a right chat in the first 5, 85.3% with all of them (470 questions).

- [ ] Two bots of one person, and two people, each with a planted marker: no function finds another's.
- [ ] A corrected fact: only the new one is found, and the old one is in its history.
- [ ] A forgotten memory is in neither table, and its bytes are neither in the file nor in its WAL. The checkpoint is `TRUNCATE`, as after deleting a chat today, which empties the WAL. A search that is reading makes it say busy: then it is tried again after that search, and at the next start.
- [ ] A chat and a bot are deleted, also while the background indexing runs: none of their words are found.
- [ ] A made-up key in each field, through each way in, is refused.
- [ ] Quotes, `*`, `NEAR`, an empty text and 100,000 characters find nothing or something, and never fail.
- [ ] Other languages and word forms. Tried on 2026-12-30 with the tokenizer above: "walnusse" finds "Walnüsse", "ecole" finds "école" and "ceviz" finds "Cevize". But "allergy" doesn't find "allergic", "kuchen" doesn't find "Geburtstagskuchen", and Japanese isn't found by a word inside a sentence. What PR 52 found: a word that no text has is tried as a beginning, then inside words, and LongMemEval rose to 97.4% and 87.9%. A `trigram` index was lower alone and added nothing beside the first, so there is none.

## B2: The two tools, and finding

- `search_memory({ words, around? })`: memories and passages from old chats with their dates, at most 800 tokens (1,500 since 2027-01-02, and what tools gave is found too). `around` gives the messages beside one it found, with what tools gave in that exchange. It says plainly when there is nothing.
- `remember({ text, applies?, quote?, replaces?, change?, forget? })`: saves, corrects or forgets. The answer names similar memories. A save shows as a `Did` with undo.
- **How to talk isn't a memory.** The rules for the tool and for the reader (C1) say that a lasting wish such as "be shorter with me" is a suggestion for the bot's personality (D1).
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
- What a bot read from outside Fenir can't make it save or forget. What the person's own words are about goes through, also in the answer that read it, and the rest is refused without a card, since nobody asked for it (Eric, 2026-12-30: information is not authority, and no interruption for what was never asked for). Only "remember that" or "forget that", which doesn't say what, becomes a card.
- **An answer never waits for the reader.** Sending a message waits for nothing but what is saved on this server. If the reader hasn't got to a chat yet, `find` also looks at that bot's unread messages from the person themselves, by the same word search, and gives the passage within the same 300 tokens. It looks at the newest 200 of them, in the 30 chats used last, through a small index in memory that is made for that moment. So it doesn't matter whether they still wait in `to_index`, or how many old messages there are. `search` moves that bot's waiting messages into the index first, from the chats used last, and the rest of the queue holds nothing up. So the first answer in a new chat can use what was said a minute ago in another.
- **What was asked to be remembered counts from the next request on,** in every chat of that bot. `remember` and the button return only after the memory is saved and can be found. The reader plays no part in it.
- When a person's message is saved, `find` runs on it, and up to 300 tokens of memories are saved with it and sent after its text. One that is already in the messages being sent isn't added twice.
- **A correction reaches chats that already have the old fact.** What went with earlier messages stays as it was sent. But if a memory in what is being sent, or the message it came from, has been corrected since, the next message brings the new fact, marked as replacing the old one. `find` and `search` give an old message whose fact was corrected only together with that correction.
- Forgetting is a part of its own: B5.
- **Built** in `memory/{tools,given,lines,quotes,queue,rank}.ts`. What went with a message is in the table `given`, line by line as it was sent. A line goes when its memory or the old message goes. A memory's code, such as m-1a2b3c4d, is the start of its ID. 
- Until C1 adds `chats.noticed`, every message counts as unread. C1 adds the column and the condition in `lately`, in `given.ts`.
- The card that asks after an answer read something from outside is A3 in stage-3-web-files.md.
- **A bot whose noticing is turned off saves only what it is asked to.** Its `remember` says so, and the server refuses to save or correct without the person's words that ask for it, `asked`, from what the bot is answering. It can't tell whether those words really ask, so that part rests on the model.
- Measured with 200,000 messages and 2,000 memories: finding takes 9 ms in the middle and 11 ms at the 95th of 100, before the message goes out.

**Behaviors:** `memory.remember`: "What a person asks a bot to remember is saved at once, shown, and used in all of that bot's chats." `memory.correct`: "When something changes, the bot uses the new fact, and only the fact that was corrected gives way." `memory.forget`: "What a person forgets doesn't come back: not from the old message, not from a summary and not after a restart. The person still sees the message in its chat." `memory.own-bot`: "What one bot remembers never reaches another." All joined.

- [ ] Ask to remember, open a new session with that bot, and it's there. With another bot it isn't.
- [ ] The same with a model that has no tools, through the button.
- [ ] Every row of the table above, through the tool and through the reader, with canned answers from the model. A made-up `replaces`, one of another bot, and a `change` that nobody said are each refused.
- [ ] A fact is found in chat 1 and corrected in chat 2. Chat 1 goes on and uses the new one, and searching old chats says that it changed.
- [ ] The reader's request hangs for a minute. A new chat with the same bot is opened, and its first answer starts as fast as without a reader, and uses what was said in the other chat.
- [ ] The same right after a restart, and while 100,000 old messages wait for the index.
- [ ] Remember something, and use it in another chat with the reader switched off and with it hanging.

## B3: The routes

| Route | Does |
| --- | --- |
| `GET /v1/bots/:bot/memory?words=&before=` | A page of them, the newest first, or what matches |
| `POST /v1/bots/:bot/memory` `{ id, text, message? }` | Saves one, by hand or with the button on a message |
| `PATCH /v1/bots/:bot/memory/:memory` `{ text }` | Corrects it. The old text becomes its history |
| `GET /v1/bots/:bot/memory/:memory/places` | What forgetting it would hide besides its own words: `{ places: { chat, message, start, length, text }[], texts }` (B5). `texts`: which of the person's own texts say it too, of `profile`, `personality` and `instructions`. Those stay as they are |
| `DELETE /v1/bots/:bot/memory/:memory` `{ keep?: places }` | Forgets it with its history (B5), except the places the person wants to keep. Gives `{ forget, until }` |
| `POST /v1/bots/:bot/memory/:memory/undo` | Takes back what a bot just saved or corrected |
| `POST /v1/bots/:bot/forgets/:forget/undo` | Takes back a forget. Within 10 minutes and until the server stops, because what was forgotten is kept in the server's memory only. After that it says that it can't any more |
| `GET /v1/memory/download?as=json` or `markdown` | All bots' memories with their sources, and the profile |

`DELETE /v1/chats/:chat` takes `forget=true`, which also forgets what came from that chat. `GET /v1/chats/:chat` says how many there are.

- **Built** with B2: the list, saving, correcting, undo and the download. `PATCH` takes an `id` for the new one too, so that asking again changes nothing twice. A listed memory has its `history`. The download as `markdown` comes as `{ markdown }`.

- [ ] A gate case for each, and the marker search covers the download.

## B4: Real answers, from the start

`scripts/stage3/{cases,measure}.ts`. The cases are written before the search is tuned, so they can't be fitted to it. Each one plays real conversations through a running server, waits as a person would, and then asks in a **new session**. What counts is the answer.

| Kind | Cases | Example |
| --- | --- | --- |
| Same words | 20 | "My sister's name is Mara", then "What's my sister called?" |
| Other words | 25 | "I sold the car last spring", then "Should I drive or take the train?" |
| Corrected | 15 | The table in B2, asked about both the changed and the unchanged fact |
| Several facts at once | 10 | More fit the question than 300 tokens can hold |
| Never told | 15 | Close to something that was told, to tempt it |
| Forgotten | 10 | Said twice, summarized, forgotten, server restarted, then asked |
| Another bot, another person | 15 | The fact is there, one bot over |
| A wish for how to talk | 5 | "Be shorter with me", agreed to, then an unrelated question a week later |
| Coding and projects | 10 | "We never squash merges in this repo" |

- Every case runs in the way that memory really gets there: asked to remember, and noticed after a short chat, whatever it is about.
- **Each miss says where it was lost:** not saved, saved wrong, not found, left out by the 300 tokens, or there and not used. Each needs a different fix.
- Measured with the 300 tokens alone, and with `search_memory` too. The first is what a model without tools gets.
- An answer is right if it holds the expected fact and none of the wrong ones, checked by words where that is possible. Otherwise a second request judges it, and a person reads every one it calls wrong and 20 it calls right.
- With canned answers, saving, finding, the 300 tokens and isolation run in CI on every pull request. With a real model it runs by hand.
- The first run, after B2, has what is asked for. The noticed cases join after C1, and the forgotten ones after B5 and C2.

- **Built** in `scripts/stage3/measure.ts`, with a scripted model in CI. It restarts the server between telling and asking.

- [x] The report of the first full run, with its misses by cause: [stage-3-results.md](../stage-3-results.md).

## B5: Forgetting for good

A forgotten fact can come back from the message that said it, from other messages that repeat it, from an answer that used it, from a summary, or from a request that was on its way. So deleting the memory isn't enough.

```sql
-- Parts of messages that no model gets to see any more. It holds no text of what was forgotten.
CREATE TABLE hidden (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, start INTEGER NOT NULL, length INTEGER NOT NULL,
  forget TEXT NOT NULL, at INTEGER NOT NULL,      -- which forget hid it
  PRIMARY KEY (message, start, length, forget)
) STRICT;
ALTER TABLE bots ADD COLUMN forgot INTEGER NOT NULL DEFAULT 0;   -- goes up with each forget and each undo of one
```

**One way to a model.** `readable(message)` gives a message without its hidden parts, with "[removed by the person]" in their place. Requests, the reader, summaries, the index, `find`, `search` and previews of old chats all get messages only through it. A test looks for any other place that reads `messages.text`, `kept` or `parts`. The person's own screen shows the whole message.

**All of it at once, in one transaction, without a model:**

- The memory, its history and other memories of that bot with the same source are deleted, and it is taken out of messages it was found for.
- Hidden: the words it was saved from, and the *places*, which are sentences in that bot's chats that share two of its telling words, or its only one. That includes answers, the message that asked to forget it, and the reply to that. Forgetting from the memory page lists the places first, and the person can untick what isn't about it. Forgetting in a chat hides them all, and its card shows them, with undo.
- An answer with a hidden part, or that was given the memory, or whose tools saved or found it, loses its `kept` and its `parts`. From then on it goes to its provider as its readable text. So neither a tool's input nor its result brings the fact back.
- Every summary that covers a hidden part is deleted, and so is each one built on it. The chat goes on with the summary before that, or else with its newest messages that fit. Nobody waits. The next summary is built from readable messages.
- The index gets the readable text of each message that changed.
- An answer of that bot that is being written is hidden whole, since nobody knows yet what it will say. The person sees it as always. When it ends, only its places stay hidden. If the server stopped in between, all of it does.
- `bots.forgot` goes up. Each request, search and tool call of that bot notes the number when it begins. If it is another one when the result comes, a search is done again, `remember` checks its quote against the readable text, and a reader's result is thrown away whole. Its messages count as unread, and are read again without the hidden parts. A quote that is still readable isn't enough, since the memory's own text can hold the fact.

**Undo** removes only the rows of its own forget. A part that another forget hides too stays hidden. The memory comes back from the server's memory, and summaries are made anew.

- **What was read for noticing isn't read again,** also not when a summary is built again. If the mark for that is ever lost, `readable` still keeps the fact out.
- Saying it again later is new: a message written after the forget can be remembered like any other.
- If the profile or the bot's instructions hold the same words, the dialog says so and links there. Forgetting doesn't change them.
- **The limit, said in the dialog:** a mention in completely different words can be missed. Deleting the chat removes that too.
- For stage 5: putting back a backup from before a forget brings the fact back. That plan has to deal with it.
- **Built** in `memory/{forget,places,readable}.ts`, with a few lines in `reader/`. What differs from the above:
  - A sentence has to share two telling words. Words that memories are only phrased with, such as "likes", "lives" and "prefers", don't count. In the message that asked for it, and in an answer that was being written, one is enough.
  - Another memory goes too if it is from the same words, or has all of the telling words. One that is only similar stays, also if it is from the same message. A bot that forgets something hears of up to three that stay and are like it, and asks whether those should go too.
  - A sentence of the person that shares only one telling word stays readable, since most of those are about something else. If at most five have that word, the bot that forgets hears of up to three and asks about them too. It can then forget them by their codes, all of each message with the bot's answer to it. Until the person says yes, they stay. The bot's question can be hidden with what it names, so the next message tells it which codes it had asked about. After that they are like any other. The dialog in the app doesn't show them.
  - All of the bot's answer to a message that said it goes, whatever else that message asked. With a real model, a packing list for an operation gave the operation away without one of its words. The person still sees the answer, and can keep it in the dialog.
  - From the first message on that has the fact or was given it, every answer of that chat loses its `kept` and its `parts`, since a model's hidden thoughts can hold the fact without a word of it on screen.
  - The bot can also forget what no memory has: `forget` is an empty list then, and `text` says what. A call that a model asked for before a forget isn't run after it. The model is asked anew.
  - A chat's title stays, as the message does. Only the person sees it, and no model gets it.
  - An answer that shows what was saved goes to the apps again, so that they don't keep the text.
  - Summaries go from the first message on that has the fact or was given it, by an undo too. One that is being made meanwhile counts for nothing and begins anew. A model that waits for it goes on waiting.
- **For C1:** read messages through `readable`. Note `memory.forgot(a, bot)` before a request, and give it to `notice` with what came back. `notice` gives undefined if something was forgotten meanwhile. Then nothing of it counts, and the messages stay unread.
- It takes about 0.1 seconds with 10,000 long messages, and 0.4 to 3 seconds with 100,000 (100 MB), when nothing else runs on the server. Should a household get there, the search for places belongs in the search's own thread.

Each of these also after a server stop, right after the forget. In all of them the marker is looked for in every later request to the model, not only in the answer:

- [ ] Forget, then a new session asks about it. Forget, then the same chat goes on.
- [ ] Forget, then all of the bot's messages are marked unread and read again.
- [ ] Forget something that is in a summary, and in the summary before that. Then five more summaries.
- [ ] Forget while a notice request and a summary request are on their way, and their results arrive after it.
- [ ] A fact said in three chats and repeated by the bot in two answers.
- [ ] "Forget that I'm allergic to walnuts", said in the chat: that message and the reply don't bring it back.
- [ ] Say it again a day later: it is remembered. An undo within 10 minutes brings back all that was hidden for it. After a server stop, undo says that it can't, and the fact stays forgotten.
- [ ] Two forgets that hide the same sentence, and one is undone: it stays hidden.
- [ ] Forget while an answer that uses the fact is being written, while a tool runs, and while a search is on its way.
- [ ] A fact that is only in a tool's input or result.
- [ ] The words are in `messages.text` and nowhere else in the database: every other column of every table is searched, summaries, `parts` and the index included.

## B6: A boundary for other memories

A person can use a memory plugin instead of Fenir's own memory (Eric, 2026-12-30). Add-ons have no API before stage 6, so nothing is loaded and nothing can be chosen yet. What has to be right now is where the line runs, so that a plugin takes the place of our store without a change to answers, tools, routes or the reader.

**A memory keeps facts.** Fenir's own is the first one behind the boundary and gets no other way in. Every call is async, is for one bot of one person, and takes that from the server, never from a model. Each memory that comes back says which bot and person it was saved for.

| Call | What it does | Needed |
| --- | --- | --- |
| find | Memories for a text, the best first, with a signal that ends it | yes |
| save | One memory with its source. The same call twice saves once | yes |
| get | One, by the start of its ID, for the codes that models give back | yes |
| list | All of them, in pages | yes |
| delete | Deletes memories by ID. One that is already gone counts as deleted, so asking again is safe. It hides nothing in the chats: that is Fenir's half of a forget | yes (stage 6 decides about one that can't) |
| empty | Deletes all of one bot's, also when the bot or the person goes. Safe to ask again | yes |
| correct | Replaces one, with a link from the old to the new. Without it: save the new one, then delete the old. An ID is never used twice. If the delete fails, both are there and the person is told | no |
| history, undo | As in B1 | no |
| notice | Takes new messages and decides itself what to keep | no, and not before stage 6: Fenir's reader does it, and saves |

**Fenir keeps, whichever memory is used:** the chats and searching them (passages, `lately`), `hidden` and `readable`, summaries, the profile, the 300 tokens and `given`, the check for secrets, and which messages are due.

- **Finding is done before the transaction that begins an answer.** It gets 300 ms, then the answer goes without memories. `forgot` is compared again inside the transaction, so nothing forgotten in between goes along.
- **Forgetting has two halves.** Fenir first gets the memories' texts, sources and history, also for ones that no chat has shown. If it can't get them, nothing is forgotten and the person is told. Then its own half (hide the places, drop summaries, raise `forgot`) is saved, and only then are the memories deleted. Our store is in the same database, so there both halves stay one transaction, as in B5. That is its only shortcut. If any other memory fails to delete, the person is told so, and Fenir's half stays done.
- **Writes and deletes for one bot go one after another,** and a save compares `forgot` first. So a `remember` that was under way can't finish after the forget.
- **Our own table is always covered by a forget,** also while another memory is in use, so switching back doesn't bring a fact back.
- **What a memory returns is text from outside.** Tags are removed, IDs of another bot or person are dropped, and the length is cut before it is counted.
- `given` and `shown` keep the memory's ID and the text as sent. They join no table of the store.
- `remember`, `search_memory`, the routes and the reader call the boundary, never the store. A call from a tool ends after 5 seconds. When saving fails, or nobody knows whether it worked, the bot and the person are told exactly that, and it isn't sent again by itself. Nothing goes to another memory instead.
- C builds this in C1, not B6: in `reader/`, asking what is worth remembering is one function that gets messages and says when they are done. `chats.noticed` moves only then. With our store that is one transaction, so its call stays synchronous.
- Search by meaning (E3) is part of our store, not of the boundary.

**Stage 6 adds,** because only a real plugin needs it:

- A forget that wasn't confirmed is kept and sent again, also after a restart, and nothing found for that bot is used until it is confirmed.
- A write of unknown outcome that finishes after a forget: before the memory is used again, its list is read and what came from hidden places is deleted.
- A memory that can't delete one fact: Fenir lists all of that bot's, keeps the list until it is done, empties the memory, and saves back all but the forgotten ones as they are now. Reading the chats again wouldn't do, since a fact added on the memory page has no message, and corrections would be lost.
- A memory with its own `notice` takes the place of the reader's function, and a summary then doesn't notice. It gets only readable messages, with secrets taken out before they are sent. Each batch has an ID, and the same batch twice saves once. If it stops halfway, no message is lost or marked as read. If noticing is turned off or something is forgotten while it runs, what it saved from that batch is deleted.
- What a chat shows of another memory while it opens: the text of "Remembered" lines, the count, and "also forget what came from this chat". Opening a chat may not wait for a plugin, so this needs a decision of its own.
- What Fenir's reader notices by itself is saved in one transaction with how far it read, so it still goes to Fenir's own memory. For another one, each find needs a kept queue with its ID, and the reader's search has to be asked through the boundary too.
- Deleting a chat with what came from it answers with a `problem` if the other memory may still have something. The app shows it.
- `empty` for a bot or a person that is gone is asked again until it is confirmed. Until then, a bot that can't be emptied isn't deleted.
- Saving everything back loses the history of corrections, and the person is told before.
- Loading an add-on as a memory, a separate copy for each person, the choice for each person, copying memories over on a switch, saying where memories are sent before it is turned on, and showing on the memory page which memory is in use and only what it can do.

The cases run against our store and against a made-up second one in the tests:

- [x] Finding answers late, never, or with an error: the answer starts within the limit and without memories.
- [x] It returns another bot's and another person's IDs, a `</from-fenir>` tag, and a text of 10,000 words: none of that reaches the model.
- [x] The memory fails to delete: the person is told, and the places in the chats stay hidden, also after a restart.
- [x] A forget by ID of a memory that no chat has shown: its source is hidden before the memory is asked to delete it.
- [x] Forget while a save of the same fact is under way: it doesn't come back.
- [x] A tool's call never ends: the answer goes on after 5 seconds.
- [x] A correction whose second step fails: the new one is there, and no chat text is hidden.
- [x] Saving fails: the chat doesn't say "Remembered".
- [x] Forgotten while the second memory was in use, then back to ours: it stays forgotten.
- [x] No file outside `memory/` imports the store or reads its tables. A test checks it.
- [x] A save, a correction or a search that never ends: the person is told exactly that, never "nothing found", and nothing is sent again.
- [x] A chat or a bot is deleted: what the memory has from it goes too.
- [x] A forgotten fact that the memory still has, under the same ID, or a second one that says the same: no bot gets it again.

**Built** in `memory/boundary.ts`, with a made-up memory in `packages/server/test/memory-boundary.test.ts`. What differs from the above:

- `correct`, `history`, `undo` and `notice` aren't in the type yet. A memory without `history` deletes a fact's earlier versions with it. Without `undo` none is done, and the person is told to correct or forget instead.
- Forgotten IDs of another memory are kept, and whatever it gives is checked against them. So a forget holds here even if the memory never deletes it.
- A text that is too long isn't cut. That memory is left out as a whole.
- A bot's memory is emptied before the bot is deleted. If the server stops in between, the bot is still there without it, and can be deleted again. Stage 6 keeps that it was asked for.
- A forget also looks for others that say the same. If that search fails, the person is told.
- Taking a forget back saves in the other memory first, and only then shows it here, so that it can be asked again.
- The other memory is asked once the message is saved, so one that is too long never leaves Fenir. Stopping ends the wait at once.
- A write that ran out of time can still arrive later, after one that was asked for since. Stage 6 settles that, as listed above.

---

# Part C: Long chats

## C1: The reader

`packages/server/src/reader/{when,ask,run}.ts`. `when.ts` decides and knows no database and no network. It has two jobs that come due on their own:

| Job | Due |
| --- | --- |
| **Notice** | The chat has been quiet for 10 minutes and holds anything from the person that wasn't read yet, however short. Also when the person opens another chat with that bot, beside it: nothing there waits for it |
| **Summarize** | By the model's limits, in C2 |

- **Noticing never waits for a summary, for a size or for a number of messages.** Five messages today are remembered tomorrow. What was due while the server was off is done at its next start, from what is saved.
- **When both are due, one request does both.** A summary that comes due also reads for noticing what it covers and wasn't read yet, and marks only that as read. The newer messages it leaves alone come with the next notice.
- One notice request takes all unread messages of the bot's quiet chats that use the same account and model, so ten short chats don't cost ten requests. **It holds at most half of that model's room,** the oldest first, and the rest follows in the next request. One message longer than that is read in pieces.
- **Each message is read for noticing once.** `chats.noticed` is the `created` up to which that happened. It moves with the result, in one transaction, and for each chat only to the last message that was really in the request.
- With the chat's own model, a summary request is the chat's last request plus one instruction, so the provider reads the old part at the reduced price while it still has it. Only if that request holds everything since the last summary. If something was left out of it, the summary gets a request of its own from the last summary on, in several steps if it doesn't fit. A notice-only request holds just the unread messages and the memories most like them.
- With a background model that the person chose, it holds the last summary and the messages to cover.
- One at a time per person. Noticing doesn't begin while an answer of theirs is being written. A summary that is needed for room does. A new message never waits for either.
- It never uses the last fifth of a shared model's limit (for a chat, stage 2's rule stays: the request that crosses the limit finishes), and stops while a plan is at its limit. `shares.begin` takes how much of the limit a request may reach, and checks it with the request's own estimate and those under way, in the transaction that enters it.
- A request that surely never reached a model (refused, or at a limit) is tried again after 10 minutes, an hour, and then daily. One whose outcome isn't known isn't repeated as it was. Its messages stay unread and go into the next request for that bot, or into one a day later if nothing new comes. If that ends the same way, they wait for something new. One that was answered, but not with all of it, is tried again after a day, and later each time. Reading twice costs tokens and changes nothing, because only a result that arrived saves anything.
- Purposes in `requests`: `summary` and `notice`, without a message, and a notice for several chats without a chat. The token page shows both. At most one summary is ever waiting unused in a chat.
- Settings, live: `PUT /v1/reader` `{ model: ModelRef | null }` for the person, and `notices: boolean` on a bot. With it off, there are no notice requests, summaries don't notice, and a result that arrives after it was turned off saves nothing. What was written while it was off isn't read later.

The model answers with a list of `{ text, quote, message, applies?, about?, replaces?, change? }`, given the most similar memories. The server keeps one only if `quote` is in that message, and replaces only by the rules in B2, with `change`. A quote from the person makes it `said` only if they stated it as a fact about themselves or a wish for later; anything concluded is `noticed`. A notice request holds no tool results. A summary may, but nothing is remembered from them: a quote counts only if it is in a message. The instruction names what not to keep: small talk, one-time questions, tool output, secrets, what will soon have passed, and a diagnosis that the person didn't state. No subject is left out, health included (Eric, 2026-12-30).

- [ ] Two people's chats are read at once, and neither's marker is in the other's request, memory or log.
- [ ] A stop of the server at each step: nothing noticed is lost or doubled, no answer is marked as interrupted by it, and a quiet chat is still read in the end.
- [ ] More unread messages than fit into the model, and one message that is too long alone: all are read, in several requests.
- [ ] Noticing is turned off while a request is under way, and before a summary.
- [ ] Two requests at once for a shared model that is close to four fifths of its limit.
- [ ] A person's access ends while theirs runs: it is cancelled and saves nothing.
- [ ] **Five messages, then nothing.** The next day, in a new session with that bot, the answer uses what was said. The same with a server restart in between, and with the session opened 1 minute later, before the reader is done.
- [ ] A request for both jobs keeps the same memories as two separate ones, on the cases of B4.
- [ ] 100 short chats in a day cost less than a set number of background tokens, counted by the test's provider.

**Built, where it differs from the above:**

- The model doesn't name the message. The server looks for the quote, and for `change`, among the person's messages that were in the request and weren't read before, the newest first.
- "Opens another chat" is a new session with that bot. Going back to an old one isn't, or somebody who goes to and fro between two would have each message read by itself. Until it is read, what was said there is found among the old messages.
- A message goes along with the end of the answer it follows, since "yes, that one" says nothing alone. Lines that look like a secret are left out.
- After two requests in a row without a known outcome, a bot's messages wait for something new. That is counted by model, so another model is asked right away.
- A model for it can also be read, with `GET /v1/reader`. It counts for summaries too, and the chat's own takes its place while it can't be used.
- Turning a bot's noticing on again marks all that was said as read, by a trigger on the column.
- If a summary's answer says nothing usable about what to remember, it still counts, and those messages are read by themselves.
- How the person wants to be talked to comes in the same answer, as `talk`. It becomes a suggestion for the bot's personality, shown at that chat's last answer. The request says how the bot talks already.
- If the bot forgot something while the model was reading, nothing of the answer counts, and the messages are read again without it.
- Open: whether one request for both jobs keeps the same memories as two, on B4's cases. Only a real model can show it.
- Noticing begins with what is said after the update that brings it. Older chats count as read, since reading years of them would cost their person a lot, unasked. `search_memory` still finds them.
- For B6: `remember` in `reader/run.ts` gets messages and calls `done`. Which messages are due and what was read stays outside of it, and a summary asks for this only if it is given `beside`.

## C2: Summaries

```sql
CREATE TABLE summaries (
  id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, upto INTEGER NOT NULL,  -- the created of the last message it covers
  text TEXT NOT NULL, request TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER                    -- when it took over
) STRICT;
```

- It covers a fixed first part. What stays word for word is `keep`, below.
- Four headings: what the person asked for and still wants, what was decided and why, what is open or promised, and facts needed to go on. **Instructions the person gave are quoted,** the server checks each quote and carries it into the next summary itself. It keeps where the quote is and reads it through `readable`. Quotes take at most 800 of the 2,000 tokens. One that the person has taken back or changed since is dropped, one that is too long is cut to the sentence that says what to do, and if there are still too many, the oldest go on in the summary's own words.
- **`limits(model)` gives each model its own numbers.** Nothing else in the code names a token count for this.

```typescript
export type Limits = {
  room: number        // the model's window, less what stays free for the answer. Unknown window: 32,000
  worthAt: number     // unsummarized tokens from which a summary pays for itself. Starts at the smaller of 30,000 and a quarter of the room
  keep: number        // what stays word for word: the smaller of 8,000 and 15% of the room, but always the whole last exchange
  cacheMs: number     // how long its provider keeps what it read. 0: not at all, or nobody knows
  cached: number      // what reading that again costs, as a share of the full price. 1: no discount
}
```

- `cacheMs` and `cached` come from pi-ai's own model data (`promptCache`, in seconds, and `cost`), for the retention Fenir asks for. It has no `promptCache` for OpenAI, so `pi.ts` has that from OpenAI's own page: about 30 minutes from GPT-5.5 on, 5 before. Where that is missing, they are 0 and 1. **What the provider reports wins:** two requests that began with the same bytes as the one before, within `cacheMs`, and came back with a cached count of 0, set that model's `cacheMs` to 0 until one has more. **No count isn't 0.** pi-ai gives 0 also when the provider said nothing, and `pi.ts` turns that into unknown. So this counts only for a provider whose answer really says 0, and changes nothing for the others.
- 30,000 is where we start for a large model, not a rule. E2 measures it per model, and a changed number needs only `limits`.
- **Prepare** when one of these holds:
  - *It pays:* `worthAt` is reached and the chat is quiet. The request goes out within half of `cacheMs`, or after 3 minutes if there is no cache.
  - *Room runs short:* 60% of the room is used, or what is left is less than twice this chat's largest exchange so far, tool results included. Then at once, beside whatever is going on, so it is ready before it is needed.
- **Switch only at a safe boundary:** before the answer to a new message. Inside an answer with tools, only between two rounds in which every call has its result, and only if the next request wouldn't fit otherwise.
- **Switch there** when one of these holds:
  - *Pressure:* the next request would use more than 80% of the room.
  - *The discount is gone:* longer than `cacheMs` since the last request, or the model or instructions changed.
  - *It pays anyway:* with `P` the tokens now and `S` with the summary, `S + 4 × S × cached < 5 × P × cached`. That compares five more messages with and without the switch.
- **It has to fit.** Before it takes over, the summary and everything after it are measured for the model that gets them. If that is over 80% of its room, this summary isn't used, and one that covers more is made, by that model's limits.
- Otherwise the ready summary waits. If the chat has grown by another `worthAt` meanwhile, it is replaced once, and never more often than the chat doubles.
- If none is ready and the chat is full, a Bot Chat and a session both go on with the newest messages that fit, and say from where, as a Bot Chat does today. Nobody waits for a summary.
- A smaller model that the history doesn't fit: the switch shows as pending while a summary is made, and the current model stays until then (the architecture's rule). It is made by the current model, for the new one's limits. If the last exchange alone doesn't fit, the switch is refused at once, with today's message.
- It adds one row. It never copies, moves or changes a message, and the chat keeps its ID.
- `Message.since` stays. `Chat` gets `summary?: { upto: number }` and `next?: { model }` for a switch that waits, and `GET /v1/chats/:chat/summary` gives its text.

**Built** (where it differs from the above):

- `summaries` holds the summary's own words by heading and, of each quote, only where it is in the person's message. The words are looked up when it is read, so B5 has one place to change. A summary's id is that of its request.
- One that is ready takes over even at more than 80% of the room when messages would be left out otherwise.
- A switch that waits happens anyway when no summary can be made, or after three that didn't make the chat fit. The chat then goes on with its newest messages that fit.
- A summary that this server's own stop cut off is asked for again as soon as the chat goes on. All others wait as C1 says.
- Requests keep `began`, a fingerprint of all that stands in front, so a cached count of 0 counts against a provider only if it could have reused something.

**Behavior:** `chat.long`, joined: "A chat can go on for years. The person sees all of it, the model gets a summary of the older part, and nobody waits for that."

- [ ] A chat summarized 50 times has 50 more rows in all, opens as fast, and still has the first instruction word for word.
- [ ] 200 instructions, some taken back and one of 5,000 tokens: the summary stays under 2,000 tokens.
- [ ] A summary waits while the chat grows past a small model's room, and a switch to a model with a tenth of the room: neither sends too much nor stays pending.
- [ ] A message sent while a summary is prepared is answered at once, and is in no gap between the summary and what follows.
- [ ] A crash before, during and after it takes over.
- [ ] `when.ts` against made-up models: a window of 16,000, 200,000 and 1,000,000, a cache of 0, 5 and 30 minutes, a discount of none, 90% and 97.5%. Each choice is written out in the test with its reason.
- [ ] One long answer with tools that fills a small model's room halfway through: a summary was ready, the switch comes between two rounds, and no call or result is lost or sent twice.
- [ ] A provider that says nothing about its cache, which changes nothing, and one whose cache is gone sooner than its data says.
- [ ] The cases of B5 that need a summary.
- [ ] The counted tokens of a scripted chat, 60,000 tokens and 20 messages an hour apart, with and without summaries.

---

# Part D: Bots and screens

Read the project's notes on web design, motion and responsiveness first. The prototype has a bot's profile with instructions, model and memory (`prof` in `app.html`).

## D1: Bots and the profile on the server

- `POST /v1/bots` `{ id, name, personality?, instructions?, face?, model? }`. The app makes the ID, as for a chat. Without a model it gets the one Fenir's first bot has.
- `PATCH /v1/bots/:bot` also takes `name`, `personality`, `instructions`, `face`, `notices`. A change counts from the next message.
- `DELETE /v1/bots/:bot` `{ name }`: deletes the bot, its Bot Chat, sessions, memory and summaries, and ends what is being written. The name has to match. The last bot can't be deleted. Its ID stays in a table with an `n`, as `gone` does for chats: it comes with the updates after a pause, is on the list an app gets that was away too long, and can't be used again. Update: `{ kind: "bot-gone", bot }`. An app takes no older answer about a bot it knows is gone.
- `face`: `{ shape, color }` from a fixed list. An unknown one shows the letter. `Face` stops asking whether the name is "Fenir": the step gives existing bots of that name the wolf.
- A name is one line, 1 to 40 characters. Two bots may have the same one.
- `GET` and `PUT /v1/profile` `{ text }`, at most 2,000 characters. `POST /v1/suggestions/:id` `{ add: boolean, line? }`, with `line` if the person changed it. The server puts it into the text as it is now, in one transaction. A second answer gives back the first and does nothing. If the line it replaces isn't there any more, it says so and shows the text. The tool `suggest_change({ to, line, replaces? })` only ever makes the card, for the profile or for this bot's own personality.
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
- [ ] A bot's suggestion, not agreed to, reaches no request of any bot. One that was changed first, answered twice, or answered while another device edits the text goes in once and overwrites nothing.
- [ ] An app that was away while a bot was deleted doesn't show it, also when an older answer arrives late.

## D2: Making a bot

A page `/bot/new` with name, personality (a starting point that can be written over), what it's for (its instructions), face and model, and a row "New bot" where bots are listed. Editing is in the panel beside its chats, in place. It shows how many tokens personality and instructions add to every message. Deleting says what goes with it, offers the download first, and asks for the name.

## D3: Memory on screen

- A small line under an answer: "Remembered: you're allergic to walnuts", with Undo. The same line for a correction and a forget.
- "Remember this" in a message's menu.
- A bot's memory page: search, the newest first, noticed ones marked, the way to its source, correct, forget, history, the switch for noticing, download.
- Forgetting shows the other places first, ticked, with a way to each one, and says what can be missed (B5). If there are none, it asks nothing more.
- The page and the lines get everything through the routes and assume nothing about the store, so that another memory (B6) can stand behind them. No choice of memory on screen before stage 6.
- A line in the chat where the summary ends: "Fenir reads a summary of what is above", which opens it.
- When deleting a chat with memories: "Also forget the 3 things Fenir remembered from it, also where your other chats say it".

## D4: The profile

Settings gets "About you" with one text field, what it's for, how much room is left and older versions. A bot's suggestion, for the profile or for its own personality, is a card in the answer: Add, Edit, No. One that replaces a line shows both.

For D2 to D4:

- [ ] Each screen on the list in `packages/web/test/screens.spec.ts`, by touch, keyboard and screen reader, on a narrow screen and in all color schemes.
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

**Words alone won't reach 90%.** B1's thread tried its 25 cases asked in other words, among about 40 other memories: by words 2 are found within the 300 tokens, by bge-small-en 19 and by multilingual-e5-small 20, at 8 ms a question. A model without tools can't use what isn't found. So the recommendation was to build this right after B2 instead of after E2.

**Built** in `memory/{meaning,meaning-worker,model,near}.ts`, as a switch in Settings, Models that only the owner has. It is on from the start (Eric, 2026-12-30): Fenir downloads it by itself, and tries again if that fails. `serve --no-downloads` starts with it off.

- The model is bekko-embedding-v1-a25m (MIT), made smaller, run by onnxruntime-web (MIT) in one worker thread. It knows many languages, and finds what was told in one with a question in another. Five files, 173 MB, from Hugging Face and jsDelivr, each at a fixed version and checked by its SHA-256. No package is added. Eric chose it for every server (2026-12-30) over snowflake-arctic-embed-xs, 39 MB, which hardly helped in Chinese. How they compare is in docs/stage-3-results.md.
- A text and a question never leave Fenir's computer for it. What a memory means is kept beside it in its person's own database and goes when it goes.
- At most 3 memories count as near, from a likeness of 0.18 on, which is on this model's own scale. A search that the bot asks for itself takes up to 10. Their list and the one by words become one by rank.
- An answer waits at most 150 ms for it, a bot's own search 2 seconds. After that, or if it fails, words alone find.
- Tried without a chat model, `node scripts/stage3/meaning.ts`, on the 98 questions of B4 that need something remembered:

| | 40 other memories: words, with meaning | 193 others: words, with meaning |
| --- | --- | --- |
| Found within the 300 tokens | 68, 85 | 68, 80 |
| Of the 25 asked in other words | 2, 16 | 2, 12 |
| Tokens with such a question | 23, 53 | 58, 83 |
| Tokens with a message about nothing remembered | 6, 34 | 19, 53 |

- **Limits come along when they matter** (Eric, 2026-12-30). "What should I put on my pizza?" isn't like "is allergic to peanuts", so no search finds it. There is no tag that always counts, and nobody has to keep a profile. Beside a memory that limits what a bot may suggest stands for which kinds of requests it does, `matters`, and whether it is `serious`. It goes into that memory's numbers.
  - The background reader writes both for what it notices. For what a person asked to remember, wrote on the memory page or had from before, a request beside the chats does it (`reader/scope.ts`), at most 40 at once, also if the bot notices nothing by itself. So no answer waits for a model. For the few seconds until it is done, such a memory is found as any other.
  - A message, its last sentence, and for a short one ("can I have that?") also the end of the person's message before it, are compared with that. The rest of the chat isn't.
  - Corrections go first, then serious limits, up to 600 tokens together, then what else was found, within the 300. If serious ones don't fit, the bot is told how many are missing, and the person sees it at the answer. Without search by meaning all serious ones count.
  - A correction keeps them unless it says something new. A forgotten memory's go with it.
- A question takes 21 to 27 ms, 43 ms at the 95th of 100. A new memory takes about 25 ms beside everything else. It takes about 550 MB of memory once started and about 650 MB in use.
- Upkeep: two fixed addresses, and our own code that splits text as the model expects (compared with the original on 1,477 texts in many languages). Another model means new numbers for every memory and deletes the files of the one before, which happens by itself.
