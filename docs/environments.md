# Environments and deployment (task 321)

| Environment | Where it runs               | Settings file                  | How it is updated                 |
| ----------- | --------------------------- | ------------------------------ | --------------------------------- |
| development | your computer               | `.env` (see getting started)   | you run it                        |
| test        | GitHub Actions              | written in `ci.yml`            | every pull request and tag        |
| staging     | its own Ubuntu 24.04 server | `/opt/dynasty-metro/.env`      | pushing a tag such as `v0.1.0`    |
| production  | a second, separate server   | `/opt/dynasty-metro/.env`      | a person runs "Deploy to production" |

Each server runs PostgreSQL with PostGIS, Redis, the API, the worker, both websites and Caddy
(HTTPS certificates) with `deploy/compose.yml`. Only ports 80 and 443 are published.

**Do not put real customer data on production until backups work: finish the setup and one restore
on the server, as in [Backup and restore](backup-and-restore.md).** The data lives in
Docker volumes on that one server. Never run `docker compose down --volumes` there.

## One-time setup

Do this for staging, and later again for production with its own server, domains and key.

1. Get an Ubuntu 24.04 server with a public address. Allow incoming ports 22, 80 and 443.
2. Point three domain names (API, restaurant website, admin website) at it.
3. On your computer, make a key only for deployment (no passphrase, because CI uses it):
   `ssh-keygen -t ed25519 -f dm-staging-key`
4. Copy `deploy/server-setup.sh`, `deploy/lib.sh` and `dm-staging-key.pub` to the server, then run:

   ```bash
   sudo bash server-setup.sh staging api.YOUR-DOMAIN restaurant.YOUR-DOMAIN admin.YOUR-DOMAIN dm-staging-key.pub
   ```

5. Read the server's identity: `ssh-keyscan YOUR-SERVER-ADDRESS`. Compare its fingerprint with the
   one shown on the server (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) before trusting it.
6. In GitHub, open Settings, Environments, create `staging`, and add:

   | Kind     | Name                 | Value                                          |
   | -------- | -------------------- | ---------------------------------------------- |
   | Variable | `DEPLOY_HOST`        | the same server address you used in step 5     |
   | Variable | `API_DOMAIN`         | `api.YOUR-DOMAIN`                              |
   | Secret   | `DEPLOY_SSH_KEY`     | the whole private key file `dm-staging-key`    |
   | Secret   | `DEPLOY_KNOWN_HOSTS` | the lines printed by `ssh-keyscan` in step 5   |

   Then delete the private key file from your computer, or keep it in a password manager.

7. For `production`, also turn on "Required reviewers" for that environment (this may need a paid
   GitHub plan), and protect tags that start with `v` (Settings, Rules) so they cannot be moved.

Alerts: add the webhook address to `ALERT_WEBHOOK_URL` in the server's `.env`, then deploy again.

## Release to staging

```bash
git tag v0.1.0
git push origin v0.1.0
```

"Release to staging" runs all checks, builds the images, stores them in GitHub's container registry
and deploys. The job is green only if the API also answers on its public address. Use a new tag for
every release; never move one.

## Release to production

Actions, "Deploy to production", Run workflow, type the tag. It is refused unless that exact code
deployed to staging successfully. The backend image is the one tested on staging; the two websites
are built again from the same code with the production API address.

## What a deployment does

1. Downloads the images and makes sure PostgreSQL and Redis are up.
2. Applies new database migrations. If this fails, the running version is not replaced.
3. Starts the new version and checks that every service stays up. If not, it starts the previous
   version again and the job fails.

Database changes are **not** undone when going back. Each migration must therefore still work with
the version before it. `pnpm db:rollback` is refused on servers (see [Database changes](database.md)). Expect a short interruption while containers are replaced.

## Going back, and looking around

To go back, run the deployment of an older tag again (staging: re-run that tag's workflow run;
production: "Deploy to production" with that tag). On the server, as the `deploy` user:

```bash
cat /opt/dynasty-metro/current    # the running tag
cat /opt/dynasty-metro/history    # every successful deployment
docker ps
docker logs dynasty-metro-staging-api-1
```

Old images stay on the server. Remove unused ones now and then with `docker image prune -a`.

## Without GitHub Actions

On a Linux or macOS computer with Docker, from a checkout of the tag, signed in to your registry:

```bash
export IMAGE_PREFIX=ghcr.io/OWNER/REPOSITORY API_DOMAIN=api.YOUR-DOMAIN DEPLOY_HOST=SERVER
PUSH=1 bash deploy/build.sh staging v0.1.0
bash deploy/deploy.sh staging v0.1.0
```

## Phone apps

`config/staging.json` and `config/production.json` in each app hold the API address. They still
contain placeholders: put the real addresses in when the domains exist. Publishing the apps to the
stores is not part of this task.
