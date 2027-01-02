-- `asks`: 1 if Fenir asks there itself while something waits, for when nothing from outside gets here. `sent`: 1 once something was sent from there.
ALTER TABLE event_sources ADD COLUMN asks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_sources ADD COLUMN sent INTEGER NOT NULL DEFAULT 0;
