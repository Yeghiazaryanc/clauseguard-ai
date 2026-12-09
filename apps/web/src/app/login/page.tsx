'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';

type AuthMode = 'login' | 'register';

function extractApiError(payload: unknown, fallback: string): string {
  if (typeof payload === 'object' && payload !== null && 'error' in payload) {
    const errObj = (payload as { error?: { message?: unknown } }).error;
    if (typeof errObj?.message === 'string' && errObj.message.length > 0) {
      return errObj.message;
    }
  }
  return fallback;
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isDemoHighlighted = searchParams.get('demo') === '1';

  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  async function handleDemoLaunch() {
    setError(null);
    setDemoLoading(true);
    try {
      const res = await fetch('/api/auth/demo', {
        method: 'POST',
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setError(extractApiError(data, 'Could not launch demo workspace.'));
        return;
      }
      router.push('/dashboard');
      router.refresh();
    } catch {
      setError('Network error while starting demo session.');
    } finally {
      setDemoLoading(false);
    }
  }

  async function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const endpoint =
        mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        mode === 'register'
          ? { name, email, password, organizationName }
          : { email, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setError(
          extractApiError(
            data,
            mode === 'register'
              ? 'Registration failed. Please check your inputs.'
              : 'Invalid email or password.',
          ),
        );
        return;
      }

      router.push('/dashboard');
      router.refresh();
    } catch {
      setError('Network error while authenticating. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col justify-between bg-[#0c1814] text-[#f3f6f4]">
      {/* Subtle emerald ambient glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(16,185,129,0.16),transparent_68%)]"
      />

      <header className="relative z-10 border-b border-emerald-950/80 bg-[#0c1814]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#12231d] text-emerald-400 ring-1 ring-emerald-500/30">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-white">
              ClauseGuard AI
            </span>
          </Link>
          <Link
            href="/"
            className="text-xs font-medium text-emerald-200/70 transition-colors hover:text-white"
          >
            Back to Overview
          </Link>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 items-center px-6 py-12">
        <div className="grid w-full gap-8 lg:grid-cols-12">
          {/* Left: 1-Click Ephemeral Demo Panel */}
          <div className="flex flex-col justify-between rounded-2xl border border-emerald-500/30 bg-[#12231d] p-7 shadow-2xl shadow-black/40 lg:col-span-5">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-3 py-1 font-mono text-[11px] font-medium text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                Instant Sandbox
              </span>

              <h1 className="mt-5 font-serif text-3xl font-normal tracking-tight text-white">
                Explore pre-indexed contracts in one click.
              </h1>

              <p className="mt-3 text-sm leading-relaxed text-emerald-100/75">
                Launch an isolated 24-hour ephemeral session inside the
                ClauseGuard Demo Workspace with 3 analyzed legal contracts
                (MSA, GDPR DPA, Mutual NDA) and live PDF upload support.
              </p>

              <ul className="mt-6 space-y-2.5 border-t border-emerald-900/70 pt-5 font-mono text-xs text-emerald-200/80">
                <li>• Zero registration or credit card required</li>
                <li>• Strict PostgreSQL RLS tenant isolation</li>
                <li>• Up to 2 live PDF uploads (2 MB max each)</li>
              </ul>
            </div>

            <button
              type="button"
              onClick={handleDemoLaunch}
              disabled={demoLoading || submitting}
              className={`mt-8 inline-flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                isDemoHighlighted
                  ? 'bg-emerald-400 text-[#061812] shadow-lg shadow-emerald-500/25 ring-2 ring-emerald-300/60 hover:bg-emerald-300'
                  : 'bg-emerald-500 text-[#061812] hover:bg-emerald-400'
              }`}
            >
              {demoLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Provisioning Demo Session...
                </>
              ) : (
                <>
                  Launch 1-Click Live Demo
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>

          {/* Right: Standard Email/Password Auth Form */}
          <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d]/90 p-7 shadow-2xl shadow-black/40 lg:col-span-7">
            <div className="flex items-center gap-2 rounded-xl bg-[#0c1814] p-1 ring-1 ring-emerald-900/80">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${
                  mode === 'login'
                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/30'
                    : 'text-emerald-100/60 hover:text-white'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${
                  mode === 'register'
                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/30'
                    : 'text-emerald-100/60 hover:text-white'
                }`}
              >
                Create Workspace
              </button>
            </div>

            <form onSubmit={handleFormSubmit} className="mt-6 space-y-4">
              {mode === 'register' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="name"
                      className="block text-xs font-medium text-emerald-200/80"
                    >
                      Full Name
                    </label>
                    <div className="relative mt-1.5">
                      <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-400/60" />
                      <input
                        id="name"
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Alex Morgan"
                        className="w-full rounded-xl border border-emerald-900 bg-[#0c1814] py-2.5 pl-9 pr-3.5 text-sm text-white placeholder:text-emerald-200/30 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="organizationName"
                      className="block text-xs font-medium text-emerald-200/80"
                    >
                      Organization Name
                    </label>
                    <div className="relative mt-1.5">
                      <Building2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-400/60" />
                      <input
                        id="organizationName"
                        type="text"
                        required
                        minLength={2}
                        maxLength={80}
                        value={organizationName}
                        onChange={(e) => setOrganizationName(e.target.value)}
                        placeholder="Northstar Legal"
                        className="w-full rounded-xl border border-emerald-900 bg-[#0c1814] py-2.5 pl-9 pr-3.5 text-sm text-white placeholder:text-emerald-200/30 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="email"
                  className="block text-xs font-medium text-emerald-200/80"
                >
                  Work Email
                </label>
                <div className="relative mt-1.5">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-400/60" />
                  <input
                    id="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="counsel@company.com"
                    className="w-full rounded-xl border border-emerald-900 bg-[#0c1814] py-2.5 pl-9 pr-3.5 text-sm text-white placeholder:text-emerald-200/30 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="block text-xs font-medium text-emerald-200/80"
                >
                  Password
                </label>
                <div className="relative mt-1.5">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-400/60" />
                  <input
                    id="password"
                    type="password"
                    required
                    minLength={mode === 'register' ? 8 : 1}
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      mode === 'register'
                        ? 'Minimum 8 characters'
                        : 'Enter your password'
                    }
                    className="w-full rounded-xl border border-emerald-900 bg-[#0c1814] py-2.5 pl-9 pr-3.5 text-sm text-white placeholder:text-emerald-200/30 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-3 text-xs text-rose-200">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || demoLoading}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-600/90 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {mode === 'register'
                      ? 'Creating Workspace...'
                      : 'Signing In...'}
                  </>
                ) : mode === 'register' ? (
                  'Create Free Workspace'
                ) : (
                  'Sign In to Workspace'
                )}
              </button>
            </form>
          </div>
        </div>
      </main>

      <footer className="relative z-10 border-t border-emerald-950/80 py-5 text-center font-mono text-[11px] text-emerald-200/45">
        HttpOnly HMAC-SHA256 Sessions · CSRF Origin Guard · Redis Lua Rate Limits
      </footer>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#0c1814] text-emerald-300">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}