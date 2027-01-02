-- A bot that begins to follow up on things does so with what is said from then on.
-- If it notices things too, its chats are read up to there already.
CREATE TRIGGER bots_follows AFTER UPDATE OF follows ON bots WHEN NEW.follows = 1 AND OLD.follows IS NOT 1 AND NEW.notices = 0 BEGIN
  UPDATE chats SET noticed = coalesce((SELECT max(created) FROM messages WHERE chat = chats.id), 0) WHERE bot = NEW.id;
  UPDATE chats SET unheard = noticed WHERE bot = NEW.id;
END;
