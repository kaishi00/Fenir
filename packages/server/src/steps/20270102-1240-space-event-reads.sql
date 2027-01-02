-- `reads`: 1 if the answer that began this wait goes on first, since its bot has to read that Fenir can't see what it waits for. `message` stays, as it says for whom the bot works.
ALTER TABLE event_waits ADD COLUMN reads INTEGER NOT NULL DEFAULT 0;
