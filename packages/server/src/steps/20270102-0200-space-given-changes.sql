-- Whose changes a task that works in a repository begins with because its bot named them when it started it, in the order of `nr`. It doesn't
-- wait for those. `of`: null once that one is deleted. `now`: the commit that it had then, null if it had nothing of its own.
CREATE TABLE given_changes (
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, nr INTEGER NOT NULL, of TEXT REFERENCES chats ON DELETE SET NULL, now TEXT,
  PRIMARY KEY (chat, nr)
) STRICT, WITHOUT ROWID;
CREATE INDEX given_changes_of ON given_changes (of);
-- What had all of another task's changes when it ended, as Git says and not the task. `now`: the commit of the other, and `at` its own. It goes
-- once one of the two has something else, so what is here is true of both as they are.
CREATE TABLE taken_changes (
  chat TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, other TEXT NOT NULL REFERENCES chats ON DELETE CASCADE, now TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (chat, other)
) STRICT, WITHOUT ROWID;
CREATE INDEX taken_changes_other ON taken_changes (other);
