-- The person's files that were put into the folder of a chat's commands, and on
-- which computer that is. The folder goes with the chat, also if no command ran
-- in it, and a command there may be able to send all that is in these.
CREATE TABLE taken (chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, file TEXT NOT NULL, runner TEXT NOT NULL, PRIMARY KEY (chat, file, runner)) STRICT, WITHOUT ROWID;
