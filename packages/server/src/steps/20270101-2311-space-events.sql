-- `events`: what came, once each. `event`: its ID. `woke`: how many waits it ended. `text`: what was in it, only while something is at work that began before it came and can still begin to wait for it. `event_waits`: who waits for what, see events/waits.ts.
-- `message`: the answer that waits with it. `over` and `how`: when and how that ended. `heard`: 0 while a task that sleeps still has to be woken for it. `seen`: the last event that the chat had heard of by then.
-- `event`, of a long text of kind output: no command printed it, it came with an event.
CREATE TABLE events (nr INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, event TEXT NOT NULL, kind TEXT, about TEXT, at INTEGER NOT NULL, woke INTEGER NOT NULL DEFAULT 0, text TEXT, UNIQUE (source, event)) STRICT;
CREATE INDEX events_at ON events (at);
CREATE TABLE event_waits (
  nr INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, message TEXT,
  source TEXT NOT NULL, kind TEXT NOT NULL, about TEXT, words TEXT NOT NULL, what TEXT NOT NULL, since INTEGER NOT NULL, until INTEGER NOT NULL,
  looks INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, again INTEGER, over INTEGER, how TEXT, heard INTEGER NOT NULL DEFAULT 1, seen INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX event_waits_open ON event_waits (chat) WHERE over IS NULL;
CREATE INDEX event_waits_chat ON event_waits (chat);
ALTER TABLE long ADD COLUMN event INTEGER NOT NULL DEFAULT 0;
