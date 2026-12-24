# 001: Technology choices (task 319)

Status: **proposed**. The team still has to agree.

| Tool                   | Choice                                | Version                       |
| ---------------------- | ------------------------------------- | ----------------------------- |
| Backend API and worker | NestJS                                | 12                            |
| Websites               | Next.js with TypeScript, Tailwind CSS | Next 16.5.2, React 19.3.1     |
| Phone apps             | Flutter (Dart)                        | 3.50.3 (Dart 3.14)            |
| Database               | PostgreSQL with PostGIS               | 16 / 3.5                      |
| Cache and queues       | Redis                                 | 7.4                           |
| Runtime                | Node.js                               | 24 LTS (22.12 or newer works) |
| JavaScript packages    | pnpm                                  | 10.34.9                       |
| Language               | TypeScript, strict mode               | 6.0                           |
| Git service and CI     | GitHub and GitHub Actions (assumed)   |                               |

Exact library versions are locked in `pnpm-lock.yaml`.

## Version check (20 December 2026)

The table above is **unchanged**. This table shows what is current today. The team decides which
changes to make; fill in the last column. Anything that changes needs its own small task and a
full test run.

| Tool       | In table above     | Current today                                                                         | Decision |
| ---------- | ------------------ | ------------------------------------------------------------------------------------- | -------- |
| Node.js    | 24 LTS             | 26 is LTS (26.15.1); 24 (24.24.0) and 22 (22.24.0) are also LTS                       |          |
| PostgreSQL | 16                 | 19.0 released 19 Nov 2026; 18.7 is the newest 18; 16.16 is supported until 9 Nov 2028 |          |
| PostGIS    | 3.5                | 3.7.0 (30 Oct 2026) works with PostgreSQL 14 to 19; 3.6.4 is the newest 3.6           |          |
| Redis      | 7.4                | 8.10.1 (Aug 2026, security fixes)                                                     |          |
| pnpm       | 10.34.9            | 12.30.1                                                                               |          |
| TypeScript | 6.0                | 7.1.2                                                                                 |          |
| Next.js    | 16.5.2             | 16.5.3                                                                                |          |
| React      | 19.3.1             | 19.3.1 (same)                                                                         |          |
| NestJS     | 12                 | 12.7.3 (same major)                                                                   |          |
| Flutter    | 3.50.3 (Dart 3.14) | 3.50 (Dart 3.14), released 11 Nov 2026; patch number not checked                      |          |

Notes for the team:

- `docker-compose.yml` pins `postgis/postgis:16-3.5` and `redis:7.4-alpine`. A new PostgreSQL major
  version should be chosen before the schema task (452), because that task pins it.
- Redis 7.4 is one major version behind (Redis 8). Redis 8.10.1 fixed security problems; check what
  the Redis 7 line still receives before keeping it.
- A newly released major version (PostgreSQL 19.0, pnpm 12, TypeScript 7) has had little time in
  production. The team may prefer one step behind.
- Sources: nodejs.org/en/about/releases, postgresql.org/support/versioning, postgis.net/news,
  redis.io release notes for 8.10, docs.flutter.dev/release/whats-new, the npm registry.

## Other tools

Needed by every developer (Step 0.2). Fill in the version each developer has installed.

| Tool                  | Check command            | Version |
| --------------------- | ------------------------ | ------- |
| Git                   | `git --version`          |         |
| Docker Desktop        | `docker compose version` |         |
| Android Studio        | Help > About             |         |
| Code editor (VS Code) | `code --version`         |         |

## Database library

TypeORM with hand-written SQL migrations. TypeORM works well with NestJS, and writing the SQL
ourselves keeps full control of PostGIS types, constraints and indexes. Schema auto-sync stays off.

TypeORM is not installed yet, because there are no tables. Until then `db/cli.mjs` runs the SQL
files in `db/migrations` in order and refuses to continue if an applied file has changed.

## To confirm

- Module "May call" rules: `tools/boundary-rules.json` matches the "May call" lines in the build
  guide for all 21 modules (the platform is allowed for every module). It is **not yet checked**
  against Section 3 of the specification (Revision 10) and its corrections, because the
  specification was not available for this check.
- Android and iOS app IDs: `com.dynastymetro.customer` and `com.dynastymetro.provider`.
  These cannot be changed after the first store release. Confirm them before the first store upload.

## Team agreement

The status above stays **proposed** until every person below has agreed.

| Name | Role | Date | Agree / disagree |
| ---- | ---- | ---- | ---------------- |
|      |      |      |                  |
|      |      |      |                  |
|      |      |      |                  |
