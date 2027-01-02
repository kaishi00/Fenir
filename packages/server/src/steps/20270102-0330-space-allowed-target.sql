-- Where a command that is asked about runs and what it reaches there, as JSON, beside its exact text in `value`. Nothing: Fenir's own computer, and no sites.
-- What was allowed for good before with sites is asked about once more, since it says them only in words.
ALTER TABLE approvals ADD COLUMN target TEXT;
ALTER TABLE allowed ADD COLUMN target TEXT;
DROP INDEX allowed_once;
CREATE UNIQUE INDEX allowed_once ON allowed (bot, of, value, coalesce(chat, ''), coalesce(giver, ''), coalesce(target, ''));
