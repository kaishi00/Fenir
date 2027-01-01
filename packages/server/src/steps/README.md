# New steps of the databases

Each step is a file of its own here, so that two changes that both need one don't meet in the same lines.

    20270101-2130-space-plants.sql

That is the day and time it was written (UTC), which database it is for, and its name: `house` for server.db, `space` for each space.db.
The steps run in this order, after those in `../tables.ts`, each once per database and inside a transaction. A database keeps only the
name after `house-` or `space-`, so no other step of the same database may have it, also none in `../tables.ts`.

- **A step that was merged never changes,** neither its text nor its name. What has to be different comes as a new one.
- **Say in a comment (`--`) what the tables and columns are for.**
- **A step may build only on those before it.** A change that was begun earlier can be merged later, and then databases that are in use run
  its step last. `test/storage.test.ts` tries that with every step. If it fails for yours, give the file a new time.
  It compares tables and not what is in them, so a step that changes saved data has to come out the same in either order by itself.
- **Saved data that gets another meaning needs a step too,** if need be with only a comment in it, when an older Fenir would read it wrongly.
  Otherwise going back to that Fenir would keep the data.
