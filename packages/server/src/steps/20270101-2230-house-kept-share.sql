-- How many percent of a limit are left for chats and tasks, scheduled ones too, when Fenir works by itself. 0: none.
ALTER TABLE shares ADD COLUMN kept INTEGER NOT NULL DEFAULT 20;
