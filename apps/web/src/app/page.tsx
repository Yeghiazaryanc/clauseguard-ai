import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  FileCheck2,
  FileText,
  Lock,
  MessageSquareQuote,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { DemoLaunchButton } from '@/components/demo-launch-button';
import * as authLib from '@/lib/auth';

export const dynamic = 'force-dynamic';

async function checkAuthenticatedSession(): Promise<boolean> {
  try {
    const record = authLib as Record<string, unknown>;
    const sessionFn =
      typeof record.getSession === 'function'
        ? record.getSession
        : typeof record.getOptionalSession === 'function'
          ? record.getOptionalSession
          : typeof record.getCurrentSession === 'function'
            ? record.getCurrentSession
            : null;

    if (!sessionFn) {
      return false;
    }

    const session = await (sessionFn as () => Promise<unknown>)();
    return Boolean(session);
  } catch {
    return false;
  }
}

const ARCHITECTURE_CARDS = [
  {
    icon: Database,
    tag: 'MULTI-TENANT ISOLATION',
    title: 'PostgreSQL Row-Level Security (app_user)',
    description:
      'Every tenant query runs inside withTenant() setting transaction-local app.current_tenant_id. Forced RLS policies ensure cross-tenant IDs return 404 at the database boundary.',
  },
  {
    icon: UploadCloud,
    tag: 'DIRECT STORAGE & QUOTAS',
    title: 'Presigned S3/R2 Vault & Atomic Locks',
    description:
      'PDFs upload directly to object storage via short-lived presigned PUT URLs, verified for %PDF- magic bytes, and guarded by FOR UPDATE SKIP LOCKED stale-upload quota sweeps.',
  },
  {
    icon: FileCheck2,
    tag: 'ASYNC INGESTION PIPELINE',
    title: 'BullMQ Worker & Deterministic Fallback',
    description:
      'Idempotent ingest-<id> jobs extract page-aware chunks via unpdf, score risk posture with Zod-validated schemas, and fall back deterministically if LLM providers are offline.',
  },
  {
    icon: MessageSquareQuote,
    tag: 'GROUNDED VECTOR RAG',
    title: 'pgvector Citations & Injection Defense',
    description:
      '768-dim cosine similarity search retrieves top-K excerpts inside RLS scope, sandboxing untrusted PDF text in <contract_excerpts> with inline [p.X] page citations.',
  },
] as const;

const PIPELINE_STEPS = [
  {
    step: '01',
    title: 'Reserve Quota & Direct S3 PUT',
    description:
      'Atomically increment tenant quota in PostgreSQL, issue a 5-minute presigned PUT URL, and verify byte size + %PDF- signature on confirmation.',
  },
  {
    step: '02',
    title: 'Async BullMQ & pgvector Indexing',
    description:
      'Background worker extracts clauses, red flags, renewal deadlines, and 768-dimensional embeddings into PostgreSQL HNSW indexes.',
  },
  {
    step: '03',
    title: 'Grounded Q&A & Legal Risk Brief',
    description:
      'Interrogate clauses with page-cited RAG answers, preview original binaries via signed GET URLs, or export sanitized Markdown risk briefs.',
  },
] as const;

export default async function LandingPage() {
  const isAuthenticated = await checkAuthenticatedSession();

  return (
    <div className="min-h-screen bg-[#0c1814] text-emerald-50 selection:bg-emerald-500/30 selection:text-white">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-emerald-900/70 bg-[#0c1814]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/35">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <span className="font-serif text-lg tracking-tight text-white">
                ClauseGuard
              </span>
              <span className="ml-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                AI
              </span>
            </div>
          </Link>

          <nav className="hidden items-center gap-6 text-xs font-medium text-emerald-200/75 md:flex">
            <a
              href="#architecture"
              className="transition-colors hover:text-white"
            >
              Architecture
            </a>
            <a href="#security" className="transition-colors hover:text-white">
              Security Model
            </a>
            <a href="#pipeline" className="transition-colors hover:text-white">
              How It Works
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {isAuthenticated ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 hover:text-white"
              >
                Open Dashboard
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <Link
                href="/login"
                className="rounded-xl border border-emerald-900 bg-[#12231d] px-3.5 py-2 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-700 hover:text-white"
              >
                Sign In
              </Link>
            )}
            <DemoLaunchButton variant="navbar" />
          </div>
        </div>
      </header>

      <main>
        {/* Hero Section */}
        <section className="relative overflow-hidden border-b border-emerald-900/70">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(16,185,129,0.12),transparent_55%)]" />
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-12 lg:items-center lg:py-22">
            {/* Left Copy & CTAs */}
            <div className="space-y-6 lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-[#12231d] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider text-emerald-300">
                <Lock className="h-3.5 w-3.5 text-emerald-400" />
                Multi-Tenant Legal AI · Postgres RLS + pgvector
              </div>

              <h1 className="font-serif text-4xl font-normal leading-[1.12] tracking-tight text-white sm:text-5xl">
                Enterprise contract risk analysis isolated at the database
                layer.
              </h1>

              <p className="max-w-xl text-base leading-relaxed text-emerald-100/75">
                ClauseGuard ingests commercial PDF agreements asynchronously,
                flags uncapped liability and auto-renewal traps, and answers
                legal questions with page-cited <code className="rounded bg-[#12231d] px-1.5 py-0.5 font-mono text-xs text-emerald-300">pgvector</code> retrieval—protected by forced PostgreSQL Row-Level Security.
              </p>

              <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-start">
                <DemoLaunchButton variant="primary" />

                {isAuthenticated ? (
                  <Link
                    href="/dashboard"
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-700/80 bg-[#12231d] px-5 py-3.5 text-sm font-semibold text-emerald-100 transition-colors hover:border-emerald-500 hover:text-white"
                  >
                    Open Dashboard
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : (
                  <Link
                    href="/login"
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-900 bg-[#12231d] px-5 py-3.5 text-sm font-medium text-emerald-200 transition-colors hover:border-emerald-700 hover:text-white"
                  >
                    Sign In / Register
                  </Link>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 font-mono text-[11px] text-emerald-200/65">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  Zero-signup ephemeral sandbox
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  3 pre-analyzed legal contracts
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  Live PDF upload &amp; RAG Q&amp;A
                </span>
              </div>
            </div>

            {/* Right Contract Risk Brief Preview Card */}
            <div className="lg:col-span-6">
              <div className="rounded-2xl border border-emerald-800/80 bg-[#12231d] p-5 shadow-2xl shadow-black/50 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/80 pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0c1814] text-emerald-400 ring-1 ring-emerald-800">
                      <FileText className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-400">
                        Live Extraction Preview
                      </div>
                      <div className="text-sm font-semibold text-white">
                        Enterprise Master Services Agreement.pdf
                      </div>
                    </div>
                  </div>

                  <span className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 font-mono text-xs font-semibold text-rose-300">
                    RISK 78 / 100 · HIGH
                  </span>
                </div>

                {/* Extracted Red Flags */}
                <div className="mt-4 space-y-3">
                  <div className="rounded-xl border border-emerald-900/90 bg-[#0c1814] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                        <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
                        Uncapped Indemnity Liability Carve-Out
                      </span>
                      <span className="rounded border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] text-rose-300">
                        HIGH · p.4
                      </span>
                    </div>
                    <p className="mt-1.5 border-l-2 border-emerald-500/40 pl-2.5 text-[11px] italic text-emerald-100/75">
                      &ldquo;Indemnification obligations under Section 9 shall be
                      expressly excluded from the 12-month aggregate liability
                      cap.&rdquo;
                    </p>
                  </div>

                  <div className="rounded-xl border border-emerald-900/90 bg-[#0c1814] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                        24-Month Auto-Renewal with 90-Day Lock-In
                      </span>
                      <span className="rounded border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                        HIGH · p.4
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-emerald-100/70">
                      Written non-renewal notice required by{' '}
                      <span className="font-mono text-emerald-300">
                        2027-10-16
                      </span>{' '}
                      to prevent automatic 24-month extension.
                    </p>
                  </div>

                  {/* Grounded Citation Sample */}
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                    <div className="flex items-center justify-between font-mono text-[10px] text-emerald-300">
                      <span className="inline-flex items-center gap-1">
                        <Sparkles className="h-3 w-3" />
                        Grounded RAG Citation
                      </span>
                      <span>Page 4 · Cosine 0.942</span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-emerald-50/90">
                      Aggregate liability is capped at 12 months of fees paid,
                      except Section 9 indemnification claims which remain
                      uncapped [p.4].
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Engineering & Security Architecture Grid */}
        <section
          id="architecture"
          className="mx-auto max-w-6xl px-4 py-16 sm:px-6"
        >
          <div id="security" className="max-w-2xl">
            <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-emerald-400">
              <Scale className="h-3.5 w-3.5" />
              Production Systems Architecture
            </div>
            <h2 className="mt-2 font-serif text-3xl font-normal tracking-tight text-white">
              Engineered for tenant isolation, concurrency safety &amp; auditability
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-emerald-100/70">
              Built as a strict TypeScript monorepo separating web edge handlers
              from background PDF ingestion workers.
            </p>
          </div>

          <div className="mt-8 grid gap-5 md:grid-cols-2">
            {ARCHITECTURE_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <article
                  key={card.title}
                  className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-6 transition-colors hover:border-emerald-700/80"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0c1814] text-emerald-400 ring-1 ring-emerald-800">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-emerald-400">
                      {card.tag}
                    </span>
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-white">
                    {card.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-emerald-100/75">
                    {card.description}
                  </p>
                </article>
              );
            })}
          </div>
        </section>

        {/* How It Works (3-Step Pipeline) */}
        <section
          id="pipeline"
          className="border-t border-emerald-900/70 bg-[#09130f]"
        >
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <div className="font-mono text-[11px] uppercase tracking-widest text-emerald-400">
                  End-to-End Ingestion Pipeline
                </div>
                <h2 className="mt-1.5 font-serif text-3xl font-normal tracking-tight text-white">
                  From raw PDF upload to cited legal brief
                </h2>
              </div>
              <DemoLaunchButton
                variant="navbar"
                label="Explore in Live Sandbox"
              />
            </div>

            <div className="mt-8 grid gap-5 md:grid-cols-3">
              {PIPELINE_STEPS.map((item) => (
                <div
                  key={item.step}
                  className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-6"
                >
                  <div className="font-mono text-xs font-semibold text-emerald-400">
                    STEP {item.step}
                  </div>
                  <h3 className="mt-2 text-base font-semibold text-white">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-emerald-100/75">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-emerald-900/70 bg-[#0c1814]">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 py-6 text-xs text-emerald-200/55 sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span>
              ClauseGuard AI · Multi-Tenant Legal Contract Intelligence
            </span>
          </div>
          <div className="font-mono text-[11px]">
            Next.js 15 · BullMQ · PostgreSQL RLS + pgvector · Redis · S3/R2
          </div>
        </div>
      </footer>
    </div>
  );
}
