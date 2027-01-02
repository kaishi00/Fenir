-- How many percent of a limit are left for chats and tasks, scheduled ones too, when Fenir works by itself. 0: none.
ALTER TABLE shares ADD COLUMN kept INTEGER NOT NULL DEFAULT 20;
-- Work of Fenir's own that was refused because it needs more at once than it can ever have beside what is kept. `work`: which, such as
-- the summary of one chat. `at`: when it was refused last. Each is tried again at least once a day, so an older one is no longer to be done.
CREATE TABLE stuck (
  space TEXT NOT NULL, account TEXT NOT NULL, person TEXT NOT NULL REFERENCES people, work TEXT NOT NULL, needs INTEGER NOT NULL, at INTEGER NOT NULL,
  UNIQUE (space, account, person, work)
) STRICT;
