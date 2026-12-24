# Getting started (Windows)

## 1. Install the tools

Run these in PowerShell, then close and reopen it.

```powershell
winget install Git.Git
winget install OpenJS.NodeJS.LTS
winget install Docker.DockerDesktop
winget install Google.AndroidStudio
winget install Microsoft.VisualStudioCode
npm install -g pnpm@10.34.9 @nestjs/cli
```

Install the Flutter SDK from https://docs.flutter.dev/get-started/install (or run `flutter upgrade`
if you have it). Start Docker Desktop and leave it running whenever you work on the project.

Node.js must be version 22.12 or newer (the file `.nvmrc` names version 24). On a Mac or Linux
computer, use `cp` instead of `copy`, and `/` instead of `\` in the commands below.

Check each one:

```powershell
git --version
node -v
pnpm -v
nest --version
docker compose version
flutter --version
flutter doctor
```

Building for iPhone needs a Mac with Xcode.

## 2. First-time setup

Get the project (use the address of your Git repository), then go into the folder:

```powershell
git clone <repository-address> dynasty-metro
cd dynasty-metro
pnpm install
copy .env.example .env
copy apps\restaurant_portal\.env.example apps\restaurant_portal\.env.local
copy apps\admin_dashboard\.env.example apps\admin_dashboard\.env.local
pnpm db:setup
```

`pnpm db:setup` starts PostgreSQL and Redis and creates a clean database. **It deletes the local
database if one exists.**

If port 5432 or 6379 is in use, stop the other program, or change the port in `docker-compose.yml`
and `.env`.

Check that the database and Redis work:

```powershell
docker compose exec postgres psql -U dynasty -d dynasty_metro -c "SELECT postgis_version();"
docker compose exec redis redis-cli ping
```

The first prints a PostGIS version and the second prints `PONG`.

## 3. Run (one terminal each)

| What               | Command               | Check                               |
| ------------------ | --------------------- | ----------------------------------- |
| API                | `pnpm dev:api`        | http://localhost:4000/api/v1/health |
| Worker             | `pnpm dev:worker`     | log says "Worker started"           |
| Restaurant website | `pnpm dev:restaurant` | http://localhost:3000               |
| Admin website      | `pnpm dev:admin`      | http://localhost:3001               |

After changing code in `modules/`, `packages/` or `platform/`, restart the API and worker.

Phone apps (start an Android emulator first):

```powershell
cd apps\customer_app
flutter pub get
flutter run --dart-define-from-file=config/development.json
```

The address `10.0.2.2` in `config/development.json` only works inside the Android emulator. On a
real phone, replace it with your computer's address on the same Wi-Fi network (for example
`http://192.168.1.20:4000/api/v1`) in a copy named `config/local.json`, and run with
`--dart-define-from-file=config/local.json`. Do not commit that copy.

Do the same in `apps\provider_app`. Commit the `pubspec.lock` files that Flutter creates.
Replace the placeholder addresses in `config/staging.json` and `config/production.json` when the
servers exist (see [Environments](environments.md)).

## 4. Checks

```powershell
pnpm format:check
pnpm build
pnpm lint
pnpm test
pnpm test:integration
pnpm report:untested
```

`pnpm report:untested` never fails. It lists the parts that have no tests yet (the modules, the
platform, the contracts package and the Flutter integration tests), so an empty check is visible
and not hidden. The same list shows as a notice on each CI run. The two websites print
"NO TESTS YET" in their own test step.

## 5. Block merging when a check fails

1. Push the project to GitHub and wait for the first CI run.
2. Open Settings, Branches, add a branch protection rule for `main`.
3. Turn on "Require a pull request before merging" and "Require status checks to pass".
4. Select **All checks passed**.

Private repositories may need a paid GitHub plan to enforce this rule.

To prove it works: create a branch, change a test so it fails (for example in
`apps/api/src/health.controller.spec.ts`), push it and open a pull request. The CI run turns red,
**All checks passed** fails, and the Merge button stays disabled. Fix the test, push again, and the
button turns on.
