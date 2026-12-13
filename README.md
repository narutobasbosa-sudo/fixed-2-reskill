# ReSkill — Student Skill Exchange Platform

**ReSkill** is a production-grade full-stack peer-to-peer student skill exchange web application. Students list the skills they can teach and the skills they want to learn, discover reciprocal 1-to-1 skill matches without monetary exchange, collaborate over real-time WebSocket chat, upload portfolio proof documents, and operate under strict Moderator and Administrator governance.

Built for Level-3 (Junior Year) Web Engineering & Architecture coursework.

---

## Demo Credentials (All 3 User Roles)

All seeded accounts share the demo password: **`ReskillDemo2026!`**

| Role | Name | Email | Capabilities |
| :--- | :--- | :--- | :--- |
| **Student** | Maya El-Sherif | `student@reskill.edu` | Offers Photoshop & Illustrator; wants Python & React. Discovers reciprocal matches (e.g., Omar Hassan), proposes swaps, chats live, uploads portfolio proof. |
| **Moderator** | Karim Adel | `moderator@reskill.edu` | Reviews flagged reports, resolves disputes, suspends/reactivates accounts, approves student skill verification badges. |
| **Admin** | Dr. Nadia Farid | `admin@reskill.edu` | Views interactive Recharts analytics dashboards, governs user roles, triggers asynchronous background jobs (`ANALYTICS_EXPORT`, `MATCH_DIGEST`). |

---

## System Architecture

```mermaid
flowchart LR
    Client["React 19 + TypeScript SPA\n(Protected Role Guards & Recharts)"]
    WSClient["WebSocket Client (/ws)"]
    Express["Express API (/api/v1/*)\nHelmet · CORS · Rate Limiter · Zod"]
    Auth["JWT + Refresh Token Rotation\nBcryptjs · RBAC Middleware"]
    WSS["RealtimeHub (ws)\nLive Chat & Notifications"]
    Jobs["Background Job Runner\nAnalytics Export & Match Digest"]
    Storage["Portfolio files in PostgreSQL (BYTEA)\nMIME-allowlisted Multer"]
    PG[("PostgreSQL\n13 Normalized Entities · FKs · Indexes")]

    Client -->|HTTPS REST| Express
    WSClient <-->|Bi-directional WS| WSS
    Express --> Auth
    Express --> PG
    Express --> Storage
    Express --> Jobs
    Jobs --> PG
    Express --> WSS
```

---

## Database: PostgreSQL (Required)

The project uses a **normalized PostgreSQL** schema (13 interrelated entities) with:

- Foreign-key constraints & `ON DELETE` policies
- `CHECK` constraints for enums/status values
- Strategic indexes on frequently queried columns
- Idempotent migrations (`runMigrations`)
- Realistic seed data for all three roles

**Supported managed providers (free tiers available):**

| Provider | Notes |
| :--- | :--- |
| [Neon](https://neon.tech) | Serverless Postgres — recommended for student projects |
| [Supabase](https://supabase.com) | Postgres + optional Auth/Storage |
| [Railway](https://railway.app) | One-click Postgres + app deploy |
| [AWS RDS](https://aws.amazon.com/rds/) / DigitalOcean | Traditional managed instances |

Set `DATABASE_URL` (or `POSTGRES_URL`) to your connection string. Example:

```bash
DATABASE_URL=postgresql://user:pass@ep-xxx.region.aws.neon.tech/reskill?sslmode=require
```

---

## Entity-Relationship Diagram (13 Normalized Entities)

```mermaid
erDiagram
    users ||--o{ refresh_tokens : "rotates"
    users ||--o{ user_skills : "offers_or_wants"
    skill_categories ||--o{ skills : "groups"
    skills ||--o{ user_skills : "classified_as"
    users ||--o{ exchange_requests : "requests_or_receives"
    skills ||--o{ exchange_requests : "swaps"
    exchange_requests ||--o{ sessions : "schedules"
    exchange_requests ||--o{ messages : "hosts"
    exchange_requests ||--o{ reviews : "receives"
    users ||--o{ moderation_reports : "files_or_reviews"
    users ||--o{ portfolio_uploads : "uploads"
    users ||--o{ background_jobs : "triggers"
    users ||--o{ notifications : "receives"
```

---

## Core Engineering & Security Highlights

1. **Versioned REST API (`/api/v1/*`) & Health Check (`/api/health`)**: Standardized HTTP status codes, centralized JSON error formatting, and Zod schema validation.
2. **Authentication & Strict RBAC**: Salted `bcryptjs` password hashing (cost factor 12), stateless JWT access tokens, `HttpOnly` rotating refresh tokens, and server-side `requireRole(...)` middleware across `STUDENT`, `MODERATOR`, and `ADMIN`.
3. **Three+ Advanced Non-Trivial Workflows**:
   - **Reciprocal Matchmaking Engine**: Weighted compatibility scoring matching bilateral `OFFER` ↔ `WANT` pairs with server-side pagination and multi-criteria filtering.
   - **Real-Time WebSocket Messaging & Notifications (`ws`)**: Instant chat delivery and live exchange notifications.
   - **Asynchronous Background Job Queue**: Non-blocking worker execution for `ANALYTICS_EXPORT` and `MATCH_DIGEST`.
   - **Portfolio File Uploads (`multer`)**: MIME-allowlisted, size-capped (5 MB); files are stored in PostgreSQL (BYTEA) so they survive redeploys on cloud hosts.
4. **OWASP Top 10 Protections**:
   - Parameterized PostgreSQL queries (no string concatenation)
   - XSS HTML/script sanitization on all user text
   - Strict CORS origin checking
   - `helmet` security headers
   - `express-rate-limit` on auth and API routes
   - Secrets via environment variables only (never hardcoded in Git)
   - Refresh-token rotation & revocation
   - Owner/staff-only file downloads, `nosniff`, safe `Content-Disposition`
   - Strict CORS (exact origins), refresh-token reuse detection

---

## Local Development, Testing & Production Build

### Prerequisites

- Node.js 20+
- A PostgreSQL 14+ instance (local or managed)

### Setup

```bash
# 1. Install
npm install

# 2. Configure environment
cp .env.example .env        # Windows: copy .env.example .env
# Edit .env — set DATABASE_URL, JWT_SECRET, JWT_REFRESH_SECRET

# 3. TypeScript static check
npm run lint

# 4. Automated API integration tests (33 tests) — needs a LOCAL or *_test Postgres.
#    The suite refuses to run against a remote/production database (it TRUNCATEs tables).
npm test

# 5. Dev server (Express + Vite + WebSocket) on port 3000
npm run dev

# 6. Production build + start (what the cloud host runs)
npm run build
npm start
```

### API documentation

- Contract: [`docs/openapi.yaml`](docs/openapi.yaml) (all 34 operations, request/response schemas, error shape)
- Interactive Swagger UI on the running server: **`/api/docs`**
- Health check: **`/api/health`**

### Error format (all endpoints)

```json
{ "error": { "code": "INVALID_STATUS_TRANSITION", "message": "...", "details": { } } }
```

| Status | Meaning |
| :--- | :--- |
| 400 | Validation error / malformed JSON / invalid id |
| 401 | Missing, invalid or expired token |
| 403 | Role or ownership not allowed (enforced server-side) |
| 404 | Resource or API route not found |
| 409 | Conflict (duplicate, invalid exchange status transition, already reviewed) |
| 429 | Rate limit exceeded |

---

## Deployment (Mandatory Live Cloud URL)

The Express server serves the React build **and** the API/WebSocket from one HTTPS origin, so a single web service is enough
(no CORS issues, cookies work).

1. **Database** — create a free Postgres on [Neon](https://neon.tech) and copy its connection string.
2. **GitHub** — push the project (the `.env` file is git-ignored; never commit it).
3. **Render** — New → *Blueprint* → pick the repo (it reads `render.yaml`), then set the two secrets it asks for:
   - `DATABASE_URL` = your Neon connection string
   - `APP_URL` = the public URL Render gives you (e.g. `https://reskill.onrender.com`)
4. **CI/CD** — `.github/workflows/ci.yml` runs lint + 33 tests + build on every push/PR, and on `main` triggers the
   Render deploy hook (GitHub secret `RENDER_DEPLOY_HOOK_URL`) and smoke-tests `/api/health` (optional secret `LIVE_URL`).
   Render's `autoDeploy: true` also redeploys on each push to `main`.
5. Verify: `https://<your-app>/api/health` returns `{ "status": "ok", "database": "connected" }`, then log in with the three demo accounts.

> Free Render services sleep after inactivity — open the URL 1–2 minutes before the defense to wake it up.

**Live URLs (fill in before submitting)**

| What | URL |
| :--- | :--- |
| App | `https://<your-app>.onrender.com` |
| API docs | `https://<your-app>.onrender.com/api/docs` |
| Health | `https://<your-app>.onrender.com/api/health` |

---

## Academic Integrity Note

Open-source libraries and AI coding assistants may be used for boilerplate acceleration, provided every team member can explain and modify any line of code during the live defense. Submitting cloned repositories or pre-built templates as original work constitutes academic misconduct.
