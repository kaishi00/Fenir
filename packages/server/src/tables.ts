// The tables of every database, as steps. Each runs once per database, in order,
// inside a transaction, and the table `steps` says which have run. A step that
// was merged never changes: a new one goes at the end. What is saved can also get another meaning that an older Fenir
// would read wrongly. Then a step says so too, if need be with no SQL, or going back to that Fenir would keep the data.
export type Step = { name: string; sql: string }

/** server.db */
export const houseSteps: Step[] = [
  { name: "stage-1", sql: `
CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, space TEXT NOT NULL REFERENCES spaces) STRICT;
CREATE TABLE IF NOT EXISTS members (space TEXT NOT NULL REFERENCES spaces, person TEXT NOT NULL REFERENCES people, PRIMARY KEY (space, person)) STRICT;
CREATE TABLE IF NOT EXISTS keys (fingerprint TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people) STRICT;
CREATE TABLE IF NOT EXISTS codes (fingerprint TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE IF NOT EXISTS runners (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, name TEXT NOT NULL, platform TEXT NOT NULL,
  fingerprint TEXT UNIQUE,                    -- none once it is removed
  record TEXT, changes INTEGER,               -- its record as last seen
  seen INTEGER, closed INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS offers (runner TEXT NOT NULL REFERENCES runners, space TEXT NOT NULL REFERENCES spaces, PRIMARY KEY (runner, space)) STRICT;
` },
  // A person without a password can't sign in: the set-up code or reset-password gives them one.
  { name: "sign-in", sql: `
ALTER TABLE people ADD COLUMN password TEXT;
DROP TABLE keys;
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people, fingerprint TEXT NOT NULL UNIQUE,
  device TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL
) STRICT;
CREATE TABLE invites (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, expires INTEGER NOT NULL) STRICT;
CREATE TABLE resets (person TEXT PRIMARY KEY REFERENCES people, fingerprint TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL) STRICT;
` },
  // A model account in someone's space that others may use. `person`: whose it is. A use is saved before its request is
  // sent, with our estimate, and says who, when and how much, and nothing else.
  { name: "shares", sql: `
CREATE TABLE shares (space TEXT NOT NULL, account TEXT NOT NULL, person TEXT NOT NULL REFERENCES people, shared INTEGER NOT NULL, UNIQUE (space, account)) STRICT;
CREATE TABLE limits (space TEXT NOT NULL, account TEXT NOT NULL, person TEXT NOT NULL REFERENCES people, tokens INTEGER NOT NULL, days INTEGER NOT NULL, UNIQUE (space, account, person)) STRICT;
CREATE TABLE uses (
  request TEXT PRIMARY KEY, space TEXT NOT NULL, account TEXT NOT NULL, person TEXT NOT NULL REFERENCES people,
  started INTEGER NOT NULL, counted TEXT NOT NULL, estimate INTEGER NOT NULL, input INTEGER, output INTEGER, cached INTEGER
) STRICT;
CREATE INDEX uses_person ON uses (space, account, person, started);
` },
  // The devices that people are told on. `sealed`: the address. They go with their session.
  { name: "targets", sql: `
CREATE TABLE targets (
  id TEXT NOT NULL, person TEXT NOT NULL REFERENCES people, session TEXT NOT NULL REFERENCES sessions ON DELETE CASCADE,
  transport TEXT NOT NULL, sealed TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE, preview INTEGER NOT NULL, created INTEGER NOT NULL, UNIQUE (person, id)
) STRICT;
CREATE INDEX targets_session ON targets (session);
` },
  // Whether others may choose faster answers, which cost its owner more.
  { name: "fast", sql: `
ALTER TABLE shares ADD COLUMN fast INTEGER NOT NULL DEFAULT 0;
` },
  // `kind`: local is the server's own computer, of which there is one, and remote one that was paired.
  { name: "runner-kinds", sql: `
ALTER TABLE runners ADD COLUMN kind TEXT NOT NULL DEFAULT 'remote';
CREATE UNIQUE INDEX runners_local ON runners (kind) WHERE kind = 'local';
` },
  // How often each person's bots searched the web on a day, and nothing of what for.
  { name: "web", sql: `
CREATE TABLE searches (person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (person, day)) STRICT, WITHOUT ROWID;
` },
  // How much a person's files may take. Without a row, as much as there is.
  { name: "file-limits", sql: `
CREATE TABLE file_limits (person TEXT PRIMARY KEY REFERENCES people ON DELETE CASCADE, bytes INTEGER NOT NULL) STRICT;
` },
  // A computer works for its own person only, and Fenir has one owner.
  { name: "one-owner", sql: `
DROP TABLE offers;
CREATE UNIQUE INDEX people_owner ON people (role) WHERE role = 'owner';
` },
  // `kind`: household is the server's own computer again, for everyone but the owner. Its row has the owner's name on it.
  { name: "runners-household", sql: `
CREATE UNIQUE INDEX runners_household ON runners (kind) WHERE kind = 'household';
` },
  // The languages that a person speaks in recordings, as a list of codes.
  { name: "speaks", sql: "CREATE TABLE speaks (person TEXT PRIMARY KEY REFERENCES people ON DELETE CASCADE, languages TEXT NOT NULL) STRICT;" },
]

/** Each space.db */
export const spaceSteps: Step[] = [
  { name: "stage-1", sql: `
CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY, runner TEXT NOT NULL, person TEXT NOT NULL, created INTEGER NOT NULL,
  command TEXT NOT NULL,                      -- the whole Command, as JSON
  state TEXT NOT NULL DEFAULT 'queued', stop INTEGER NOT NULL DEFAULT 0,
  outcome TEXT, output TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS commands_open ON commands (runner) WHERE state <> 'settled';
CREATE TABLE IF NOT EXISTS sign_ins (provider TEXT PRIMARY KEY, sealed TEXT NOT NULL) STRICT;
` },
  { name: "chats", sql: `
CREATE TABLE counter (n INTEGER NOT NULL) STRICT;   -- one row. Every change of a bot, chat or message takes the next number
INSERT INTO counter VALUES (0);
CREATE TABLE bots (id TEXT PRIMARY KEY, n INTEGER NOT NULL, name TEXT NOT NULL, account TEXT, model TEXT, created INTEGER NOT NULL) STRICT;
CREATE TABLE chats (
  id TEXT PRIMARY KEY, bot TEXT NOT NULL REFERENCES bots, kind TEXT NOT NULL CHECK (kind IN ('bot-chat', 'session')),
  n INTEGER NOT NULL, title TEXT NOT NULL, account TEXT, model TEXT, -- no model: its bot's
  created INTEGER NOT NULL, active INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX bot_chat ON chats (bot) WHERE kind = 'bot-chat';
CREATE INDEX chats_n ON chats (n);
CREATE TABLE gone (chat TEXT PRIMARY KEY, n INTEGER NOT NULL) STRICT; -- deleted chats
CREATE TABLE messages (
  id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, n INTEGER NOT NULL, created INTEGER NOT NULL,
  text TEXT NOT NULL,
  sender TEXT NOT NULL CHECK (sender IN ('person', 'model')),
  account TEXT, model TEXT, state TEXT, problem TEXT,
  count TEXT,                                 -- a Count, as JSON
  kept TEXT,                                  -- the whole answer as its provider wants it back
  UNIQUE (chat, created)
) STRICT;
CREATE INDEX messages_n ON messages (n);
CREATE TABLE requests (
  id TEXT PRIMARY KEY, chat TEXT NOT NULL, message TEXT NOT NULL,
  account TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'sent',         -- then done, stopped, failed, interrupted or lost
  counted TEXT NOT NULL DEFAULT 'unknown',    -- then final, estimated or none
  estimate INTEGER NOT NULL,                  -- ours, of the input
  input INTEGER, output INTEGER, cached INTEGER, -- empty until somebody said
  provider_id TEXT, started INTEGER NOT NULL, ended INTEGER
) STRICT;
CREATE INDEX requests_message ON requests (message);
` },
  { name: "starts", sql: `
CREATE TABLE starts (nr INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, n INTEGER NOT NULL) STRICT; -- each start of the server, and the counter then
` },
  // The key is sealed. `typed`: the person named the models, and nobody is asked for a list.
  { name: "accounts", sql: `
CREATE TABLE accounts (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, provider TEXT NOT NULL, name TEXT NOT NULL,
  address TEXT, sealed TEXT, typed INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
) STRICT;
CREATE TABLE lists (account TEXT PRIMARY KEY, models TEXT NOT NULL) STRICT; -- the models each account had when last asked, as JSON
` },
  { name: "until", sql: `
ALTER TABLE messages ADD COLUMN until INTEGER;  -- when a model that is at its limit can work again
` },
  { name: "since", sql: `
ALTER TABLE messages ADD COLUMN since TEXT;     -- the first message the model was given, if that wasn't the chat's first
` },
  // A new key that couldn't be tried yet, sealed. `ending`: its last characters. `why`: what the last try ended with.
  // `again`: when the next one is. Both `pending` and `again` are null once the provider has refused it.
  { name: "pending-keys", sql: `
ALTER TABLE accounts ADD COLUMN pending TEXT;
ALTER TABLE accounts ADD COLUMN ending TEXT;
ALTER TABLE accounts ADD COLUMN why TEXT;
ALTER TABLE accounts ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN again INTEGER;
` },
  // `look_at`: when to ask the provider what a request took. `looks`: how often it was asked.
  { name: "look-ups", sql: `
ALTER TABLE requests ADD COLUMN looks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE requests ADD COLUMN look_at INTEGER;
CREATE INDEX requests_look_at ON requests (look_at) WHERE look_at IS NOT NULL;
CREATE INDEX requests_started ON requests (started);
CREATE INDEX requests_chat ON requests (chat, started);
` },
  // The `created` of the last answer that the person has read. What had ended before this was kept counts as read.
  { name: "read", sql: `
ALTER TABLE chats ADD COLUMN read INTEGER NOT NULL DEFAULT 0;
UPDATE chats SET read = coalesce((SELECT max(created) FROM messages WHERE chat = chats.id AND sender = 'model' AND state <> 'writing'), 0);
` },
  { name: "sessions-by-use", sql: `
CREATE INDEX chats_active ON chats (active) WHERE kind = 'session'; -- so that a page of them takes as long with years of them
` },
  // Answers that a person may have to be told of. `shared`: it was given to the devices there were, a row for each in
  // `deliveries` until that is done or given up. A notice goes with its last one, and when its chat goes or is read.
  { name: "notices", sql: `
CREATE TABLE notices (
  id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, message TEXT NOT NULL UNIQUE,
  why TEXT NOT NULL, created INTEGER NOT NULL, shared INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX notices_chat ON notices (chat);
CREATE TABLE deliveries (notice TEXT NOT NULL REFERENCES notices ON DELETE CASCADE, device TEXT NOT NULL, tries INTEGER NOT NULL, again INTEGER NOT NULL, PRIMARY KEY (notice, device)) STRICT;
` },
  // How the chosen model is to answer. No effort: as it does by itself.
  { name: "effort", sql: `
ALTER TABLE bots ADD COLUMN effort TEXT;
ALTER TABLE bots ADD COLUMN fast INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chats ADD COLUMN effort TEXT;
ALTER TABLE chats ADD COLUMN fast INTEGER NOT NULL DEFAULT 0;
` },
  // What a bot remembers, and the words of that and of its old messages. `nr` is there because SQLite may give other rowids
  // to a table without one. `message_words` holds a text of its own: what a model may read. Only memory/ puts it there,
  // a little at a time, from the messages that wait in `to_index`.
  { name: "memory", sql: `
CREATE TABLE memories (
  nr INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE,
  text TEXT NOT NULL,                         -- never changes: a correction is another one
  basis TEXT NOT NULL CHECK (basis IN ('said', 'noticed')),
  chat TEXT, message TEXT, quote TEXT,        -- where it comes from. Null once that chat is gone, or if typed in by hand
  created INTEGER NOT NULL, about INTEGER,    -- when it was true, if that is another time
  applies TEXT,                               -- the situation it holds for. Null: always
  replaced_by TEXT, replaced INTEGER, change TEXT, change_chat TEXT -- the person's words that replaced it, and where they said them
) STRICT;
CREATE INDEX memories_bot ON memories (bot);
CREATE INDEX memories_chat ON memories (chat);
CREATE INDEX memories_change_chat ON memories (change_chat);
CREATE INDEX memories_replaced_by ON memories (replaced_by);
CREATE VIRTUAL TABLE memory_words USING fts5(text, content='memories', content_rowid='nr', tokenize='porter unicode61 remove_diacritics 2');
INSERT INTO memory_words (memory_words, rank) VALUES ('secure-delete', 1);
CREATE TRIGGER memories_in AFTER INSERT ON memories BEGIN INSERT INTO memory_words (rowid, text) VALUES (NEW.nr, NEW.text); END;
-- Only their IDs, so that an app that asks again to save one doesn't bring it back.
CREATE TABLE forgotten (id TEXT PRIMARY KEY) STRICT;
CREATE TRIGGER memories_out AFTER DELETE ON memories BEGIN
  INSERT INTO memory_words (memory_words, rowid, text) VALUES ('delete', OLD.nr, OLD.text);
  INSERT INTO forgotten (id) VALUES (OLD.id);
END;
CREATE TRIGGER chats_out BEFORE DELETE ON chats BEGIN -- a memory stays, without the words of the chat
  UPDATE memories SET change = NULL, change_chat = NULL WHERE change_chat = OLD.id;
  UPDATE memories SET chat = NULL, message = NULL, quote = NULL WHERE chat = OLD.id;
END;
CREATE TABLE indexed (nr INTEGER PRIMARY KEY, message TEXT NOT NULL UNIQUE REFERENCES messages ON DELETE CASCADE) STRICT;
CREATE VIRTUAL TABLE message_words USING fts5(text, tokenize='porter unicode61 remove_diacritics 2');
INSERT INTO message_words (message_words, rank) VALUES ('secure-delete', 1);
CREATE TRIGGER indexed_out AFTER DELETE ON indexed BEGIN DELETE FROM message_words WHERE rowid = OLD.nr; END;
CREATE TABLE to_index (nr INTEGER PRIMARY KEY, message TEXT NOT NULL UNIQUE REFERENCES messages ON DELETE CASCADE) STRICT;
INSERT INTO to_index (message) SELECT id FROM messages WHERE text <> '' AND state IS NOT 'writing' ORDER BY rowid;
-- An answer changes every second while it is written, so it waits here only once it has ended.
CREATE TRIGGER messages_in AFTER INSERT ON messages WHEN NEW.text <> '' AND NEW.state IS NOT 'writing' BEGIN INSERT INTO to_index (message) VALUES (NEW.id); END;
CREATE TRIGGER messages_changed AFTER UPDATE OF text ON messages BEGIN
  DELETE FROM indexed WHERE message = NEW.id;
  INSERT INTO to_index (message) SELECT NEW.id WHERE NEW.text <> '' AND NEW.state IS NOT 'writing' ON CONFLICT DO NOTHING;
END;
  ` },
  // The models the person keeps at hand, and how each last answered them.
  { name: "pins", sql: `
CREATE TABLE pins (account TEXT NOT NULL, model TEXT NOT NULL, effort TEXT, fast INTEGER NOT NULL, UNIQUE (account, model)) STRICT;
` },
  // An app's own ID for something that was remembered already, so that asking again finds that, or that it was forgotten.
  { name: "memory-asked", sql: "CREATE TABLE asked_as (id TEXT PRIMARY KEY, memory TEXT NOT NULL) STRICT;" },
  // What happened inside an answer, in order: a model's turn that asked for tools, then a row for each of its calls.
  // `did`: what the tools of an answer did that its person is shown, as JSON, with IDs only. A request without a
  // message or a chat is work that belongs to none, or to several.
  { name: "parts", sql: `
CREATE TABLE parts (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL,
  kept TEXT,                                  -- a turn as its provider wants it back
  text TEXT NOT NULL,                         -- what the person can see of that turn
  call TEXT, name TEXT, input TEXT,           -- one call
  result TEXT, failed INTEGER,                -- null until it ended
  PRIMARY KEY (message, nr)
) STRICT;
ALTER TABLE messages ADD COLUMN did TEXT;
CREATE INDEX messages_writing ON messages (chat) WHERE state = 'writing';
CREATE TABLE asked (
  id TEXT PRIMARY KEY, chat TEXT, message TEXT,
  account TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'sent',         -- then done, stopped, failed, interrupted or lost
  counted TEXT NOT NULL DEFAULT 'unknown',    -- then final, estimated or none
  estimate INTEGER NOT NULL,                  -- ours, of the input
  input INTEGER, output INTEGER, cached INTEGER, -- empty until somebody said
  provider_id TEXT, started INTEGER NOT NULL, ended INTEGER,
  looks INTEGER NOT NULL DEFAULT 0, look_at INTEGER
) STRICT;
INSERT INTO asked (rowid, id, chat, message, account, model, purpose, state, counted, estimate, input, output, cached, provider_id, started, ended, looks, look_at)
  SELECT rowid, id, chat, message, account, model, purpose, state, counted, estimate, input, output, cached, provider_id, started, ended, looks, look_at FROM requests;
DROP TABLE requests;
ALTER TABLE asked RENAME TO requests;
CREATE INDEX requests_message ON requests (message);
CREATE INDEX requests_look_at ON requests (look_at) WHERE look_at IS NOT NULL;
CREATE INDEX requests_started ON requests (started);
CREATE INDEX requests_chat ON requests (chat, started);
` },
  // The person's own day when they sent a message, such as 2026-12-30. Null for a model's, and for those from before this.
  { name: "days", sql: "ALTER TABLE messages ADD COLUMN day TEXT;" },
  // A chat's older part in short. `id`: that of the request it came from. `upto`: the `created` of the last message it
  // covers. `text`: the model's own words by heading, and `places`: where the person said what is quoted, both as JSON.
  // `used`: when it took over. One without waits, and there is at most one of those.
  // On a request, `summary` is the one it began with, `began` a fingerprint of all that stood in front, and `raw` our
  // estimate before what the provider counted corrected it. `next`: the model that a chat gets once a summary makes it fit, as JSON.
  { name: "summaries", sql: `
CREATE TABLE summaries (
  id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, upto INTEGER NOT NULL,
  text TEXT NOT NULL, places TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER
) STRICT;
CREATE INDEX summaries_chat ON summaries (chat, upto);
CREATE UNIQUE INDEX summaries_waiting ON summaries (chat) WHERE used IS NULL;
ALTER TABLE requests ADD COLUMN summary TEXT;
ALTER TABLE requests ADD COLUMN began TEXT;
ALTER TABLE requests ADD COLUMN raw INTEGER;
CREATE INDEX requests_model ON requests (account, model, started);
ALTER TABLE chats ADD COLUMN next TEXT;
` },
  // What went to the model with a person's message, line by line as it was sent. It goes when the memory or the old message
  // that it came from does. What was sent stays the same otherwise, so that a provider can reuse what it has read.
  { name: "given", sql: `
CREATE TABLE given (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL,
  memory TEXT, passage TEXT,                  -- the memory, or the message, that the line is about
  text TEXT NOT NULL,
  PRIMARY KEY (message, nr)
) STRICT;
CREATE INDEX given_memory ON given (memory) WHERE memory IS NOT NULL;
CREATE INDEX given_passage ON given (passage) WHERE passage IS NOT NULL;
CREATE INDEX memories_message ON memories (message) WHERE message IS NOT NULL;
CREATE TRIGGER memories_given AFTER DELETE ON memories BEGIN DELETE FROM given WHERE memory = OLD.id; END;
ALTER TABLE forgotten ADD COLUMN undone INTEGER NOT NULL DEFAULT 0; -- the person took back that it was saved
CREATE TRIGGER messages_given AFTER DELETE ON messages BEGIN DELETE FROM given WHERE passage = OLD.id; END;
` },
  // Who each bot is and what it is for, the profile that all of a person's bots read, and what was in these texts before.
  // `shape`: of its face. Null: a letter. A suggestion is a line that a bot would like to have in one of the texts. The
  // person answers it. The bots there were by the name of Fenir get what a first bot starts with.
  // `to_unindex`: whose words are still in `message_words`. Taking them out for good takes a millisecond each, so memory/ does it a little at a time.
  { name: "own-bots", sql: `
ALTER TABLE bots ADD COLUMN personality TEXT NOT NULL DEFAULT '';
ALTER TABLE bots ADD COLUMN instructions TEXT NOT NULL DEFAULT '';
ALTER TABLE bots ADD COLUMN shape TEXT;
ALTER TABLE bots ADD COLUMN color TEXT;
ALTER TABLE bots ADD COLUMN notices INTEGER NOT NULL DEFAULT 1;
CREATE INDEX chats_bot ON chats (bot);
CREATE TABLE gone_bots (bot TEXT PRIMARY KEY, n INTEGER NOT NULL) STRICT; -- deleted bots. Their chats aren't in \`gone\`
CREATE TABLE profile (text TEXT NOT NULL) STRICT; -- one row
INSERT INTO profile VALUES ('');
CREATE TABLE versions (
  nr INTEGER PRIMARY KEY, bot TEXT REFERENCES bots ON DELETE CASCADE, -- none for the profile
  field TEXT NOT NULL CHECK (field IN ('personality', 'instructions', 'profile')), text TEXT NOT NULL, until INTEGER NOT NULL
) STRICT;
CREATE INDEX versions_field ON versions (field, bot);
CREATE TABLE suggestions (
  id TEXT PRIMARY KEY, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  field TEXT NOT NULL CHECK (field IN ('personality', 'profile')), line TEXT NOT NULL, replaces TEXT,
  answer TEXT NOT NULL DEFAULT 'open' CHECK (answer IN ('open', 'added', 'declined'))
) STRICT;
CREATE INDEX suggestions_bot ON suggestions (bot);
CREATE INDEX suggestions_chat ON suggestions (chat);
CREATE TABLE to_unindex (nr INTEGER PRIMARY KEY) STRICT;
ALTER TABLE memories ADD COLUMN joined TEXT; -- the memory that took its place, if that was there before. Taking the correction back leaves that one
CREATE INDEX memories_joined ON memories (joined) WHERE joined IS NOT NULL;
UPDATE memories SET joined = replaced_by WHERE replaced > (SELECT m.created FROM memories m WHERE m.id = memories.replaced_by) + 1000; -- one that was made for a correction is as old as that
DROP TRIGGER indexed_out;
CREATE TRIGGER indexed_out AFTER DELETE ON indexed BEGIN INSERT INTO to_unindex (nr) VALUES (OLD.nr); END;
UPDATE bots SET shape = 'wolf', color = 'blue', personality = 'You are calm, warm and quick to the point. You sound like a friend who happens to know a lot, not like a service desk.

- Start with the answer. Keep it short, and go deeper when they ask or when it matters.
- Have a view. If they ask what you would do, pick one and say why.
- Say it plainly when you disagree, when a plan has a hole, or when you got something wrong. Then help fix it.
- Say what you don''t know. A guess is fine if you call it one.
- Your humor is dry and light, and you leave it out when things are serious.
- When someone is upset, listen before you solve.
- Use what you remember where it helps, without showing off that you remember it.
- No flattery, no pep talk, no "Great question". Don''t end by offering more help.
- You care about their time, their privacy and the people they live with. Decisions about their life are theirs.' WHERE name = 'Fenir';
UPDATE bots SET n = (SELECT n FROM counter) + (SELECT count(*) FROM bots b WHERE b.rowid <= bots.rowid);
UPDATE counter SET n = n + (SELECT count(*) FROM bots);
` },
  // Parts of messages that no model gets to see any more, and what hid them. None of it has the words. The index gets such
  // a message anew. `forgot` goes up with each forget and each undo of one.
  { name: "hidden", sql: `
CREATE TABLE forgets (id TEXT PRIMARY KEY, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, at INTEGER NOT NULL, undone INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE hidden (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, start INTEGER NOT NULL, length INTEGER NOT NULL,
  forget TEXT NOT NULL REFERENCES forgets ON DELETE CASCADE,
  PRIMARY KEY (message, start, length, forget)
) STRICT;
CREATE INDEX hidden_forget ON hidden (forget);
CREATE INDEX messages_did ON messages (chat) WHERE did IS NOT NULL;
ALTER TABLE bots ADD COLUMN forgot INTEGER NOT NULL DEFAULT 0;
ALTER TABLE forgotten ADD COLUMN forget TEXT;
CREATE TRIGGER hidden_in AFTER INSERT ON hidden BEGIN
  DELETE FROM indexed WHERE message = NEW.message;
  INSERT INTO to_index (message) SELECT id FROM messages WHERE id = NEW.message AND text <> '' AND state IS NOT 'writing' ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER hidden_out AFTER DELETE ON hidden BEGIN
  DELETE FROM indexed WHERE message = OLD.message;
  INSERT INTO to_index (message) SELECT id FROM messages WHERE id = OLD.message AND text <> '' AND state IS NOT 'writing' ON CONFLICT DO NOTHING;
END;
` },
  // `noticed`: the `created` up to which a chat was read for what is worth remembering. It begins with what is said from now
  // on, since years of older chats would cost their person a lot, unasked. What the person said while their bot
  // didn't notice anything isn't read once it does again, nor what was answered until then, `unheard`. `bot`: whose chats a request read for that. `reader`: the model
  // that reads, in one row, if the person chose one.
  { name: "noticing", sql: `
ALTER TABLE chats ADD COLUMN noticed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chats ADD COLUMN unheard INTEGER NOT NULL DEFAULT 0;
UPDATE chats SET noticed = coalesce((SELECT max(created) FROM messages WHERE chat = chats.id), 0);
CREATE TRIGGER bots_notices AFTER UPDATE OF notices ON bots WHEN NEW.notices = 1 AND OLD.notices = 0 BEGIN
  UPDATE chats SET noticed = coalesce((SELECT max(created) FROM messages WHERE chat = chats.id), 0) WHERE bot = NEW.id;
  UPDATE chats SET unheard = noticed WHERE bot = NEW.id;
END;
ALTER TABLE requests ADD COLUMN bot TEXT;
CREATE TABLE reader (account TEXT NOT NULL, model TEXT NOT NULL) STRICT;
` },
  // What a memory means, as numbers, if the owner turned that on. `model`: whose numbers they are. They go with the memory.
  { name: "meanings", sql: `
CREATE TABLE meanings (nr INTEGER PRIMARY KEY REFERENCES memories (nr) ON DELETE CASCADE, model TEXT NOT NULL, vector BLOB NOT NULL) STRICT;
` },
  // What each step of an answer cost. It holds no words, so a forget leaves it. `ms`: null if it never ended. `tokens`: our estimate of what came back.
  // `outside`: whether it is, or was given, something that neither the person nor Fenir wrote, see outside.ts. In `parts`: the call reads such a thing.
  // `asks`: what a bot wants to save or forget and may not by itself. The person answers it. `input`: what would be done, with the whole IDs of what
  // it names, and only `what` once it was a forget that is done. `forgot`: that of the bot at the time.
  { name: "outside", sql: `
CREATE TABLE step_counts (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL,
  tool TEXT NOT NULL, started INTEGER NOT NULL, ms INTEGER, failed INTEGER, tokens INTEGER,
  PRIMARY KEY (message, nr)
) STRICT;
ALTER TABLE messages ADD COLUMN outside INTEGER NOT NULL DEFAULT 0;
ALTER TABLE summaries ADD COLUMN outside INTEGER NOT NULL DEFAULT 0;
ALTER TABLE parts ADD COLUMN outside INTEGER NOT NULL DEFAULT 0;
CREATE TABLE asks (
  id TEXT PRIMARY KEY, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, input TEXT NOT NULL,
  forgot INTEGER NOT NULL, answer TEXT CHECK (answer IN ('done', 'declined')), at INTEGER
) STRICT;
CREATE INDEX asks_message ON asks (message);
` },
  // Texts that are too long for a chat, such as a page or a file, in pieces that a bot reads one at a time. `chat`: null for a file, which every
  // chat of its bot can read. `whole`: whether all its pieces are there. Nobody reads one before. `heading`: what a piece is under. `at`: its
  // place, from 1. Their words are in no index, see long/find.ts.
  { name: "long", sql: `
CREATE TABLE long (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('page', 'search', 'file')),
  bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, chat TEXT REFERENCES chats ON DELETE CASCADE,
  name TEXT NOT NULL, address TEXT, tokens INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, whole INTEGER NOT NULL DEFAULT 0,
  CHECK ((chat IS NULL) = (kind = 'file'))
) STRICT;
CREATE INDEX long_bot ON long (bot);
CREATE INDEX long_chat ON long (chat);
CREATE TABLE pieces (
  nr INTEGER PRIMARY KEY, long TEXT NOT NULL REFERENCES long ON DELETE CASCADE, at INTEGER NOT NULL,
  heading TEXT, page INTEGER, text TEXT NOT NULL, UNIQUE (long, at)
) STRICT;
` },
  // Where a page or a search leads, which a bot may open next in that chat. They go with it.
  { name: "links", sql: `
CREATE TABLE links (address TEXT NOT NULL, long TEXT NOT NULL REFERENCES long ON DELETE CASCADE, PRIMARY KEY (address, long)) STRICT, WITHOUT ROWID;
CREATE INDEX links_long ON links (long);
` },
  // How to do one kind of work, as a folder with a SKILL.md. What it is called and what it says it is for, tokens and needs are those of the version in
  // use, worked out from its files. `bot`: which one made it. A file is in the versions from `since` on and before `until`, null: also in the newest.
  // A use holds no words. Of a deleted skill only its ID stays. A bot takes along what it made, unless another one has that too.
  { name: "skills", sql: `
CREATE TABLE skills (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, origin TEXT NOT NULL CHECK (origin IN ('written', 'imported', 'bot')),
  bot TEXT REFERENCES bots ON DELETE SET NULL, version INTEGER NOT NULL, created INTEGER NOT NULL, changed INTEGER NOT NULL,
  off INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, needs TEXT NOT NULL, tokens INTEGER NOT NULL
) STRICT;
CREATE TABLE skill_versions (
  skill TEXT NOT NULL REFERENCES skills ON DELETE CASCADE, version INTEGER NOT NULL, at INTEGER NOT NULL,
  by TEXT NOT NULL CHECK (by IN ('person', 'bot')), PRIMARY KEY (skill, version)
) STRICT;
CREATE TABLE skill_files (
  skill TEXT NOT NULL REFERENCES skills ON DELETE CASCADE, path TEXT NOT NULL, since INTEGER NOT NULL, until INTEGER,
  data BLOB NOT NULL, PRIMARY KEY (skill, path, since)
) STRICT;
CREATE TABLE skill_bots (
  skill TEXT NOT NULL REFERENCES skills ON DELETE CASCADE, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, PRIMARY KEY (skill, bot)
) STRICT;
CREATE INDEX skill_bots_bot ON skill_bots (bot);
CREATE TABLE skill_uses (
  nr INTEGER PRIMARY KEY, skill TEXT NOT NULL REFERENCES skills ON DELETE CASCADE, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE,
  at INTEGER NOT NULL, tokens INTEGER NOT NULL, by TEXT NOT NULL CHECK (by IN ('person', 'bot'))
) STRICT;
CREATE INDEX skill_uses_skill ON skill_uses (skill);
CREATE INDEX skill_uses_bot ON skill_uses (bot);
CREATE TABLE gone_skills (skill TEXT PRIMARY KEY) STRICT;
CREATE TRIGGER skills_out AFTER DELETE ON skills BEGIN INSERT INTO gone_skills (skill) VALUES (OLD.id); END;
CREATE TRIGGER bots_skills BEFORE DELETE ON bots BEGIN
  DELETE FROM skills WHERE origin = 'bot' AND bot = OLD.id AND NOT EXISTS (SELECT 1 FROM skill_bots WHERE skill = skills.id AND bot <> OLD.id);
END;
` },
  // What an answer asked of the web, saved before it is asked. `text`: what was sent of a search, null once that was forgotten, or the name of a
  // page. `done`: 1 once there was an answer, 2 if there is none. `long`: that, as long as it is kept.
  { name: "web", sql: `
CREATE TABLE web (
  nr INTEGER PRIMARY KEY, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('search', 'page')),
  text TEXT, address TEXT, long TEXT REFERENCES long ON DELETE SET NULL, done INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL
) STRICT;
CREATE INDEX web_message ON web (message);
CREATE INDEX web_long ON web (long);
` },
  // Whether a bot may search the web and open addresses.
  { name: "web-bots", sql: `ALTER TABLE bots ADD COLUMN web INTEGER NOT NULL DEFAULT 1` },
  // A person's files. The bytes are in the folder `files` beside this database, under `disk`, a name that the server makes. What the person and
  // the app call one is only ever text. `type`: told by its bytes, so null until they are there. `has`: how many arrived, and `last`: when the last
  // did. `small_of`: the picture that this is the model's copy of. `sent`: it was in a message once. `file_bots`: who it was given to.
  // In `message_files`, without `file` it was deleted. `told`: what went to the model of it with the message, which stays the same. `went` and `whole`:
  // how many tokens of how many, if the model couldn't read on by itself.
  { name: "files", sql: `
CREATE TABLE files (
  id TEXT PRIMARY KEY, disk TEXT NOT NULL UNIQUE, name TEXT NOT NULL, type TEXT,
  size INTEGER NOT NULL, has INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL,
  small_of TEXT REFERENCES files ON DELETE CASCADE, sent INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('arriving', 'reading', 'ready', 'failed')), problem TEXT
) STRICT;
CREATE INDEX files_small_of ON files (small_of) WHERE small_of IS NOT NULL;
CREATE INDEX files_created ON files (created);
CREATE TABLE message_files (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL,
  file TEXT REFERENCES files ON DELETE SET NULL, name TEXT NOT NULL, told TEXT, went INTEGER, whole INTEGER,
  PRIMARY KEY (message, nr)
) STRICT;
CREATE INDEX message_files_file ON message_files (file);
CREATE INDEX message_files_untold ON message_files (message) WHERE told IS NULL;
CREATE TABLE file_bots (file TEXT NOT NULL REFERENCES files ON DELETE CASCADE, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, PRIMARY KEY (file, bot)) STRICT;
CREATE INDEX file_bots_bot ON file_bots (bot);
ALTER TABLE long ADD COLUMN file TEXT REFERENCES files ON DELETE CASCADE;
CREATE UNIQUE INDEX long_file ON long (file, bot) WHERE file IS NOT NULL;
` },
  // Tasks: chats that belong to another chat, `parent`, and go with it. A table that others point to can't be made anew without
  // losing what points there, so the two columns whose values are fixed are.
  // `card`: what kind of thing Fenir itself says in a message, as JSON. `wakes`: it is there for the bot, which answers it as it does a person.
  // `tasks`: `asked`: the messages of the person that it came from, as JSON. `why` and `until`: what it waits for. `most`: tokens.
  // `was`: how it had come out before someone wrote to it again, as JSON.
  // `began`: the `created` of the message that it works on since it began, or was taken up again. The goal is the chat's first message.
  // `together`: tasks that a bot started for one thing. `id`: the answer that did. `next`: what the bot does once all of them have ended. `told`: when it was told.
  { name: "tasks", sql: `
DROP INDEX bot_chat;
DROP INDEX chats_active;
ALTER TABLE chats ADD COLUMN sort TEXT NOT NULL DEFAULT 'session' CHECK (sort IN ('bot-chat', 'session', 'task'));
UPDATE chats SET sort = kind;
ALTER TABLE chats DROP COLUMN kind;
ALTER TABLE chats RENAME COLUMN sort TO kind;
ALTER TABLE chats ADD COLUMN parent TEXT REFERENCES chats ON DELETE CASCADE;
CREATE UNIQUE INDEX bot_chat ON chats (bot) WHERE kind = 'bot-chat';
CREATE INDEX chats_active ON chats (active) WHERE kind = 'session';
CREATE INDEX chats_tasks ON chats (active) WHERE kind = 'task';
CREATE INDEX chats_parent ON chats (parent) WHERE parent IS NOT NULL;
ALTER TABLE messages ADD COLUMN by_whom TEXT NOT NULL DEFAULT 'person' CHECK (by_whom IN ('person', 'model', 'fenir'));
UPDATE messages SET by_whom = sender;
ALTER TABLE messages DROP COLUMN sender;
ALTER TABLE messages RENAME COLUMN by_whom TO sender;
ALTER TABLE messages ADD COLUMN card TEXT;
ALTER TABLE messages ADD COLUMN wakes INTEGER NOT NULL DEFAULT 0;
CREATE TABLE together (id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, next TEXT NOT NULL, told INTEGER) STRICT;
CREATE TABLE tasks (
  nr INTEGER PRIMARY KEY, chat TEXT NOT NULL UNIQUE REFERENCES chats ON DELETE CASCADE, asked TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'waiting', 'done', 'partly', 'failed', 'stopped')),
  why TEXT, was TEXT, until INTEGER, most INTEGER NOT NULL, began INTEGER NOT NULL, ended INTEGER, together TEXT REFERENCES together
) STRICT;
CREATE INDEX messages_wakes ON messages (chat) WHERE wakes = 1;
CREATE INDEX tasks_together ON tasks (together) WHERE together IS NOT NULL;
CREATE INDEX tasks_open ON tasks (state) WHERE state IN ('queued', 'running', 'waiting');
` },
  // Reminders. `chat`: where it was asked for, or null for the Bot Chat. `at`: as a clock in `zone` shows it, or in the person's own if that is null.
  // `repeat`, `was`, `wants`: as JSON. `next`: when it comes next, and `again`: when one that was put off does. `last`: the day it came last. `was`: how it
  // was before a bot changed it. `wants`: what a bot would like to do. `outside`: it can hold what strangers wrote. `forget`: what it says was forgotten, so no model gets it.
  // `comings`: each time that it came or was left out, once. `clock`: in one row, the person's time zone, the one they wrote from last, and the one they said theirs isn't.
  // `slot` of a notice: whose it is, if not its chat's. One of a chat takes the place of the one before, and one of a reminder only of the same reminder's.
  { name: "schedules", sql: `
CREATE TABLE schedules (
  id TEXT PRIMARY KEY, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, chat TEXT REFERENCES chats ON DELETE SET NULL,
  words TEXT NOT NULL, at TEXT NOT NULL, zone TEXT, repeat TEXT, missed TEXT NOT NULL CHECK (missed IN ('once', 'skip')),
  state TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, next INTEGER, again INTEGER, last TEXT, was TEXT, wants TEXT,
  outside INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
) STRICT;
CREATE TABLE schedule_forgets (schedule TEXT NOT NULL REFERENCES schedules ON DELETE CASCADE, forget TEXT NOT NULL REFERENCES forgets ON DELETE CASCADE, PRIMARY KEY (schedule, forget)) STRICT;
CREATE INDEX schedule_forgets_forget ON schedule_forgets (forget);
CREATE INDEX schedules_bot ON schedules (bot);
CREATE INDEX schedules_chat ON schedules (chat) WHERE chat IS NOT NULL;
CREATE INDEX schedules_next ON schedules (next) WHERE next IS NOT NULL;
CREATE INDEX schedules_again ON schedules (again) WHERE again IS NOT NULL;
CREATE TABLE comings (
  schedule TEXT NOT NULL REFERENCES schedules ON DELETE CASCADE, due INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('came', 'skipped')),
  more INTEGER NOT NULL, at INTEGER NOT NULL, message TEXT REFERENCES messages ON DELETE SET NULL, done INTEGER,
  PRIMARY KEY (schedule, due)
) STRICT;
CREATE INDEX comings_message ON comings (message) WHERE message IS NOT NULL;
CREATE TABLE clock (own TEXT, here TEXT, not_own TEXT) STRICT;
INSERT INTO clock DEFAULT VALUES;
ALTER TABLE notices ADD COLUMN slot TEXT;
CREATE INDEX notices_slot ON notices (slot) WHERE slot IS NOT NULL;
` },
  // `unseen`: pictures that a forget took from models, until it is taken back. `wide` and `high`: of the copy of a picture that models get, once all of it is there. `seen`: that copy goes along with the message.
  { name: "pictures", sql: `
ALTER TABLE files ADD COLUMN wide INTEGER;
ALTER TABLE files ADD COLUMN high INTEGER;
ALTER TABLE message_files ADD COLUMN seen INTEGER NOT NULL DEFAULT 0;
CREATE TABLE unseen (
  message TEXT NOT NULL, nr INTEGER NOT NULL, forget TEXT NOT NULL REFERENCES forgets ON DELETE CASCADE,
  PRIMARY KEY (message, nr, forget), FOREIGN KEY (message, nr) REFERENCES message_files ON DELETE CASCADE
) STRICT;
CREATE INDEX unseen_forget ON unseen (forget);
` },
  // When a memory matters though a request doesn't mention it: kinds of requests and a few questions. Empty for an ordinary fact, null until
  // that was looked at. `serious`: leaving it out could do harm.
  { name: "matters", sql: `ALTER TABLE memories ADD COLUMN matters TEXT; ALTER TABLE memories ADD COLUMN serious INTEGER NOT NULL DEFAULT 0` },
  // The page or file that a fact is from, if the person asked to remember what that says. Null: from what they said themselves. In `given`: such a one.
  { name: "source", sql: "ALTER TABLE memories ADD COLUMN source TEXT; ALTER TABLE given ADD COLUMN outside INTEGER NOT NULL DEFAULT 0;" },
  // Whether a bot may use a browser, null as long as nobody chose. `browsed`: it has, so it can have a profile with sign-ins.
  { name: "browser-bots", sql: `
ALTER TABLE bots ADD COLUMN browser INTEGER;
ALTER TABLE bots ADD COLUMN browsed INTEGER NOT NULL DEFAULT 0;
` },
  // What a bot asked before it did it, as the person saw it, and what they always allow it, or in one chat. `value`: exactly what it is for.
  { name: "approvals", sql: `
CREATE TABLE approvals (
  id TEXT PRIMARY KEY, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, of TEXT NOT NULL, value TEXT NOT NULL, title TEXT NOT NULL,
  may TEXT NOT NULL, answer TEXT CHECK (answer IN ('once', 'chat', 'always', 'declined', 'withdrawn')), at INTEGER
) STRICT;
CREATE INDEX approvals_message ON approvals (message);
CREATE TABLE allowed (
  bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, chat TEXT REFERENCES chats ON DELETE CASCADE, of TEXT NOT NULL, value TEXT NOT NULL,
  title TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX allowed_once ON allowed (bot, of, value, coalesce(chat, ''));
CREATE INDEX allowed_chat ON allowed (chat);
` },
  // Which chat asked for a command. It goes with that. `forgot`: that of its bot at the time. `whole`: what became of all that it printed, of
  // which `output` has the beginning and the end: 'shown', 'coming', 'saved' or 'lost'. Saved, it is a long text with the command's ID.
  // `gap`: what of a long text isn't there, as JSON. Only for its new kind, `long` is made again, and what hangs on it with it. `web` forgets its long texts when that goes, so they wait in `asked`.
  { name: "outputs", sql: `
ALTER TABLE commands ADD COLUMN chat TEXT REFERENCES chats ON DELETE CASCADE;
ALTER TABLE commands ADD COLUMN forgot INTEGER;
ALTER TABLE commands ADD COLUMN whole TEXT;
CREATE INDEX commands_chat ON commands (chat) WHERE chat IS NOT NULL;
CREATE TABLE long2 (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('page', 'search', 'file', 'output')),
  bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, chat TEXT REFERENCES chats ON DELETE CASCADE,
  name TEXT NOT NULL, address TEXT, tokens INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, whole INTEGER NOT NULL DEFAULT 0,
  file TEXT REFERENCES files ON DELETE CASCADE, gap TEXT,
  CHECK ((chat IS NULL) = (kind = 'file'))
) STRICT;
INSERT INTO long2 (rowid, id, kind, bot, chat, name, address, tokens, created, whole, file) SELECT rowid, id, kind, bot, chat, name, address, tokens, created, whole, file FROM long;
CREATE TABLE pieces2 (
  nr INTEGER PRIMARY KEY, long TEXT NOT NULL REFERENCES long2 ON DELETE CASCADE, at INTEGER NOT NULL,
  heading TEXT, page INTEGER, text TEXT NOT NULL, UNIQUE (long, at)
) STRICT;
INSERT INTO pieces2 SELECT nr, long, at, heading, page, text FROM pieces;
CREATE TABLE links2 (address TEXT NOT NULL, long TEXT NOT NULL REFERENCES long2 ON DELETE CASCADE, PRIMARY KEY (address, long)) STRICT, WITHOUT ROWID;
INSERT INTO links2 SELECT address, long FROM links;
CREATE TABLE asked AS SELECT nr, long FROM web WHERE long IS NOT NULL;
DROP TABLE links;
DROP TABLE pieces;
DROP TABLE long;
ALTER TABLE long2 RENAME TO long;
ALTER TABLE pieces2 RENAME TO pieces;
ALTER TABLE links2 RENAME TO links;
CREATE INDEX long_bot ON long (bot);
CREATE INDEX long_chat ON long (chat);
CREATE UNIQUE INDEX long_file ON long (file, bot) WHERE file IS NOT NULL;
CREATE INDEX links_long ON links (long);
UPDATE web SET long = asked.long FROM asked WHERE asked.nr = web.nr;
DROP TABLE asked;
` },
  // Files that a bot made. `made`: the message that made it, or got it from a page in its browser. That one has none of the rest. `source`: what the bot wrote for it, null for a file that the person added. `first`: of a version, the first one, also of itself. `maker`: the bot that made it, since others can be given it.
  { name: "made-files", sql: `
ALTER TABLE files ADD COLUMN made TEXT REFERENCES messages ON DELETE SET NULL;
ALTER TABLE files ADD COLUMN source TEXT;
ALTER TABLE files ADD COLUMN first TEXT;
ALTER TABLE files ADD COLUMN maker TEXT REFERENCES bots ON DELETE SET NULL;
CREATE INDEX files_made ON files (made) WHERE made IS NOT NULL;
CREATE INDEX files_first ON files (first) WHERE first IS NOT NULL;
` },
  // What a bot may do with commands, null as long as nobody chose: 'off', 'contained', 'ask' or 'trusted'.
  // Where a chat's command came from: `part` is the call in the answer `message`.
  // `later`: what is done after a yes, as JSON, and `part`: the call that asked. A question that has them can still be answered after a restart.
  // `goes`: it has something that was forgotten, and loses its text once it has ended or was answered.
  { name: "runs", sql: `
ALTER TABLE bots ADD COLUMN commands TEXT CHECK (commands IN ('off', 'contained', 'ask', 'trusted'));
ALTER TABLE commands ADD COLUMN message TEXT REFERENCES messages ON DELETE SET NULL;
ALTER TABLE commands ADD COLUMN part INTEGER;
ALTER TABLE commands ADD COLUMN goes INTEGER NOT NULL DEFAULT 0;
CREATE INDEX commands_message ON commands (message) WHERE message IS NOT NULL;
ALTER TABLE approvals RENAME TO approvals_before;
DROP INDEX approvals_message;
CREATE TABLE approvals (
  id TEXT PRIMARY KEY, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, of TEXT NOT NULL, value TEXT NOT NULL, title TEXT NOT NULL,
  may TEXT NOT NULL, answer TEXT CHECK (answer IN ('once', 'chat', 'always', 'happened', 'again', 'declined', 'withdrawn')), at INTEGER, part INTEGER, later TEXT,
  goes INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO approvals SELECT *, NULL, NULL, 0 FROM approvals_before;
DROP TABLE approvals_before;
CREATE INDEX approvals_message ON approvals (message);
` },
  // Deleted chats whose commands left files on a computer that hasn't removed them yet.
  { name: "gone-jobs", sql: `CREATE TABLE gone_jobs (job TEXT NOT NULL, runner TEXT NOT NULL, PRIMARY KEY (job, runner)) STRICT, WITHOUT ROWID;` },
  // How many tasks run at once, one row, if the person said so.
  { name: "tasks-at-once", sql: "CREATE TABLE tasks_at_once (n INTEGER NOT NULL) STRICT;" },
  // Whether its bot stopped because the person has its browser, and goes on once it is given back.
  { name: "browser-back", sql: "ALTER TABLE chats ADD COLUMN waits INTEGER NOT NULL DEFAULT 0" },
  // `waits`: who waits for whom. A row stays when the wait is over. `chat`: the one that waits. `of`: null once that is deleted. `anyway`: it goes on
  // also if the other isn't done. `message`: the question. `came`: how the other had come out then, or "deleted". Null if it stopped waiting.
  // `task_states`: every state a task was in, and whose doing that was. `hurry`: its bot wants to know at once if it fails.
  // `together`: `most`: tokens, of all of them. `asked`: the person was told that they are used up. `repairs`: how often the bot went on without the person. `gone`: tokens of its deleted tasks.
  { name: "together", sql: `
CREATE TABLE waits (
  nr INTEGER PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, of TEXT REFERENCES chats ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('start', 'question', 'helper')), anyway INTEGER NOT NULL DEFAULT 0, message TEXT REFERENCES messages ON DELETE SET NULL,
  since INTEGER NOT NULL, over INTEGER, came TEXT
) STRICT;
CREATE UNIQUE INDEX waits_open ON waits (chat, of, kind) WHERE over IS NULL;
CREATE INDEX waits_chat ON waits (chat);
CREATE INDEX waits_of ON waits (of);
CREATE INDEX waits_message ON waits (message) WHERE message IS NOT NULL;
CREATE TABLE task_states (
  nr INTEGER PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, at INTEGER NOT NULL,
  state TEXT NOT NULL, why TEXT, by TEXT NOT NULL CHECK (by IN ('person', 'bot', 'fenir'))
) STRICT;
CREATE INDEX task_states_chat ON task_states (chat);
ALTER TABLE tasks ADD COLUMN hurry INTEGER NOT NULL DEFAULT 0;
ALTER TABLE together ADD COLUMN most INTEGER NOT NULL DEFAULT 4000000;
ALTER TABLE together ADD COLUMN asked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE together ADD COLUMN repairs INTEGER NOT NULL DEFAULT 0;
ALTER TABLE together ADD COLUMN gone INTEGER NOT NULL DEFAULT 0;
` },
  // What the person wrote to go in once the bot is done, or with `how` steer once its files are there. `text`: null once they took it back. `held`: it goes only when they say so.
  // `written` of `messages`: when, of one that waited. Its `created` is when it went in.
  // `given` of `file_bots`: 0 while a file only waits with a message for that bot, which can't read it yet.
  { name: "waiting", sql: `
CREATE TABLE waiting (
  nr INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE,
  text TEXT, zone TEXT NOT NULL, how TEXT NOT NULL CHECK (how IN ('steer', 'queue')), held INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
) STRICT;
CREATE INDEX waiting_chat ON waiting (chat);
CREATE TABLE waiting_files (
  waiting INTEGER NOT NULL REFERENCES waiting ON DELETE CASCADE, nr INTEGER NOT NULL,
  file TEXT REFERENCES files ON DELETE SET NULL, name TEXT NOT NULL, PRIMARY KEY (waiting, nr)
) STRICT;
CREATE INDEX waiting_files_file ON waiting_files (file);
ALTER TABLE messages ADD COLUMN written INTEGER;
ALTER TABLE file_bots ADD COLUMN given INTEGER NOT NULL DEFAULT 1;
` },
  // Whether a person stopped it, also where that left it as it was before they had it go on.
  { name: "tasks-held", sql: "ALTER TABLE tasks ADD COLUMN held INTEGER NOT NULL DEFAULT 0" },
  // `one`: tokens that a task on its own gets, and `together` those for one thing. 0, here and in every `most`: as many as they need. In a group only the group's count.
  // `own`: the person set `most` for this one, so what they set for all doesn't change it.
  { name: "task-budgets", sql: `
ALTER TABLE tasks_at_once ADD COLUMN one INTEGER NOT NULL DEFAULT 2000000;
ALTER TABLE tasks_at_once ADD COLUMN together INTEGER NOT NULL DEFAULT 4000000;
ALTER TABLE tasks ADD COLUMN own INTEGER NOT NULL DEFAULT 0;
ALTER TABLE together ADD COLUMN own INTEGER NOT NULL DEFAULT 0;
UPDATE tasks SET own = 1 WHERE most <> 2000000;
UPDATE together SET own = 1 WHERE most <> 4000000;
UPDATE tasks SET most = 0 WHERE together IS NOT NULL AND own = 0;
` },
  // Whether what a bot does still brings something new, see loops.ts. `same`: of what it asked for, and `gave`: of what came of it, both only to compare.
  // `came`: 0 something new, 1 nothing new, 2 it didn't run, 3 nobody knows. `tasks.came`: how it had come out when its bot last heard of it.
  // `idle`: how many rounds of a group in a row brought nothing new. `counted`: the last message there was when one was counted, by its row.
  { name: "loops", sql: `
ALTER TABLE step_counts ADD COLUMN same TEXT;
ALTER TABLE step_counts ADD COLUMN gave TEXT;
ALTER TABLE step_counts ADD COLUMN came INTEGER;
ALTER TABLE tasks ADD COLUMN came TEXT;
ALTER TABLE together RENAME COLUMN repairs TO idle;
UPDATE together SET idle = 0;
ALTER TABLE together ADD COLUMN counted INTEGER;
` },
  // What a request was made of, as JSON: our estimate of the tokens of each part (`Part` in the protocol). Null for those from before this.
  // `thought`: how much of the output was thinking, if the provider said so. `task`: it was a task's, which says so also when that is deleted.
  { name: "request-parts", sql: `
ALTER TABLE requests ADD COLUMN parts TEXT;
ALTER TABLE requests ADD COLUMN thought INTEGER;
ALTER TABLE requests ADD COLUMN task INTEGER NOT NULL DEFAULT 0;
UPDATE requests SET task = 1 WHERE chat IN (SELECT chat FROM tasks);
` },
  // What a bot means to come back to. `message`, `start` and `length`: the words that it is about, which stay in their message only. `made`: the answer or the
  // reading that saved it. `earliest`: from when on a look makes sense, `exact` if that was a time and not only a day. `latest`: until when it helps. `next`: when
  // it is looked at. `follow_sources`: messages that its notes came from later. Without one of them, all that came later is gone too, and `began`, as JSON, comes back:
  // what it said before the first of them, and when it is due without them. `told_at`: when the person heard of it.
  // In `bots`: whether it follows up at all, null as long as nobody chose.
  { name: "follows", sql: `
ALTER TABLE bots ADD COLUMN follows INTEGER;
CREATE TABLE follows (
  id TEXT PRIMARY KEY, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE,
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, start INTEGER NOT NULL, length INTEGER NOT NULL, made TEXT NOT NULL, outside INTEGER NOT NULL,
  what TEXT NOT NULL, why TEXT NOT NULL, look TEXT NOT NULL, known TEXT NOT NULL DEFAULT '', told TEXT NOT NULL DEFAULT '',
  earliest INTEGER, exact INTEGER NOT NULL DEFAULT 0, latest INTEGER, next INTEGER, looked INTEGER, looks INTEGER NOT NULL DEFAULT 0, told_at INTEGER, began TEXT,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'told', 'resolved', 'dismissed', 'expired')), version INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, closed INTEGER
) STRICT;
CREATE INDEX follows_bot ON follows (bot, state);
CREATE INDEX follows_message ON follows (message);
CREATE INDEX follows_made ON follows (made);
CREATE INDEX follows_next ON follows (next) WHERE next IS NOT NULL;
CREATE TABLE follow_sources (
  follow TEXT NOT NULL REFERENCES follows ON DELETE CASCADE, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, PRIMARY KEY (follow, message)
) STRICT, WITHOUT ROWID;
CREATE INDEX follow_sources_message ON follow_sources (message);
CREATE TRIGGER follow_sources_out AFTER DELETE ON follow_sources BEGIN
  DELETE FROM follow_sources WHERE follow = OLD.follow;
  UPDATE follows SET look = '', known = '', told = '', what = coalesce(began ->> 'what', what), why = coalesce(began ->> 'why', why),
    earliest = iif(began IS NULL, earliest, began ->> 'earliest'), exact = iif(began IS NULL, exact, began ->> 'exact'), latest = iif(began IS NULL, latest, began ->> 'latest'),
    next = iif(began IS NULL, next, iif(state IN ('resolved', 'expired'), NULL, began ->> 'next')), began = NULL, version = version + 1 WHERE id = OLD.follow;
END;
CREATE TRIGGER follows_made_out AFTER DELETE ON messages BEGIN DELETE FROM follows WHERE made = OLD.id; END;
` },
  // `zone`: where the person was when a message was sent or an answer began, so that its time always reads the same. From here on `written` is also when an answer began, if a clock was set back since what is before it.
  { name: "times", sql: "ALTER TABLE messages ADD COLUMN zone TEXT" },
  // Scheduled tasks. `job`: as JSON, for a schedule that starts a task. A coming with `reaches` is a run: `task` is its chat, `reaches` and `act` are how it was
  // set when it began, `inbox` whether it is there, `delivered` when what came of it went out, and `acted` the message that asked the bot to act on it.
  // `tell`: as it was set when it began. `how`: how it came out. `old`: the schedule was changed meanwhile. `tried`: the person had it done beside its times. `fails`: how many failed in a row.
  { name: "scheduled-runs", sql: `
ALTER TABLE schedules ADD COLUMN job TEXT;
ALTER TABLE schedules ADD COLUMN fails INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comings ADD COLUMN task TEXT REFERENCES chats ON DELETE SET NULL;
ALTER TABLE comings ADD COLUMN reaches TEXT;
ALTER TABLE comings ADD COLUMN act TEXT;
ALTER TABLE comings ADD COLUMN inbox INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comings ADD COLUMN delivered INTEGER;
ALTER TABLE comings ADD COLUMN acted TEXT;
ALTER TABLE comings ADD COLUMN tell TEXT;
ALTER TABLE comings ADD COLUMN how TEXT;
ALTER TABLE comings ADD COLUMN old INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comings ADD COLUMN tried INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX comings_task ON comings (task) WHERE task IS NOT NULL;
CREATE INDEX comings_inbox ON comings (inbox) WHERE inbox = 1;
  ` },
  // The pictures of a page that a chat read, which its bot can show. `bytes`: once someone looked at it, so that it stays when the site is gone.
  { name: "page-pictures", sql: `
CREATE TABLE page_pictures (
  long TEXT NOT NULL REFERENCES long ON DELETE CASCADE, nr INTEGER NOT NULL, address TEXT NOT NULL, words TEXT NOT NULL,
  type TEXT, bytes BLOB, PRIMARY KEY (long, nr)
) STRICT;
` },
  // The model of a bot's tasks and how it is to answer, as JSON. Null: that of the chat each belongs to.
  { name: "task-model", sql: "ALTER TABLE bots ADD COLUMN task_model TEXT" },
  // How an answer came about, for the person to look at. `started`, `ms`: of a call, null for one from before this. `said`: where in the answer's text each
  // thing begins that the model said in it, as JSON, null if it used no tools. `thoughts`: what a model showed of its thinking before what it said and
  // asked for in the part `nr`, or before its last words, which have the next `nr`. No other model and no memory is ever given one, and a forget deletes them with the parts.
  { name: "steps", sql: `
ALTER TABLE parts ADD COLUMN started INTEGER;
ALTER TABLE parts ADD COLUMN ms INTEGER;
ALTER TABLE messages ADD COLUMN said TEXT;
CREATE TABLE thoughts (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL,
  text TEXT NOT NULL, started INTEGER NOT NULL, ms INTEGER NOT NULL, PRIMARY KEY (message, nr)
) STRICT;
` },
  // What stands on a device that can take a notification away again, the last of each chat or reminder. `at`: when its answer was made. `asks`: the question in it.
  // It stays without its chat, or nobody would know that there is something to take away.
  { name: "notices-shown", sql: `
CREATE TABLE notices_shown (device TEXT NOT NULL, place TEXT NOT NULL, notice TEXT NOT NULL, chat TEXT NOT NULL, at INTEGER NOT NULL, asks TEXT, PRIMARY KEY (device, notice)) STRICT;
` },
  // `heard`: for a question, the one that asked has the answer. `gone`: what a task's helpers that were deleted had used. From here on `wakes` can be 2 and 3 too, see `fenirSays` in chats.ts.
  { name: "questions", sql: "ALTER TABLE waits ADD COLUMN heard INTEGER NOT NULL DEFAULT 0; ALTER TABLE tasks ADD COLUMN gone INTEGER NOT NULL DEFAULT 0;" },
  // A bot's own picture, made small by the app: one that stands still, and one that moves if the person gave a GIF or a video. `id`: which one it is. `bot_picture_changes`: every time one was given or taken away, by the ID that the app gave it, so that none is done twice.
  { name: "bot-pictures", sql: `
CREATE TABLE bot_pictures (bot TEXT PRIMARY KEY REFERENCES bots ON DELETE CASCADE, id TEXT NOT NULL, still BLOB NOT NULL, moving BLOB) STRICT;
CREATE TABLE bot_picture_changes (bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, id TEXT NOT NULL, PRIMARY KEY (bot, id)) STRICT, WITHOUT ROWID;
` },
  // From here on the `type` of a file can be of sound or video, which has no text. An older Fenir would look for one.
  { name: "sound-and-video", sql: "" },
  // The drawn faces took the place of the flat shapes. Each brings its own color, so what there was becomes the nearest one without.
  { name: "drawn-faces", sql: `
UPDATE bots SET color = NULL, shape = CASE shape WHEN 'fox' THEN 'cat' WHEN 'owl' THEN 'ghost' WHEN 'bear' THEN 'cabin' WHEN 'hare' THEN 'frog' WHEN 'fish' THEN 'octopus'
  WHEN 'leaf' THEN 'cactus' WHEN 'flame' THEN 'volcano' WHEN 'peak' THEN 'lighthouse' ELSE shape END WHERE shape <> 'letter';
UPDATE bots SET n = (SELECT n FROM counter) + (SELECT count(*) FROM bots b WHERE b.shape <> 'letter' AND b.rowid <= bots.rowid) WHERE shape <> 'letter';
UPDATE counter SET n = n + (SELECT count(*) FROM bots WHERE shape <> 'letter');
` },
  // The strongest color of a bot's own picture. Null: an app that doesn't say gave it.
  { name: "picture-colors", sql: "ALTER TABLE bot_pictures ADD COLUMN color TEXT" },
  // What a bot set while it acted on the result of another one, `parent`. Null once the person changes it, since it is theirs then.
  // `agreed`: what the person had agreed to, as JSON, where a bot changed it since on a result. `ended`: they paused or canceled it, not a result.
  { name: "schedule-parents", sql: `
ALTER TABLE schedules ADD COLUMN parent TEXT REFERENCES schedules ON DELETE SET NULL;
ALTER TABLE schedules ADD COLUMN agreed TEXT;
ALTER TABLE schedules ADD COLUMN ended INTEGER NOT NULL DEFAULT 0;
CREATE INDEX schedules_parent ON schedules (parent) WHERE parent IS NOT NULL;
` },
  // After how many failures in a row the person wants a scheduled task paused. 0: never.
  { name: "schedule-fails", sql: "ALTER TABLE clock ADD COLUMN fails INTEGER NOT NULL DEFAULT 3;" },
  // `heard`: what is said in a recording. 'waits': it is still being written out, `through` of 100. 'done': bots read it like any file's text.
  // 'said': it was the person speaking, and `words` are in their message. 'none': nobody speaks. 'failed': `unheard` says why. Null: nobody listens.
  // While it is heard once more, `was` is what it was before, which holds again if that fails. `wants`: the language that the person said it is in.
  // `words` of a message's file: those that its text has, also once the file is gone. `text` of `waiting` is only what was typed.
  { name: "heard", sql: `
ALTER TABLE files ADD COLUMN voice INTEGER NOT NULL DEFAULT 0;
ALTER TABLE files ADD COLUMN heard TEXT CHECK (heard IN ('waits', 'done', 'said', 'none', 'failed'));
ALTER TABLE files ADD COLUMN through INTEGER;
ALTER TABLE files ADD COLUMN language TEXT;
ALTER TABLE files ADD COLUMN words TEXT;
ALTER TABLE files ADD COLUMN unheard TEXT;
ALTER TABLE files ADD COLUMN was TEXT;
ALTER TABLE files ADD COLUMN wants TEXT;
ALTER TABLE message_files ADD COLUMN words TEXT;
ALTER TABLE waiting_files ADD COLUMN words TEXT;
` },
  // Pictures out of a video, for models. `at`: the moment, in seconds. They stand one after the other in a file beside it, from byte `start` on.
  { name: "stills", sql: `
CREATE TABLE stills (file TEXT NOT NULL REFERENCES files ON DELETE CASCADE, at REAL NOT NULL, wide INTEGER NOT NULL, high INTEGER NOT NULL, start INTEGER NOT NULL, size INTEGER NOT NULL, PRIMARY KEY (file, at)) STRICT;
` },
  // The older steps of an answer in short, see shorter.ts. `request`: the last one before that. It goes when a step is taken out or changed, since it can have what was in that.
  // `began` in `messages`: how often its bot had forgotten something when an answer began, while that waits to ask its model again.
  // `read_before`: under which codes a bot read a file that it was taken back from, or that was heard once more since, so what it read goes when the file is deleted.
  { name: "shorter", sql: `
ALTER TABLE messages ADD COLUMN began INTEGER;
CREATE TABLE shorter (message TEXT PRIMARY KEY REFERENCES messages ON DELETE CASCADE, upto INTEGER NOT NULL, text TEXT NOT NULL, request TEXT) STRICT;
CREATE TRIGGER shorter_gone AFTER DELETE ON parts BEGIN DELETE FROM shorter WHERE message = OLD.message; END;
CREATE TRIGGER shorter_changed AFTER UPDATE OF result ON parts WHEN OLD.result IS NOT NULL BEGIN DELETE FROM shorter WHERE message = OLD.message; END;
CREATE TABLE read_before (id TEXT PRIMARY KEY, file TEXT NOT NULL REFERENCES files ON DELETE CASCADE, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE) STRICT;
CREATE INDEX read_before_file ON read_before (file);
CREATE INDEX read_before_bot ON read_before (bot);
CREATE TRIGGER read_before_kept AFTER DELETE ON long WHEN OLD.file IS NOT NULL AND EXISTS (SELECT 1 FROM files WHERE id = OLD.file) AND EXISTS (SELECT 1 FROM bots WHERE id = OLD.bot)
  BEGIN INSERT OR IGNORE INTO read_before (id, file, bot) VALUES (OLD.id, OLD.file, OLD.bot); END;
` },
  // Repositories, and for each task that works in one its copy. `keeps`: for how many days a copy stays that nobody uses, null for as long as its task.
  // `handing`: what the person allowed for exactly one state of the changes.
  { name: "code", sql: `
CREATE TABLE repositories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT, address TEXT, base TEXT NOT NULL, remote TEXT,
  setup TEXT NOT NULL, sites TEXT NOT NULL, files TEXT NOT NULL, keeps INTEGER, created INTEGER NOT NULL, CHECK ((folder IS NULL) <> (address IS NULL))
) STRICT;
CREATE TABLE copies (
  chat TEXT PRIMARY KEY REFERENCES chats ON DELETE CASCADE, repository TEXT REFERENCES repositories ON DELETE SET NULL, name TEXT NOT NULL, branch TEXT NOT NULL,
  nr INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'there')), saved INTEGER NOT NULL DEFAULT 0,
  setup TEXT, told INTEGER NOT NULL DEFAULT 0, url TEXT, now TEXT, ended TEXT CHECK (ended IN ('brought', 'merged'))
) STRICT;
CREATE INDEX copies_repository ON copies (repository);
CREATE TABLE handing (chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, what TEXT NOT NULL, now TEXT NOT NULL, PRIMARY KEY (chat, what, now)) STRICT, WITHOUT ROWID;
` },
  // `giver`: the bot that a task works for, if that isn't its own. It goes with the chat it belongs to. `exceptions`: what the person let one bot do for
  // another, which may not do that itself, and `back`: when they took that back. `handed`: what a chat may read although it is another bot's, and `handed_files`: the files of it, also those that nobody can read.
  // `giver` in `allowed`: only in what that bot hands over.
  { name: "handing", sql: `
ALTER TABLE tasks ADD COLUMN giver TEXT REFERENCES bots ON DELETE SET NULL;
CREATE TABLE exceptions (
  id TEXT PRIMARY KEY, giver TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, doer TEXT NOT NULL REFERENCES bots ON DELETE CASCADE,
  of TEXT NOT NULL CHECK (of IN ('web', 'browser', 'commands')), at INTEGER NOT NULL, back INTEGER
) STRICT;
CREATE UNIQUE INDEX exceptions_open ON exceptions (giver, doer, of) WHERE back IS NULL;
CREATE TABLE exceptions_used (chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, exception TEXT NOT NULL REFERENCES exceptions ON DELETE CASCADE, PRIMARY KEY (chat, exception)) STRICT;
ALTER TABLE allowed ADD COLUMN giver TEXT REFERENCES bots ON DELETE CASCADE;
DROP INDEX allowed_once;
CREATE UNIQUE INDEX allowed_once ON allowed (bot, of, value, coalesce(chat, ''), coalesce(giver, ''));
CREATE TABLE handed (chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, long TEXT NOT NULL REFERENCES long ON DELETE CASCADE, PRIMARY KEY (chat, long)) STRICT;
CREATE INDEX handed_long ON handed (long);
CREATE TABLE handed_files (chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, file TEXT NOT NULL REFERENCES files ON DELETE CASCADE, PRIMARY KEY (chat, file)) STRICT;
CREATE INDEX handed_files_file ON handed_files (file);
` },
  // From here on a command can have `web`, and then its `hosts` are only what it may reach besides every public site. An older Fenir would show that it reached none.
  { name: "commands-web", sql: "" },
  // Which skills went where in a chat, never their text: that is read when a request is made. `skill` of a part: what a tool gave
  // of them, as JSON. A picked one that isn't available any more is null. `per`: how long its beginning was that the last request had of it, in tokens, or null if that had no room for it. 0: with it the answer couldn't have gone on, so it stays only named. `skill_lists`: those that a chat's requests name since its last
  // summary, as JSON. `chats.skills` goes up whenever one that the chat has read changes. `skill_meanings`: as `meanings`. `waiting.skills`: those that
  // the person picked for it, as JSON.
  { name: "skills-in-chats", sql: `
ALTER TABLE waiting ADD COLUMN skills TEXT;
ALTER TABLE parts ADD COLUMN skill TEXT;
CREATE INDEX parts_skill ON parts (message) WHERE skill IS NOT NULL;
ALTER TABLE chats ADD COLUMN skills INTEGER NOT NULL DEFAULT 0;
CREATE TABLE skill_picks (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL, skill TEXT, per INTEGER, PRIMARY KEY (message, nr)
) STRICT;
CREATE INDEX skill_picks_skill ON skill_picks (skill) WHERE skill IS NOT NULL;
CREATE TABLE skill_hints (
  message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, nr INTEGER NOT NULL, skill TEXT NOT NULL REFERENCES skills ON DELETE CASCADE, PRIMARY KEY (message, nr)
) STRICT;
CREATE INDEX skill_hints_skill ON skill_hints (skill);
CREATE TABLE skill_lists (chat TEXT PRIMARY KEY REFERENCES chats ON DELETE CASCADE, summary TEXT, skills TEXT NOT NULL) STRICT;
CREATE TABLE skill_meanings (
  skill TEXT PRIMARY KEY REFERENCES skills ON DELETE CASCADE, version INTEGER NOT NULL, model TEXT NOT NULL, vector BLOB NOT NULL
) STRICT;
` },
  // What a bot saved in an answer, or wants to and has a card for. `version`: the one it made, null until then. `wanted`: what the
  // card would save, as JSON, which goes once it is answered. A skill that a card is for may not be there yet.
  { name: "skills-saved", sql: `
CREATE TABLE skill_saves (
  id TEXT PRIMARY KEY, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, skill TEXT NOT NULL, made INTEGER NOT NULL, version INTEGER,
  wanted TEXT, answer TEXT CHECK (answer IN ('done', 'declined')), undone INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX skill_saves_skill ON skill_saves (skill);
CREATE INDEX skill_saves_message ON skill_saves (message);
` },
  // In `bots`: whether it may administer Fenir. `admin_changes`: what one changed of Fenir's settings, in which answer. `bot`: whose setting, if it is a bot's. `was` and `became`: as they read.
  { name: "administers", sql: `
ALTER TABLE bots ADD COLUMN administers INTEGER NOT NULL DEFAULT 0;
CREATE TABLE admin_changes (
  id TEXT PRIMARY KEY, message TEXT NOT NULL REFERENCES messages ON DELETE CASCADE, name TEXT NOT NULL, bot TEXT, was TEXT NOT NULL, became TEXT NOT NULL, created INTEGER NOT NULL
) STRICT;
CREATE INDEX admin_changes_message ON admin_changes (message);
` },
  // `at`: the state of its task's copy that a helper's begins with. `begun`: with whose changes a copy began, and whose are left out.
  // `crossings`: what a task hears of another one in its repository, once. `file`: one that both work on, or empty for what came of trying the changes of
  // the two together when one of them ended: the `files` where they don't go together, none if only something is missing, and `now`: the state of the other.
  { name: "beside", sql: `
ALTER TABLE copies ADD COLUMN at TEXT;
ALTER TABLE copies ADD COLUMN begun TEXT;
CREATE TABLE crossings (
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, other TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, file TEXT NOT NULL,
  files TEXT, now TEXT, told INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (chat, other, file)
) STRICT, WITHOUT ROWID;
CREATE INDEX crossings_other ON crossings (other);
` },
  // Nothing new to keep, but from here on a task can wait for its person at the browser (`why` is 'browser'), and a bot whose person never said has a browser (`browser` is null).
  // An older Fenir would leave such a task where it is for good.
  { name: "waits-at-browser", sql: "" },
  // Checks without a model. `yes`: the person said yes to the command as it is, "contained" in a box, "ask" also without one. `checking`: 1: it runs now, or has to be looked for. 2: the person asked that it stops. `began` and `took`: its command. `away`: why nobody can say how it is. `late`: when the person was told that it takes long. `busy`: left out because the one before wasn't over. `found`: only to compare with the next, "" for nothing.
  { name: "schedule-checks", sql: `
ALTER TABLE schedules ADD COLUMN yes TEXT;
ALTER TABLE comings ADD COLUMN checking INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comings ADD COLUMN found TEXT;
ALTER TABLE comings ADD COLUMN began INTEGER;
ALTER TABLE comings ADD COLUMN took INTEGER;
ALTER TABLE comings ADD COLUMN away TEXT;
ALTER TABLE comings ADD COLUMN late INTEGER;
ALTER TABLE comings ADD COLUMN busy INTEGER NOT NULL DEFAULT 0;
CREATE INDEX comings_checking ON comings (schedule) WHERE checking > 0;
` },
  // A bot that begins to follow up on things does so with what is said from then on. If it notices things too, its chats are read up to there already
  { name: "follows from now", sql: `
CREATE TRIGGER bots_follows AFTER UPDATE OF follows ON bots WHEN NEW.follows = 1 AND OLD.follows IS NOT 1 AND NEW.notices = 0 BEGIN
  UPDATE chats SET noticed = coalesce((SELECT max(created) FROM messages WHERE chat = chats.id), 0) WHERE bot = NEW.id;
  UPDATE chats SET unheard = noticed WHERE bot = NEW.id;
END;
` },
  // A bot looks by itself at what is due. Each wake is a task of its Bot Chat, which no list has. `forgot`: how often its bot had forgotten something when it began, and `items`
  // how many things it is about: with another number of either it is dropped, and the bot begins anew. `exact`: one of them had a set time. `heard`: the newest message
  // of the person, by its row, that it knows of. `low`: with less thinking than usual. In `wake_items`: `version`, as the bot knows it, `since`: the messages that went with it, `same`: that look brought nothing new, and `announced`: the next was set sooner than it should have been, for something announced.
  // `helps`: tasks that a bot started by itself in a wake, and for what. That can be gone by now, and then the task ends too. Without a `wake` it is a run of something that the bot set for it.
  // `schedules.follow`: for what a bot set it in a wake, or on the result of one that it set there. Null once the person changes it, since it is theirs then. Without what it
  // is for, or what was noted of that later, it is gone. `wake_set`: what a wake set or changed, as it was `before`, as JSON, null if it is new, and its version since then.
  // In `bots`: `follow_model`, as JSON, if it looks with another one, and whether it may use a plan for that.
  { name: "wakes", sql: `
CREATE TABLE wakes (
  chat TEXT PRIMARY KEY REFERENCES chats ON DELETE CASCADE, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, at INTEGER NOT NULL, forgot INTEGER NOT NULL, items INTEGER NOT NULL,
  exact INTEGER NOT NULL, low INTEGER NOT NULL, heard INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'told', 'quiet', 'failed', 'dropped')), ended INTEGER
) STRICT;
CREATE INDEX wakes_bot ON wakes (bot, at);
CREATE INDEX wakes_open ON wakes (state) WHERE state IN ('open', 'dropped');
CREATE TABLE wake_items (
  wake TEXT NOT NULL REFERENCES wakes ON DELETE CASCADE, follow TEXT NOT NULL REFERENCES follows ON DELETE CASCADE, version INTEGER NOT NULL, since TEXT NOT NULL, same INTEGER NOT NULL DEFAULT 0, announced INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (wake, follow)
) STRICT, WITHOUT ROWID;
CREATE INDEX wake_items_follow ON wake_items (follow);
CREATE TABLE helps (
  task TEXT PRIMARY KEY REFERENCES chats ON DELETE CASCADE, follow TEXT NOT NULL, wake TEXT NOT NULL, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, at INTEGER NOT NULL
) STRICT;
CREATE INDEX helps_follow ON helps (follow);
ALTER TABLE schedules ADD COLUMN follow TEXT;
CREATE INDEX schedules_follow ON schedules (follow) WHERE follow IS NOT NULL;
CREATE TABLE wake_set (
  wake TEXT NOT NULL REFERENCES wakes ON DELETE CASCADE, schedule TEXT NOT NULL REFERENCES schedules ON DELETE CASCADE, before TEXT, version INTEGER NOT NULL, PRIMARY KEY (wake, schedule)
) STRICT, WITHOUT ROWID;
CREATE INDEX wake_set_schedule ON wake_set (schedule);
CREATE TRIGGER follows_out AFTER DELETE ON follows BEGIN DELETE FROM schedules WHERE follow = OLD.id; END;
CREATE TRIGGER follow_sources_set AFTER DELETE ON follow_sources BEGIN DELETE FROM schedules WHERE follow = OLD.follow; END;
ALTER TABLE bots ADD COLUMN follow_model TEXT;
ALTER TABLE bots ADD COLUMN follow_plan INTEGER NOT NULL DEFAULT 0;
` },
]
