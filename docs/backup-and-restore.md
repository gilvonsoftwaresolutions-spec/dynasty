# Backup and restore (task 327)

## What is backed up

| What                                                         | Backed up | Notes                                      |
| ------------------------------------------------------------ | --------- | ------------------------------------------ |
| PostgreSQL database `dynasty_metro`                          | yes       | `pg_dump`, one consistent moment           |
| Uploaded files, `/var/lib/dynasty/files` (volume `filedata`) | yes       | written by the API (task 219)              |
| Redis (queued jobs, short-lived data)                        | no        | see "After a restore"                      |
| `/opt/dynasty-metro/.env` (passwords)                        | no        | a new server makes new ones; note the rest |
| `MFA_SECRET_KEY` (a line of that `.env`)                     | no        | **keep your own copy**, see below          |
| Certificates                                                 | no        | Caddy gets new ones                        |

Files are stored in that folder. If they ever move to an outside storage service, that service needs
its own backup and this document must change.

**`MFA_SECRET_KEY` is the exception.** The staff two-factor secrets in the database can only be read
with it. Keep a copy in the password manager. When restoring to a new server, put that value into
`.env` in place of the new one before the application starts.

## How it runs

The `dynasty-backup` timer runs every day at 23:00 UTC (02:00 in Kenya). **So up to 24 hours of data
can be lost.** Backups older than `BACKUP_KEEP_DAYS` (14) are deleted after a new one succeeds. Both
numbers are proposals that the owner must approve.

Each backup is one file, `dynasty-<environment>-<UTC time>.tar.gpg`, kept in
`/opt/dynasty-metro/backups` and copied to `BACKUP_REMOTE`. A failure is sent to
`ALERT_WEBHOOK_URL`. A server that is switched off cannot send anything, so check the storage too.

## Setup, once on each server

1. **On a safe computer, not the server**, make a key and save the public half:

   ```bash
   gpg --quick-generate-key "Dynasty Metro backups" rsa3072 encr never
   gpg --armor --export "Dynasty Metro backups" > backup-public-key.asc
   gpg --armor --export-secret-keys "Dynasty Metro backups" > backup-PRIVATE-key.asc
   ```

   Keep the private key and its passphrase in a password manager, with a second copy held by another
   person. **Without it no backup can ever be read.**

2. Run `server-setup.sh` as in [Environments](environments.md). On a server set up before this task,
   run it again with the same values; it keeps the settings and passwords.
3. Copy `backup-public-key.asc` to `/opt/dynasty-metro/` (readable by the `deploy` user).
4. Make storage with another provider or account than the server. As the `deploy` user, run
   `rclone config`, then set `BACKUP_REMOTE=name:folder` in `.env`. Turn on the storage's versioning
   or object lock, so that someone who breaks into the server cannot erase the copies.
5. Deploy a release (this installs the scripts), then run the first backup and look at it:

   ```bash
   sudo systemctl start dynasty-backup && sudo journalctl -u dynasty-backup -n 30
   cat /opt/dynasty-metro/backups/last-success
   systemctl list-timers dynasty-backup.timer
   ```

On production a backup without `BACKUP_REMOTE` counts as failed.

## Restore

A restore **replaces** the data of the server. Everything saved after the backup is gone.

1. If the server is lost: set up a new one ([Environments](environments.md)), steps above included,
   point the domains at it and deploy the tag that was running (`tag=` in the backup).
2. Download the newest good backup to the computer that has the private key and decrypt it:

   ```bash
   gpg --output backup.tar --decrypt dynasty-production-<time>.tar.gpg
   scp backup.tar deploy@SERVER:/opt/dynasty-metro/
   ```

3. On the server, as the `deploy` user. The last word must name this server's environment:

   ```bash
   bash /opt/dynasty-metro/bin/restore.sh /opt/dynasty-metro/backup.tar --replace-data production
   ```

4. Delete `backup.tar` (it is not encrypted).

The script checks the file, loads the database beside the current one, and swaps only if that fully
worked. Then it stops the application, restores the files, empties Redis, applies newer migrations
and starts the services that were running. If it stops half way, correct the cause, run it again,
then deploy the current tag to start the application.

A production backup holds real customer data. Restore it to another server only if that server is
protected like production, and delete the data afterwards.

### After a restore

1. Check `https://api.YOUR-DOMAIN/api/v1/health` and the worker's log, then try the main journeys.
2. Events handed to the queue just before the backup, but not yet handled, went with Redis. To send
   the last hour's again (handled ones are ignored), use the backup's `taken_at`:

   ```sql
   UPDATE outbox_events SET published_at = NULL
   WHERE published_at > timestamptz '<taken_at>' - interval '1 hour';
   ```

3. **Money:** compare the M-Pesa statement with the records from `taken_at` onwards. Payments made
   in that time happened even though the database no longer shows them.
4. Deletions made after the backup (for example account deletion requests) must be done again.
5. When sure, remove what the script says it kept: the database `dynasty_before_restore_<time>`
   and `backups/before-restore-files-<time>.tar`.

## Rehearsal

`bash deploy/rehearse-restore.sh` (Docker, gpg, rclone, openssl) creates test data and files, backs
them up encrypted, **destroys the environment**, restores into a new empty one with new passwords,
and compares every row, a PostGIS result, and every file and its owner. It uses its own Docker
project and cannot touch staging or production. CI runs it on every pull request.

It does not prove the server's timer, the real off-site storage or your private key. Do one restore
on staging for that, and write it down here.

| Date | Where | Backup used | Time to restore | Result | Done by |
| ---- | ----- | ----------- | --------------- | ------ | ------- |
|      |       |             |                 |        |         |
