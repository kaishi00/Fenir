-- `newer`: only what is newer counts for a wait, by the time of whoever is asked. `till` and `told`: what its chat was told by then, all that was made until `till`, and these of what is newer.
-- `same`: which one it is at the source, and `made`: when it was made there.
ALTER TABLE event_waits ADD COLUMN newer INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_waits ADD COLUMN till INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_waits ADD COLUMN told TEXT NOT NULL DEFAULT '[]';
ALTER TABLE events ADD COLUMN same TEXT;
ALTER TABLE events ADD COLUMN made INTEGER;
UPDATE event_waits SET newer = since;
