-- `asks`: 1 if Fenir asks there itself while something waits, for when nothing from outside gets here.
ALTER TABLE event_sources ADD COLUMN asks INTEGER NOT NULL DEFAULT 0;
