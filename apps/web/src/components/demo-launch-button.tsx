'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertCircle, ArrowRight, Loader2, Sparkles } from 'lucide-react';

interface DemoLaunchButtonProps {
  variant?: 'primary' | 'navbar';
  label?: string;
}

function extractApiError(payload: unknown, fallback: string): string {
  if (typeof payload === 'object' && payload !== null && 'error' in payload) {
    const errObj = (payload as { error?: { message?: unknown } }).error;
    if (typeof errObj?.message === 'string' && errObj.message.length > 0) {
      return errObj.message;
    }
  }
  return fallback;
}

export function DemoLaunchButton({
  variant = 'primary',
  label,
}: DemoLaunchButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buttonLabel =
    label ??
    (variant === 'navbar'
      ? 'Try Live Demo'
      : 'Launch 1-Click Interactive Demo');

  async function handleLaunchDemo() {
    if (loading) return;
    setError(null);
    setLoading(true);

    try {
      const response = await fetch('/api/auth/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
      });

      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(
          extractApiError(
            payload,
            'Could not provision ephemeral demo workspace. Please try again.',
          ),
        );
        setLoading(false);
        return;
      }

      router.push('/dashboard');
      router.refresh();
    } catch {
      setError('Network error while connecting to ClauseGuard demo service.');
      setLoading(false);
    }
  }

  if (variant === 'navbar') {
    return (
      <div className="relative">
        <button
          type="button"
          onClick={() => void handleLaunchDemo()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#061812] transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Launching...
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              {buttonLabel}
            </>
          )}
        </button>
        {error && (
          <div className="absolute right-0 top-full z-30 mt-2 w-72 rounded-xl border border-rose-500/40 bg-[#12231d] p-2.5 text-[11px] text-rose-200 shadow-xl">
            {error}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <button
        type="button"
        onClick={() => void handleLaunchDemo()}
        disabled={loading}
        className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl bg-emerald-500 px-6 py-3.5 text-sm font-semibold text-[#061812] shadow-lg shadow-emerald-950/60 transition-all hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Provisioning Ephemeral Sandbox...
          </>
        ) : (
          <>
            <Sparkles className="h-4 w-4" />
            {buttonLabel}
            <ArrowRight className="h-4 w-4" />
          </>
        )}
      </button>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
