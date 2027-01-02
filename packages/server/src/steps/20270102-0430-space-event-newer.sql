-- `newer`: only what is newer counts for a wait, by the time of whoever is asked. Once it is over, the newest that it told of.
ALTER TABLE event_waits ADD COLUMN newer INTEGER NOT NULL DEFAULT 0;
