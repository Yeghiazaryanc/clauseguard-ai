import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  Building2,
  FileText,
  LogOut,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  getSessionContext,
  revokeSessionByRawToken,
  SESSION_COOKIE_NAME,
} from '../../lib/auth';

interface AppLayoutProps {
  children: ReactNode;
}

export default async function AuthenticatedAppLayout({
  children,
}: AppLayoutProps) {
  const session = await getSessionContext();
  if (!session) {
    redirect('/login');
  }

  async function signOutAction() {
    'use server';
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (rawToken) {
      await revokeSessionByRawToken(rawToken);
    }
    cookieStore.delete(SESSION_COOKIE_NAME);
    redirect('/login');
  }

  const quotaPct =
    session.organization.docQuotaLimit > 0
      ? Math.min(
          100,
          Math.round(
            (session.organization.docQuotaUsed /
              session.organization.docQuotaLimit) *
              100,
          ),
        )
      : 0;

  return (
    <div className="flex min-h-screen bg-[#0c1814] text-[#f3f6f4]">
      {/* Desktop Sidebar — Deep Forest-Obsidian */}
      <aside className="hidden w-72 shrink-0 flex-col justify-between border-r border-emerald-950 bg-[#09130f] p-5 lg:flex">
        <div>
          <Link href="/dashboard" className="flex items-center gap-2.5 px-1">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#12231d] text-emerald-400 ring-1 ring-emerald-500/30">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-white">
                ClauseGuard AI
              </div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-400/80">
                RLS Tenant Vault
              </div>
            </div>
          </Link>

          {/* Organization Identity Card */}
          <div className="mt-6 rounded-xl border border-emerald-900/80 bg-[#12231d] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Building2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="truncate text-xs font-semibold text-white">
                  {session.organization.name}
                </span>
              </div>
              <span className="shrink-0 rounded-md border border-emerald-400/30 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                {session.organization.plan}
              </span>
            </div>

            <div className="mt-2.5 flex items-center justify-between font-mono text-[11px] text-emerald-200/65">
              <span>Role: {session.role}</span>
              <span className="truncate pl-2">
                {session.organization.slug}
              </span>
            </div>
          </div>

          {session.user.isDemoUser && (
            <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                <Sparkles className="h-3.5 w-3.5" />
                Demo Sandbox Active
              </div>
              <p className="mt-1 text-[11px] leading-snug text-amber-100/80">
                Ephemeral 24h session. Pre-seeded contracts are ready for
                inspection.
              </p>
            </div>
          )}

          {/* Navigation */}
          <nav className="mt-6 space-y-1">
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 rounded-xl bg-emerald-500/15 px-3 py-2.5 text-sm font-medium text-emerald-200 ring-1 ring-emerald-500/25"
            >
              <FileText className="h-4 w-4 text-emerald-400" />
              Contracts Vault
            </Link>
          </nav>
        </div>

        {/* Bottom Quota & Account Controls */}
        <div className="space-y-4">
          <div className="rounded-xl border border-emerald-900/80 bg-[#12231d] p-3.5">
            <div className="flex items-center justify-between font-mono text-[11px]">
              <span className="text-emerald-200/75">Document Quota</span>
              <span className="font-semibold text-emerald-300">
                {session.organization.docQuotaUsed} /{' '}
                {session.organization.docQuotaLimit}
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#09130f]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${quotaPct}%` }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-emerald-950 pt-4">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-white">
                {session.user.name}
              </div>
              <div className="truncate font-mono text-[10px] text-emerald-200/55">
                {session.user.email}
              </div>
            </div>

            <form action={signOutAction}>
              <button
                type="submit"
                title="Sign out"
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-900 bg-[#12231d] px-2.5 py-1.5 text-xs font-medium text-emerald-200 transition-colors hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-200"
              >
                <LogOut className="h-3.5 w-3.5" />
                Logout
              </button>
            </form>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Mobile / Tablet Topbar */}
        <header className="flex items-center justify-between border-b border-emerald-950 bg-[#09130f] px-4 py-3 lg:hidden">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#12231d] text-emerald-400 ring-1 ring-emerald-500/30">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <div className="text-xs font-semibold text-white">
                {session.organization.name}
              </div>
              <div className="font-mono text-[10px] text-emerald-300">
                {session.organization.plan} · {session.role}
                {session.user.isDemoUser ? ' · DEMO' : ''}
              </div>
            </div>
          </div>

          <form action={signOutAction}>
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-900 bg-[#12231d] px-2.5 py-1.5 text-xs text-emerald-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </form>
        </header>

        <main className="flex-1 overflow-y-auto bg-[#0c1814] px-5 py-7 sm:px-8">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}