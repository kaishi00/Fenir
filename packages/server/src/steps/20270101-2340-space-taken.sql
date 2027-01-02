-- The person's files that were put into the folder of a chat's commands, and on
-- which computer that is. The folder goes with the chat, also if no command ran
-- in it, and a command there may be able to send all that is in these.
CREATE TABLE taken (chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, file TEXT NOT NULL, runner TEXT NOT NULL, PRIMARY KEY (chat, file, runner)) STRICT, WITHOUT ROWID;
-- `hides`: it came from a page where the person had typed something that bots must not read, and may have it in it.
ALTER TABLE files ADD COLUMN hides INTEGER NOT NULL DEFAULT 0;
