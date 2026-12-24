# Dynasty Metro

Parcel delivery, food ordering and rides in Kenya.

| Folder | Contents |
| --- | --- |
| `apps/api`, `apps/worker` | NestJS web API and background worker |
| `apps/restaurant_portal`, `apps/admin_dashboard` | Next.js websites |
| `apps/customer_app`, `apps/provider_app` | Flutter phone apps |
| `modules/` | One folder per business module (01 to 21) |
| `platform/` | Module 22, Platform Infrastructure |
| `packages/contracts` | Shared agreements between parts |
| `deploy/` | Images, server setup and deployment scripts |
| `db/` | Migrations, seeds and database commands |
| `docs/` | [Getting started](docs/getting-started.md), [environments](docs/environments.md), [database changes](docs/database.md), decisions |

Other modules may import only a module's `index.ts`, and only if "May call" allows it.
`pnpm boundaries` checks this. To allow a new dependency, add it in both
`tools/boundary-rules.json` and the module's `package.json`.
