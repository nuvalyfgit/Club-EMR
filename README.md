<p align="center"><img src="public/brand/nuvalyf-logo.png" alt="NuvaLyf" width="320"></p>

# NUVA CLUB

NUVA CLUB runs nutrition clubs: members scan the club's QR code to register and check in, reception sees who is inside and what needs attention, packages and payments are billed, coaches record nutrition assessments and share a report, and head office watches every club from one place.

It has four faces:

| Panel | Who | Where |
| --- | --- | --- |
| **Super Admin** | NuvaLyf staff | `/platform`: onboards client organisations and their first clubs, plans and modules, suspends, rescues a locked-out owner. Never sees member data. |
| **Admin** | The client's head office | `/admin`: every club of the organisation. Dashboard, clubs and QR codes, staff, packages, settings (one club or many at once), reports, members, finance, nutrition ranges, admin users, audit. |
| **Club** | Each club's staff | `/login?club=<code>`: Club Manager, Reception and Nutrition Coach. Reception dashboard, approvals, attendance, members, billing, check-in code, nutrition, reports. |
| **Member pages** | Members, no account | `/m/<qr-token>` (register, check in, check out, see package) and `/r/<token>` (a shared nutrition report). |

Every rule a club might want differently (approval, check-in code, package carry-over, GST, discounts, alerts, assessment schedule, sharing...) is a setting: organisation defaults, with each club able to override. See [docs/club/NUVA-CLUB-V1-Plan.md](docs/club/NUVA-CLUB-V1-Plan.md).

Mobile numbers are collected but not verified (client decision). WhatsApp is click-to-chat (`wa.me` links): nothing is sent by the server.

The codebase keeps the technical name `medflow` for database roles (`medflow_app`, ...). Brand assets are in `public/brand/`; the name lives in `lib/brand.ts`.

Built with Next.js 16 (App Router, Server Actions), React 19, PostgreSQL 16 with Drizzle ORM and row-level security, Auth.js v5 (one instance per panel) and Tailwind CSS v4. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/SECURITY.md](docs/SECURITY.md).

---

## Quick start (Docker)

```bash
cp .env.example .env
# Edit .env: database passwords, AUTH_SECRET, PLATFORM_AUTH_SECRET,
# ADMIN_AUTH_SECRET, MEMBER_LINK_SECRET, DATA_ENCRYPTION_KEY and the first
# Super Admin's email and password. Generate each secret with:
#   openssl rand -base64 32
docker compose up --build -d
```

The compose project is called `nuvaclub` with its own volume `nuvaclub_data`, so it never touches the EMR's containers or data on the same machine.

1. Open <http://localhost:3000/platform/login> and sign in as the Super Admin.
2. **Organisations → Onboard an organisation**: the organisation, its plan, its owner admin and its first clubs. The owner's one-time password is shown once.
3. The owner signs in at <http://localhost:3000/admin/login>, chooses a password, adds staff to each club (**Staff**) and prints each club's QR code (**Clubs**).
4. Staff sign in at their club's link, `http://localhost:3000/login?club=<club-code>`.

| Service | What it does |
| --- | --- |
| `db` | PostgreSQL 16, bound to 127.0.0.1 only |
| `setup` | One-shot: database roles, migrations, security policies, first Super Admin. Never deletes data |
| `web` | The application |

There is no background worker: open visits past closing time are closed when a club page next loads (if the club turns that on).

---

## Local development

Requires Node.js 22 and PostgreSQL 14+ (or Docker for the database).

```bash
npm install
cp .env.example .env      # connection strings and secrets
npm run db:bootstrap      # roles, migrations, policies, first Super Admin
npm run db:seed-demo      # optional: demo organisation with two clubs
npm run dev               # http://localhost:3100
```

`db:seed-demo` creates **Green Leaf Nutrition** (two clubs, 28 members, visits, packages, assessments and pending requests) with known demo passwords. Development only: never run it against a real database.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server on port 3100 |
| `npm run build` / `npm start` | Production build / serve |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |
| `npm test` | Unit tests, including the permission matrix over every server action |
| `npm run test:integration` | Against a real Postgres: creates and migrates its own `nuvaclub_test` database |
| `npm run db:generate` | Generate a migration after a schema change |
| `npm run db:migrate` | Roles + migrations + security policies. Idempotent; run on every deploy |
| `npm run db:bootstrap` | `db:migrate` + first Super Admin (what the Docker `setup` service runs) |
| `npm run db:seed-demo` | Demo data (development only) |
| `npm run db:create-platform-admin -- <email> <password>` | Another Super Admin |
| `npm run db:reset` | **Deletes all data.** Refused when `NODE_ENV=production` unless `ALLOW_DESTRUCTIVE_RESET=true` |
| `npm run ops:verify-restore -- <database>` | Check a restored backup (see [docs/OPERATIONS.md](docs/OPERATIONS.md)) |

---

## Configuration

Every variable is documented in [.env.example](.env.example). The important ones:

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_OWNER_URL` | migrations | Schema owner. Used only by the `db:*` scripts |
| `DATABASE_URL` | yes | `medflow_app`: Club, Admin and member pages. Row-level security enforced |
| `PLATFORM_DATABASE_URL` | yes | `medflow_platform`: Super Admin console. No access to member data |
| `PROVISIONER_DATABASE_URL` | no | `medflow_provisioner`: onboarding, adding a club, owner rescue. Remove to switch those off |
| `AUTH_SECRET` / `ADMIN_AUTH_SECRET` / `PLATFORM_AUTH_SECRET` | yes | Separate session secrets for the Club, Admin and Super Admin panels |
| `MEMBER_LINK_SECRET` | yes | Signs member page cookies (remembered phone, report access) |
| `DATA_ENCRYPTION_KEY` | yes in production | 32 bytes, base64. Encrypts check-in secrets and two-step secrets |
| `AUTH_URL` | production | Public URL. `https://` turns on secure cookies |
| `DEFAULT_COUNTRY_CODE` | no | Added to 10-digit mobiles. Default 91 |
| `TRUST_PROXY_HOPS` | no | Reverse proxies in front of the app. Default 1 |

---

## Documentation

| Document | For |
| --- | --- |
| [docs/club/PROGRESS.md](docs/club/PROGRESS.md) | What was built, what is open, decisions to confirm |
| [docs/club/NUVA-CLUB-V1-Plan.md](docs/club/NUVA-CLUB-V1-Plan.md) | The plan, phase by phase |
| [docs/club/STAFF-GUIDE.md](docs/club/STAFF-GUIDE.md) | How each person uses it: owner, admin, manager, reception, coach, member |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Developers: panels, scoping, data model |
| [docs/SECURITY.md](docs/SECURITY.md) | Security model and accepted risks |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Build in GitHub Actions, deploy on Dokploy, roll back |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Configuration, TLS, backups, monitoring |

The EMR code this was forked from is archived in `_removed-emr/` (not built, not served). It can be deleted once you no longer need it for reference.
