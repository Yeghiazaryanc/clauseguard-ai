'use client';

import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  HelpCircle,
  Loader2,
  MessageSquareText,
  Send,
  Sparkles,
} from 'lucide-react';
import type { DocumentStatus } from '@clauseguard/shared';
import type { ContractQaResponse } from '@/lib/rag';

interface DocumentQaPanelProps {
  documentId: string;
  documentStatus: DocumentStatus;
}

interface QaHistoryEntry {
  id: string;
  question: string;
  response: ContractQaResponse;
  askedAt: string;
}

const STARTER_PROMPTS = [
  'What is the termination notice period and auto-renewal clause?',
  'Is there a liability cap or uncapped indemnification carve-out?',
  'What are the payment terms, fees, or price uplift rules?',
  'What governing law or dispute resolution forum applies?',
] as const;

function extractApiError(
  payload: unknown,
  status: number,
  retryAfterHeader: string | null,
): string {
  if (status === 429) {
    const seconds = retryAfterHeader ? Number(retryAfterHeader) : null;
    return seconds && Number.isFinite(seconds)
      ? `Rate limit reached. Please wait ${seconds}s before asking another question.`
      : 'Rate limit reached. Please wait a moment before trying again.';
  }

  if (typeof payload === 'object' && payload !== null && 'error' in payload) {
    const errObj = (payload as { error?: { message?: unknown } }).error;
    if (typeof errObj?.message === 'string' && errObj.message.length > 0) {
      return errObj.message;
    }
  }

  return 'Could not complete grounded contract Q&A request.';
}

export function DocumentQaPanel({
  documentId,
  documentStatus,
}: DocumentQaPanelProps) {
  const [question, setQuestion] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaHistoryEntry[]>([]);
  const [expandedCitationKey, setExpandedCitationKey] = useState<string | null>(
    null,
  );

  const isReady = documentStatus === 'READY';

  async function submitQuestion(rawText: string) {
    const trimmed = rawText.trim();
    if (!isReady || submitting || trimmed.length < 3) {
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch(`/api/documents/${documentId}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed }),
      });

      const payload: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setError(
          extractApiError(payload, res.status, res.headers.get('Retry-After')),
        );
        return;
      }

      const qaResult = payload as ContractQaResponse;
      const entryId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      setHistory((prev) => [
        {
          id: entryId,
          question: trimmed,
          response: qaResult,
          askedAt: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
        ...prev,
      ]);

      if (qaResult.citations[0]) {
        setExpandedCitationKey(`${entryId}:${qaResult.citations[0].chunkId}`);
      }
      setQuestion('');
    } catch {
      setError('Network error while querying contract intelligence.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitQuestion(question);
  }

  return (
    <section className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-emerald-400">
            <MessageSquareText className="h-3.5 w-3.5" />
            Grounded Contract Q&amp;A (pgvector RAG)
          </div>
          <h2 className="mt-1 font-serif text-2xl font-normal text-white">
            Ask this contract anything
          </h2>
          <p className="mt-0.5 text-xs text-emerald-100/70">
            Answers are strictly grounded in tenant-isolated pgvector excerpts
            with exact page citations.
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 self-start rounded-lg border px-2.5 py-1 font-mono text-[11px] sm:self-auto ${
            isReady
              ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
              : 'border-amber-400/30 bg-amber-500/10 text-amber-300'
          }`}
        >
          {isReady ? (
            <>
              <Sparkles className="h-3 w-3" />
              Vector Index Ready
            </>
          ) : (
            <>
              <Clock className="h-3 w-3" />
              Unavailable ({documentStatus})
            </>
          )}
        </span>
      </div>

      {/* Disabled notice while not READY */}
      {!isReady && (
        <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-emerald-900 bg-[#0c1814] px-4 py-3 text-xs text-emerald-200/75">
          <Clock className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            Grounded Q&amp;A activates automatically once ingestion finishes and
            this document reaches <strong>READY</strong> status.
          </span>
        </div>
      )}

      {/* Starter Prompt Chips */}
      <div className="mt-5 flex flex-wrap gap-2">
        {STARTER_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={!isReady || submitting}
            onClick={() => void submitQuestion(prompt)}
            className="rounded-xl border border-emerald-900/90 bg-[#0c1814] px-3 py-1.5 text-left text-xs text-emerald-200/85 transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Question Input Form */}
      <form onSubmit={handleFormSubmit} className="mt-4">
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={!isReady || submitting}
            minLength={3}
            maxLength={1000}
            placeholder={
              isReady
                ? 'Ask about renewal notice windows, liability caps, payment terms...'
                : 'Waiting for document vector index...'
            }
            className="flex-1 rounded-xl border border-emerald-900 bg-[#0c1814] px-4 py-3 text-sm text-white placeholder:text-emerald-200/35 focus:border-emerald-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!isReady || submitting || question.trim().length < 3}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-xs font-semibold text-[#061812] transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Searching...
              </>
            ) : (
              <>
                <Send className="h-3.5 w-3.5" />
                Ask Contract
              </>
            )}
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-emerald-200/45">
          <span>Prompt-injection guarded · Tenant RLS enforced</span>
          <span>{question.length} / 1000</span>
        </div>
      </form>

      {error && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Grounded Answer History */}
      {history.length > 0 && (
        <div className="mt-6 space-y-4">
          {history.map((entry) => (
            <article
              key={entry.id}
              className="rounded-2xl border border-emerald-900/90 bg-[#0c1814] p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-emerald-950 pb-3">
                <div className="flex items-start gap-2 text-sm font-semibold text-white">
                  <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{entry.question}</span>
                </div>

                <div className="flex shrink-0 items-center gap-2 font-mono text-[10px]">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-semibold ${
                      entry.response.grounded
                        ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
                        : 'border-amber-400/35 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    {entry.response.grounded ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" />
                        Grounded
                      </>
                    ) : (
                      'Not Found'
                    )}
                  </span>
                  <span className="rounded-md border border-emerald-900 bg-[#12231d] px-2 py-0.5 uppercase text-emerald-200/75">
                    {entry.response.mode}
                  </span>
                  <span className="text-emerald-200/45">{entry.askedAt}</span>
                </div>
              </div>

              <p className="mt-3.5 text-sm leading-relaxed text-emerald-50/90">
                {entry.response.answer}
              </p>

              {/* Clickable / Expandable Page Citations */}
              {entry.response.citations.length > 0 && (
                <div className="mt-4 border-t border-emerald-950 pt-3.5">
                  <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-emerald-400/90">
                    <BookOpen className="h-3 w-3" />
                    Page Citations ({entry.response.citations.length})
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {entry.response.citations.map((citation) => {
                      const key = `${entry.id}:${citation.chunkId}`;
                      const isOpen = expandedCitationKey === key;
                      const matchPct = Math.round(citation.similarity * 100);

                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            setExpandedCitationKey(isOpen ? null : key)
                          }
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                            isOpen
                              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                              : 'border-emerald-900 bg-[#12231d] text-emerald-300 hover:border-emerald-700'
                          }`}
                        >
                          <span>Page {citation.pageNumber}</span>
                          <span className="text-emerald-200/55">
                            · {matchPct}%
                          </span>
                          {isOpen ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {entry.response.citations.map((citation) => {
                    const key = `${entry.id}:${citation.chunkId}`;
                    if (expandedCitationKey !== key) return null;

                    return (
                      <div
                        key={`detail-${key}`}
                        className="mt-3 rounded-xl border border-emerald-800/80 bg-[#12231d] p-3.5"
                      >
                        <div className="flex items-center justify-between font-mono text-[10px] text-emerald-300">
                          <span>
                            Page {citation.pageNumber} · Chunk #
                            {citation.chunkIndex}
                          </span>
                          <span>
                            Cosine Similarity: {citation.similarity.toFixed(3)}
                          </span>
                        </div>
                        <blockquote className="mt-2 border-l-2 border-emerald-500/50 pl-3 text-xs leading-relaxed text-emerald-100/85">
                          &ldquo;{citation.excerpt}&rdquo;
                        </blockquote>
                      </div>
                    );
                  })}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}