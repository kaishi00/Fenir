-- A restart of Fenir ends a bot's wait for its command, and not the command.
-- `cut`: 1 for a call that was waiting for a command, which was there, when the server stopped. What the call gave says nothing of the command then.
ALTER TABLE parts ADD COLUMN cut INTEGER NOT NULL DEFAULT 0;
-- Until now, one that waited with a command's code was told that it had started nothing and had failed, though the command went on.
UPDATE parts SET cut = 1, failed = 0, result = 'Fenir was restarted. That ended only this wait, and not the command. Don''t run it again. To see how it is, call this with the same code.'
  WHERE name = 'run' AND failed = 1 AND result LIKE 'Fenir was restarted, and this call started nothing.%' AND EXISTS (
    SELECT 1 FROM commands c JOIN messages m ON m.chat = c.chat WHERE m.id = parts.message AND trim(trim(input ->> 'code', char(9, 10, 13, 32)), '[]') LIKE 'f-________' AND substr(c.id, 1, 8) = substr(trim(trim(input ->> 'code', char(9, 10, 13, 32)), '[]'), 3));
UPDATE parts SET cut = 1 WHERE name = 'run' AND failed = 0 AND result LIKE 'Fenir was restarted. The command goes on by itself.%';
-- Such a wait never led nowhere. Left without what came of them, a few of them keep the bot from waiting on. 4: what it watches hasn't changed (`came` in loops.ts).
UPDATE step_counts SET came = 4, failed = 0 WHERE came IS NULL AND tool = 'run' AND message IN (SELECT message FROM parts WHERE cut = 1);
