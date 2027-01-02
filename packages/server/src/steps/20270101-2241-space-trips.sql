-- The files of a task that go to another computer for a command, and come back.
-- `held`: the command waits for them. `stop`: nobody waits for what comes back any more. `behind`: it is over, and something of it can still be only there.
-- `taking`: files are being put in place, and nobody said yet which.
CREATE TABLE trips (
  command TEXT PRIMARY KEY REFERENCES commands ON DELETE CASCADE, chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, runner TEXT NOT NULL, start TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'going' CHECK (state IN ('going', 'there', 'back', 'done')), note TEXT NOT NULL DEFAULT '',
  stop INTEGER NOT NULL DEFAULT 0 CHECK (stop IN (0, 1)), behind INTEGER NOT NULL DEFAULT 0 CHECK (behind IN (0, 1)),
  taking INTEGER NOT NULL DEFAULT 0 CHECK (taking IN (0, 1))
) STRICT;
CREATE INDEX trips_chat ON trips (chat);
ALTER TABLE commands ADD COLUMN held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1));
