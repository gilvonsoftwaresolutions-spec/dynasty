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
if you have it). Start Docker Desktop once.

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

In the project folder:

```powershell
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

## 3. Run (one terminal each)

| What | Command | Check |
| --- | --- | --- |
| API | `pnpm dev:api` | http://localhost:4000/api/v1/health |
| Worker | `pnpm dev:worker` | log says "Worker started" |
| Restaurant website | `pnpm dev:restaurant` | http://localhost:3000 |
| Admin website | `pnpm dev:admin` | http://localhost:3001 |

After changing code in `modules/`, `packages/` or `platform/`, restart the API and worker.

Phone apps (start an Android emulator first):

```powershell
cd apps\customer_app
flutter pub get
flutter run --dart-define-from-file=config/development.json
```

Do the same in `apps\provider_app`. Commit the `pubspec.lock` files that Flutter creates.
Replace the placeholder address in `config/staging.json` when a staging server exists.

## 4. Checks

```powershell
pnpm format:check
pnpm build
pnpm lint
pnpm test
pnpm test:integration
```

## 5. Block merging when a check fails

1. Push the project to GitHub and wait for the first CI run.
2. Open Settings, Branches, add a branch protection rule for `main`.
3. Turn on "Require a pull request before merging" and "Require status checks to pass".
4. Select **All checks passed**.

Private repositories may need a paid GitHub plan to enforce this rule.
