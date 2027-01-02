-- Checks without a model.
-- `yes`: the person said yes to the command as it is, "contained" in a box, "ask" also without one.
-- `checking`: 1: it runs now, or has to be looked for. 2: the person asked that it stops.
-- `began` and `took`: its command.
-- `away`: why nobody can say how it is.
-- `late`: when the person was told that it takes long.
-- `busy`: 1: left out because the one before wasn't over. 2: so far, and it begins once that one is.
-- `found`: only to compare with the next, "" for nothing.
ALTER TABLE schedules ADD COLUMN yes TEXT;
ALTER TABLE comings ADD COLUMN checking INTEGER NOT NULL DEFAULT 0;
ALTER TABLE comings ADD COLUMN found TEXT;
ALTER TABLE comings ADD COLUMN began INTEGER;
ALTER TABLE comings ADD COLUMN took INTEGER;
ALTER TABLE comings ADD COLUMN away TEXT;
ALTER TABLE comings ADD COLUMN late INTEGER;
ALTER TABLE comings ADD COLUMN busy INTEGER NOT NULL DEFAULT 0;
CREATE INDEX comings_checking ON comings (schedule) WHERE checking > 0;
CREATE INDEX comings_waiting ON comings (schedule) WHERE busy = 2;
