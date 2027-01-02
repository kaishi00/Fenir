-- `next` has all that a bot ever wanted to do once the tasks of this group have ended. `wants` has what it wasn't asked to do yet,
-- so that something that it did doesn't come back when the group goes on.
ALTER TABLE together ADD COLUMN wants TEXT NOT NULL DEFAULT '';
UPDATE together SET wants = next WHERE told IS NULL;
-- The answer in which its bot last read what came of a task, and the state (`nr` in `task_states`) that it had then. So an older result never counts for a newer one.
ALTER TABLE tasks ADD COLUMN seen TEXT;
