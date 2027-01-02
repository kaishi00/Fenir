-- Whose work something is, beside that of the bot whose chat it is in, when a bot acts on what came of another one's scheduled task.
-- `message`: one answer, and what Fenir told the bot for it. `chat`: a whole task that began there, or a run that such an answer set up.
-- Both bots' rights count there. `giver` names no table: once that bot is gone, nothing of it may do more than before.
CREATE TABLE works_for (
  giver TEXT NOT NULL, message TEXT REFERENCES messages ON DELETE CASCADE, chat TEXT REFERENCES chats ON DELETE CASCADE, CHECK ((message IS NULL) <> (chat IS NULL))
) STRICT;
CREATE UNIQUE INDEX works_for_message ON works_for (message, giver) WHERE message IS NOT NULL;
CREATE UNIQUE INDEX works_for_chat ON works_for (chat, giver) WHERE chat IS NOT NULL;
-- `by`: which bot acts on the result, if not the one whose run it is.
ALTER TABLE comings ADD COLUMN by TEXT;
-- `card`: what told its bot that this is over, so that the answer which that wakes goes on with what the one before was at.
ALTER TABLE event_waits ADD COLUMN card TEXT;
