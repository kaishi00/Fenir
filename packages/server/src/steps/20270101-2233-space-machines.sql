-- Other machines, only the owner's.
-- `key`: what each has to show.
-- `away`: why nothing is heard of a command there for now, see `Away` in the protocol.
CREATE TABLE machines (
  id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, host TEXT NOT NULL, user TEXT, port INTEGER, key TEXT NOT NULL,
  plain INTEGER NOT NULL CHECK (plain IN (0, 1)), here INTEGER NOT NULL DEFAULT 0 CHECK (here IN (0, 1)), system TEXT, created INTEGER NOT NULL
) STRICT;
ALTER TABLE commands ADD COLUMN away TEXT CHECK (away IN ('before', 'during', 'left'));
