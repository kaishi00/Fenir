-- Where a bot stands among the person's own, from 0. Null: nobody has moved any since it was made, so it comes after those that have one, the oldest first.
ALTER TABLE bots ADD COLUMN place INTEGER;
