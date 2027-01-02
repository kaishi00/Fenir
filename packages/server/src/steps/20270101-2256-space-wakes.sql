-- A bot looks by itself at what is due. Each wake is a task of its Bot Chat, which no list has.
-- In `wakes`:
-- `forgot`: how often its bot had forgotten something when it began, and `items`: how many things it is about. With another number of either it is dropped, and the bot begins anew.
-- `exact`: one of them had a set time.
-- `heard`: the newest message of the person, by its row, that it knows of.
-- `low`: with less thinking than usual.
-- In `wake_items`:
-- `version`: as the bot knows it.
-- `since`: the messages that went with it.
-- `same`: that look brought nothing new.
-- `announced`: the next was set sooner than it should have been, for something announced.
-- `helps`: tasks that a bot started by itself in a wake, and for what. That can be gone by now, and then the task ends too. Without a `wake` it is a run of something that the bot set for it.
-- `schedules.follow`: for what a bot set it in a wake, or on the result of one that it set there. Null once the person changes it, since it is theirs then. Without what it is for, or what was noted of that later, it is gone.
-- `wake_set`: what a wake set or changed, as it was `before`, as JSON, null if it is new, and its version since then.
-- In `bots`: `follow_model`, as JSON, if it looks with another one, and `follow_plan`: whether it may use a plan for that.
CREATE TABLE wakes (
  chat TEXT PRIMARY KEY REFERENCES chats ON DELETE CASCADE, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, at INTEGER NOT NULL, forgot INTEGER NOT NULL, items INTEGER NOT NULL,
  exact INTEGER NOT NULL, low INTEGER NOT NULL, heard INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'told', 'quiet', 'failed', 'dropped')), ended INTEGER
) STRICT;
CREATE INDEX wakes_bot ON wakes (bot, at);
CREATE INDEX wakes_open ON wakes (state) WHERE state IN ('open', 'dropped');
CREATE TABLE wake_items (
  wake TEXT NOT NULL REFERENCES wakes ON DELETE CASCADE, follow TEXT NOT NULL REFERENCES follows ON DELETE CASCADE, version INTEGER NOT NULL, since TEXT NOT NULL, same INTEGER NOT NULL DEFAULT 0, announced INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (wake, follow)
) STRICT, WITHOUT ROWID;
CREATE INDEX wake_items_follow ON wake_items (follow);
CREATE TABLE helps (
  task TEXT PRIMARY KEY REFERENCES chats ON DELETE CASCADE, follow TEXT NOT NULL, wake TEXT NOT NULL, bot TEXT NOT NULL REFERENCES bots ON DELETE CASCADE, at INTEGER NOT NULL
) STRICT;
CREATE INDEX helps_follow ON helps (follow);
ALTER TABLE schedules ADD COLUMN follow TEXT;
CREATE INDEX schedules_follow ON schedules (follow) WHERE follow IS NOT NULL;
CREATE TABLE wake_set (
  wake TEXT NOT NULL REFERENCES wakes ON DELETE CASCADE, schedule TEXT NOT NULL REFERENCES schedules ON DELETE CASCADE, before TEXT, version INTEGER NOT NULL, PRIMARY KEY (wake, schedule)
) STRICT, WITHOUT ROWID;
CREATE INDEX wake_set_schedule ON wake_set (schedule);
CREATE TRIGGER follows_out AFTER DELETE ON follows BEGIN DELETE FROM schedules WHERE follow = OLD.id; END;
CREATE TRIGGER follow_sources_set AFTER DELETE ON follow_sources BEGIN DELETE FROM schedules WHERE follow = OLD.follow; END;
ALTER TABLE bots ADD COLUMN follow_model TEXT;
ALTER TABLE bots ADD COLUMN follow_plan INTEGER NOT NULL DEFAULT 0;
