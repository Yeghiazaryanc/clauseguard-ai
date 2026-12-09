# ClauseGuard AI

**Enterprise Multi-Tenant Contract Intelligence Platform** built with **Next.js 15 (App Router)**, **Node.js BullMQ Workers**, **PostgreSQL Row-Level Security (`RLS`)**, **`pgvector` (768-dim HNSW)**, **Redis**, and **S3/R2 Direct Object Storage**.

ClauseGuard ingests commercial PDF agreements asynchronously, extracts structured risk scores, red flags, and renewal deadlines, and provides page-cited contract Q&A isolated at the database layer.

---

## 1-Click Live Demo Experience

Visitors and reviewers can click **Launch 1-Click Interactive Demo** on `/` (`POST /api/auth/demo`) to provision an isolated ephemeral user inside the showcase tenant with:
- **3 pre-analyzed legal contracts** (Enterprise MSA, GDPR/CCPA DPA, Mutual NDA) ready for immediate inspection and `pgvector` Q&A.
- **Live PDF upload sandbox** (up to 2 custom PDFs per demo session) exercising the full presigned S3 `PUT` -> BullMQ worker -> `unpdf` -> `pgvector` pipeline.
- **Protected showcase templates** so concurrent demo users cannot delete or corrupt shared sample agreements.

---

## System Architecture

```mermaid
flowchart LR
    Client["Browser (Next.js 15 UI)"]

    subgraph Web["@clauseguard/web (App Router)"]
        Landing["/ Landing & 1-Click Demo"]
        Guards["Auth · CSRF Origin · Redis Rate Limit"]
        DocAPI["/api/documents/* (Presign · Confirm · Ask · Export · Delete)"]
    end

    subgraph Storage["Object Storage (S3 / R2 / LocalStack)"]
        Bucket[("clauseguard-docs\n(Presigned PUT/GET)")]
    end

    subgraph Queue["Redis"]
        BullMQ[["BullMQ: document-ingest"]]
        RateKeys[("Sliding-Window Counters")]
    end

    subgraph Worker["@clauseguard/worker"]
        Ingest["Magic-Byte Check · unpdf · Clause Analyzer"]
        Embed["768-dim Shared Embedding Provider"]
        Sweep["10-min Stale Upload Quota Sweep"]
    end

    subgraph Postgres["PostgreSQL (Forced RLS + pgvector)"]
        RLS{"withTenant()\nSET LOCAL app.current_tenant_id"}
        Tables[("organizations · users\ndocuments · contract_extractions\ndocument_chunks (vector 768)")]
    end

    Client -->|"HTTPS + Same-Origin"| Landing
    Client -->|"HTTPS + HttpOnly Cookie"| Guards
    Guards --> RateKeys
    Guards --> DocAPI
    Client -->|"Direct Presigned PUT / GET"| Bucket
    DocAPI -->|"Enqueue ingest-<id>"| BullMQ
    DocAPI --> RLS
    BullMQ --> Ingest
    Ingest -->|"HeadObject + GetObject"| Bucket
    Ingest --> Embed
    Embed --> RLS
    Sweep --> RLS
    RLS --> Tables
```

---

## Security & Concurrency Engineering Highlights

- **Database-Enforced Multi-Tenant Isolation (`RLS`)**: Application queries connect as restricted `app_user` (never table owner) and execute inside `withTenant(orgId)` transactions that set `SET LOCAL app.current_tenant_id`. Cross-tenant document lookups, exports, Q&A queries, and deletes return `404 NOT_FOUND`.
- **Stateless Cryptographic Sessions & CSRF Defense**: Session tokens use `HttpOnly`, `SameSite=Lax`, `Secure` cookies verified via constant-time `HMAC-SHA256`, paired with strict `Origin` verification on all state-mutating endpoints.
- **Atomic Quota Accounting & Stale Upload Recovery**: `POST /api/documents/presign` reserves organization quota atomically (`doc_quota_used < doc_quota_limit`). A background worker sweep (`FOR UPDATE SKIP LOCKED`) expires abandoned `PENDING_UPLOAD` records older than 30 minutes and refunds quota slots without double-decrement races.
- **Binary & Header Hardening**: Direct S3 uploads are validated on confirmation (`HeadObject` byte length & `application/pdf` content-type) and inside the worker via `%PDF-` magic-byte inspection. Markdown exports strip control/quote characters (`^[a-z0-9-]+-risk-report\.md$`) to prevent HTTP header injection.
- **Prompt-Injection Guarded RAG**: Retrieved `pgvector` chunks are wrapped inside `<contract_excerpts>` untrusted-data tags with explicit system instructions to ignore embedded commands and cite `[p.X]` page numbers.

---

## Monorepo Layout

```text
clauseguard-ai/
├── apps/
│   ├── web/          # Next.js 15 App Router UI + REST APIs + Dockerfile
│   └── worker/       # BullMQ ingestion worker + quota sweep + Dockerfile
├── packages/
│   ├── shared/       # Zod schemas, domain errors, env loader, Pino logger
│   ├── db/           # Drizzle schema, migrations, forced RLS withTenant()
│   └── infra/        # S3 presign/delete, Redis, BullMQ, rate limiter, 768-dim embeddings
└── .env.example      # Complete local & production environment contract
```

---

## Local Quickstart & Verification

### 1. Prerequisites & Infrastructure
- Node.js `20+` and `pnpm 9+`
- Docker (for PostgreSQL + `pgvector`, Redis, and LocalStack S3)

```bash
cp .env.example .env
docker compose up -d
pnpm install
pnpm --filter @clauseguard/db db:migrate
pnpm --filter @clauseguard/db db:seed
```

### 2. Typecheck, Build & Run Services
```bash
pnpm typecheck
pnpm --filter @clauseguard/worker build
pnpm --filter @clauseguard/web build

# Terminal 1: Background Ingestion Worker (:4000)
pnpm --filter @clauseguard/worker dev

# Terminal 2: Next.js Web Application (:3000)
pnpm --filter @clauseguard/web dev
```

Open `http://localhost:3000` and click **Launch 1-Click Interactive Demo**.

---

## Production Deployment Guide

1. **Managed Data Layer**:
   - **PostgreSQL (`pgvector`)**: Provision Neon or Supabase Postgres, create the restricted `app_user` role, run migrations via `DATABASE_ADMIN_URL`, and point runtime `DATABASE_URL` to `app_user`.
   - **Redis**: Provision Upstash Redis (`rediss://...`) for BullMQ queues and sliding-window rate limits.
   - **Object Storage**: Provision Cloudflare R2 or AWS S3 (`clauseguard-docs`) with bucket CORS allowing `PUT` and `GET` from `APP_URL`.
2. **Deploy `@clauseguard/web`**:
   - Deploy via Docker (`apps/web/Dockerfile`, `output: "standalone"`, exposes `:3000`, healthcheck `GET /api/health`) or Vercel with root directory `apps/web`.
3. **Deploy `@clauseguard/worker`**:
   - Deploy `apps/worker/Dockerfile` as a long-running container service on Railway, Fly.io, Render, or ECS (exposes `:4000`, healthcheck `GET /health`).
