-- Bots follow up by themselves from the start. One that was turned off stays so, and one whose person doesn't want it to notice things waits for its switch.
UPDATE bots SET follows = notices WHERE follows IS NULL;
