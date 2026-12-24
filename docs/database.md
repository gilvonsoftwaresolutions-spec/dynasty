# Database changes (task 218)

Every change to the database is a numbered SQL file in `db/migrations`. Nobody changes a database by
hand.

## Commands

| Command                 | What it does                                               | Where             |
| ----------------------- | ---------------------------------------------------------- | ----------------- |
| `pnpm db:migrate`       | Applies the pending migrations. Running it again is safe   | everywhere        |
| `pnpm db:status`        | Shows each migration as applied or pending                 | everywhere        |
| `pnpm db:rollback 0002` | Undoes every migration after 0002 (`0000` undoes all)      | local and CI only |
| `pnpm db:check`         | Runs every migration up and down on a new, empty database  | local and CI only |
| `pnpm db:manifest`      | Rewrites `db/schema-manifest.txt` from the migrations      | local and CI only |
| `pnpm db:reset`         | Deletes the database, then creates, migrates and seeds it  | local and CI only |

"Local and CI only" means `APP_ENV` is `development` or `test` and the database is on this computer.
Run `pnpm db:check` before opening a pull request that adds a migration; CI runs it too.

## Adding a change

1. Add `NNNN_short_name.sql` with the next free number, in lower case.
2. Add `NNNN_short_name.down.sql`, which undoes exactly that change.
3. Run `pnpm db:manifest`, and commit the updated `db/schema-manifest.txt`.
4. Run `pnpm db:check`. It fails if the manifest does not match the migrations.

Rules the tool enforces:

- Never edit, rename or delete a migration that has been applied. Add a new one.
- A new migration has a higher number than every applied one. After a merge, renumber yours.
- No `BEGIN`, `COMMIT`, `ROLLBACK` or `CONCURRENTLY`: each file runs in one transaction.
- A change waits at most 10 seconds for a table lock, then fails and changes nothing.

## Constraints and indexes

`pnpm db:check` fails if one of these is broken:

- Every table has a primary key.
- Every foreign key has a full (not partial) index that starts with its columns.
- Constraint and index names start with the table name, for example `orders_customer_id` or
  `orders_amount_positive`. PostgreSQL's own names (`_pkey`, `_fkey`, `_key`, `_check`) already do.
- No two indexes on the same thing.
- No constraint left `NOT VALID` and no invalid index.

For people reviewing a change:

- Put rules that must always be true into the database (`NOT NULL`, `UNIQUE`, `CHECK`, foreign keys),
  not only into the code.
- Only the module that owns a table changes it.

## On staging and production

Deployments only migrate forward. Going back to an older release does not undo database changes, so
each migration must still work with the version before it: add first, and remove only in a later
release. To correct a bad change, add a new migration. Back up before a change that removes data.

A down file is for development. It can delete data.

The PostGIS Docker image adds other extensions to its first database, so undoing `0001` there fails
and changes nothing for that step. Run `pnpm db:reset` once to get a plain database.
