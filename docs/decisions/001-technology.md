# 001: Technology choices (task 319)

Status: **proposed**. The team still has to agree.

| Tool | Choice | Version |
| --- | --- | --- |
| Backend API and worker | NestJS | 12 |
| Websites | Next.js with TypeScript, Tailwind CSS | Next 16.5.2, React 19.3.1 |
| Phone apps | Flutter (Dart) | 3.50.3 (Dart 3.14) |
| Database | PostgreSQL with PostGIS | 16 / 3.5 |
| Cache and queues | Redis | 7.4 |
| Runtime | Node.js | 24 LTS (22.12 or newer works) |
| JavaScript packages | pnpm | 10.34.9 |
| Language | TypeScript, strict mode | 6.0 |
| Git service and CI | GitHub and GitHub Actions (assumed) | |

Exact library versions are locked in `pnpm-lock.yaml`.

## Database library

TypeORM with hand-written SQL migrations. TypeORM works well with NestJS, and writing the SQL
ourselves keeps full control of PostGIS types, constraints and indexes. Schema auto-sync stays off.

TypeORM is not installed yet, because there are no tables. Until then `db/cli.mjs` runs the SQL
files in `db/migrations` in order and refuses to continue if an applied file has changed.

## To confirm

- Check the module "May call" rules in `tools/boundary-rules.json` against Section 3 of the
  specification (Revision 10) and its corrections.
- Android and iOS app IDs: `com.dynastymetro.customer` and `com.dynastymetro.provider`.
  These cannot be changed after the first store release.
