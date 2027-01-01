-- `phone`: the key of the phone that a session is tied to, once it came in by it. `told`: the relay that its app was last told of.
ALTER TABLE sessions ADD COLUMN phone TEXT;
ALTER TABLE sessions ADD COLUMN told TEXT;
CREATE INDEX sessions_phone ON sessions (phone) WHERE phone IS NOT NULL;
