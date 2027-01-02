-- How many percent of a limit are left for chats and tasks, scheduled ones too, when Fenir works by itself. 0: none.
ALTER TABLE shares ADD COLUMN kept INTEGER NOT NULL DEFAULT 20;
-- What Fenir's own work needed at once and can never have beside what is kept, until some of it goes again. Null: none.
ALTER TABLE limits ADD COLUMN needs INTEGER;
