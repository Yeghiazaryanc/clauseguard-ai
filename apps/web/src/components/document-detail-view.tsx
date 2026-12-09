'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { DocumentStatus, RiskLevel } from '@clauseguard/shared';
import type { DocumentExtractionPreview } from '@/lib/documents';
import { DocumentQaPanel } from './document-qa-panel';

export interface DocumentDetailItem {
  id: string;
  title: string;
  fileSizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  riskScore: number | null;
  riskLevel: RiskLevel | null;
  isSeeded: boolean;
  errorMessage: string | null;
  chunkCount: number;
  createdAt: string;
  updatedAt: string;
  extraction: DocumentExtractionPreview | null;
}

interface DocumentDetailViewProps {
  initialDocument: DocumentDetailItem;
  organizationName: string;
  canRetry: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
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

function statusBadgeStyle(status: DocumentStatus): string {
  switch (status) {
    case 'READY':
      return 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300';
    case 'QUEUED':
      return 'border-sky-400/35 bg-sky-500/15 text-sky-300';
    case 'PROCESSING':
      return 'border-amber-400/35 bg-amber-500/15 text-amber-300';
    case 'PENDING_UPLOAD':
      return 'border-stone-500/40 bg-stone-500/15 text-stone-300';
    case 'FAILED':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
  }
}

function riskBadgeStyle(level: RiskLevel | null): string {
  switch (level) {
    case 'HIGH':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
    case 'MEDIUM':
      return 'border-amber-400/40 bg-amber-500/15 text-amber-300';
    case 'LOW':
      return 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300';
    default:
      return 'border-emerald-900 bg-[#0c1814] text-emerald-200/60';
  }
}

function riskBarColor(level: RiskLevel | null): string {
  switch (level) {
    case 'HIGH':
      return 'bg-rose-500';
    case 'MEDIUM':
      return 'bg-amber-400';
    case 'LOW':
      return 'bg-emerald-400';
    default:
      return 'bg-emerald-700';
  }
}

export function DocumentDetailView({
  initialDocument,
  organizationName,
  canRetry,
}: DocumentDetailViewProps) {
  const router = useRouter();
  const [doc, setDoc] = useState<DocumentDetailItem>(initialDocument);
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [exportingMd, setExportingMd] = useState(false);
  const [openingPdf, setOpeningPdf] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isInFlight = doc.status === 'QUEUED' || doc.status === 'PROCESSING';
  const canExportMarkdown =
    canRetry && doc.status === 'READY' && doc.extraction !== null;
  const canViewPdf = canRetry && !doc.isSeeded && doc.status !== 'PENDING_UPLOAD';
  const canDeleteDoc = canRetry && !doc.isSeeded;

  async function fetchLatest() {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/documents/${doc.id}`, {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as { document: DocumentDetailItem };
      setDoc(data.document);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (!isInFlight) return;

    const timer = setInterval(() => {
      void fetchLatest();
    }, 2500);

    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isInFlight, doc.id]);

  async function handleRetry() {
    setActionError(null);
    setRetrying(true);
    try {
      const res = await fetch(`/api/documents/${doc.id}`, {
        method: 'POST',
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setActionError(
          extractApiError(data, 'Could not re-queue document for analysis.'),
        );
        return;
      }
      await fetchLatest();
    } catch {
      setActionError('Network error while re-queueing analysis.');
    } finally {
      setRetrying(false);
    }
  }

  async function handleExportMarkdown() {
    if (!canExportMarkdown || exportingMd) return;
    setActionError(null);
    setExportingMd(true);
    try {
      const res = await fetch(
        `/api/documents/${doc.id}/export?format=markdown`,
        { cache: 'no-store' },
      );
      if (!res.ok) {
        const data: unknown = await res.json().catch(() => null);
        setActionError(
          extractApiError(data, 'Could not export Markdown risk report.'),
        );
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const filenameMatch = disposition.match(/filename="([^"]+)"/);
      const filename = filenameMatch?.[1] ?? 'contract-risk-report.md';

      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      setActionError('Network error while exporting risk report.');
    } finally {
      setExportingMd(false);
    }
  }

  async function handleViewPdf() {
    if (!canViewPdf || openingPdf) return;
    setActionError(null);
    setOpeningPdf(true);
    try {
      const res = await fetch(`/api/documents/${doc.id}/export?format=pdf`, {
        cache: 'no-store',
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setActionError(
          extractApiError(data, 'Original PDF preview is unavailable.'),
        );
        return;
      }

      const downloadUrl = (data as { downloadUrl?: string }).downloadUrl;
      if (downloadUrl) {
        window.open(downloadUrl, '_blank', 'noopener,noreferrer');
      }
    } catch {
      setActionError('Network error while generating PDF preview URL.');
    } finally {
      setOpeningPdf(false);
    }
  }

  async function handleDelete() {
    if (!canDeleteDoc || deleting) return;
    setActionError(null);
    setDeleting(true);
    try {
      const res = await fetch(`/api/documents/${doc.id}`, {
        method: 'DELETE',
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setActionError(
          extractApiError(data, 'Could not delete this document.'),
        );
        setConfirmingDelete(false);
        return;
      }

      router.push('/dashboard');
      router.refresh();
    } catch {
      setActionError('Network error while deleting document.');
      setConfirmingDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-2 rounded-xl border border-emerald-900 bg-[#12231d] px-3.5 py-2 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-700 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Contracts Vault
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportMarkdown()}
            disabled={!canExportMarkdown || exportingMd}
            title={
              canExportMarkdown
                ? 'Download structured Markdown Legal Risk Brief'
                : 'Available once contract analysis is READY'
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
          >
            {exportingMd ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Export Report (.md)
          </button>

          <button
            type="button"
            onClick={() => void handleViewPdf()}
            disabled={!canViewPdf || openingPdf}
            title={
              doc.isSeeded
                ? 'Pre-seeded demo showcase contracts do not store a raw PDF binary'
                : 'Open original PDF via short-lived presigned S3 URL'
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-900 bg-[#12231d] px-3.5 py-2 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
          >
            {openingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ExternalLink className="h-3.5 w-3.5" />
            )}
            View Original PDF
          </button>

          {doc.status === 'FAILED' && canRetry && (
            <button
              type="button"
              onClick={() => void handleRetry()}
              disabled={retrying}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#061812] transition-colors hover:bg-emerald-400 disabled:opacity-60"
            >
              {retrying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              Retry Analysis
            </button>
          )}

          <button
            type="button"
            onClick={() => void fetchLatest()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-900 bg-[#12231d] px-3 py-2 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-700 hover:text-white disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
            />
            Refresh
          </button>

          {confirmingDelete ? (
            <div className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-500/15 px-2.5 py-1.5">
              <span className="font-mono text-[11px] text-rose-200">
                Delete permanently?
              </span>
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={deleting}
                className="rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-rose-400 disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Confirm'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleting}
                className="rounded-lg border border-rose-400/30 px-2 py-1 text-[11px] text-rose-200 hover:text-white"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              disabled={!canDeleteDoc}
              title={
                doc.isSeeded
                  ? 'Protected demo showcase template (cannot be deleted)'
                  : 'Permanently delete contract and release quota slot'
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-900/70 bg-[#12231d] px-3 py-2 text-xs font-medium text-rose-300/85 transition-colors hover:border-rose-500/50 hover:bg-rose-500/10 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {doc.isSeeded ? 'Protected Sample' : 'Delete'}
            </button>
          )}
        </div>
      </div>

      {/* Document Header Card */}
      <section className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0c1814] text-emerald-400 ring-1 ring-emerald-800">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] uppercase tracking-wider text-emerald-400/90">
                  {organizationName}
                </span>
                {doc.isSeeded && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                    <Sparkles className="h-2.5 w-2.5" />
                    Pre-Seeded Sample
                  </span>
                )}
              </div>
              <h1 className="mt-1 font-serif text-2xl font-normal tracking-tight text-white sm:text-3xl">
                {doc.title}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-emerald-200/65">
                <span>{formatBytes(doc.fileSizeBytes)}</span>
                {doc.pageCount !== null && <span>{doc.pageCount} pages</span>}
                <span className="inline-flex items-center gap-1">
                  <Layers className="h-3 w-3 text-emerald-400/75" />
                  {doc.chunkCount} indexed chunks
                </span>
                <span>Updated {formatDateTime(doc.updatedAt)}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span
              className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold ${statusBadgeStyle(doc.status)}`}
            >
              {doc.status}
            </span>
            {doc.riskLevel && doc.riskScore !== null && (
              <span
                className={`rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold ${riskBadgeStyle(doc.riskLevel)}`}
              >
                RISK {doc.riskScore} / 100 · {doc.riskLevel}
              </span>
            )}
          </div>
        </div>
      </section>

      {actionError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Grounded Contract Q&A Panel */}
      <DocumentQaPanel documentId={doc.id} documentStatus={doc.status} />

      {/* Live Processing State */}
      {isInFlight && (
        <section className="rounded-2xl border border-emerald-500/30 bg-[#12231d] p-6">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                {doc.status === 'QUEUED'
                  ? 'Queued for BullMQ Ingestion Worker...'
                  : 'Extracting Clauses, Embeddings & Risk Signals...'}
              </h2>
              <p className="mt-0.5 text-xs text-emerald-100/70">
                This view polls automatically every 2.5 seconds and will display
                the completed contract intelligence report as soon as processing
                finishes.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Failed State */}
      {doc.status === 'FAILED' && (
        <section className="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-6">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <h2 className="text-sm font-semibold text-rose-200">
                Contract Ingestion Failed
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-rose-100/80">
                {doc.errorMessage ??
                  'An unrecoverable error occurred while analyzing this PDF.'}
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Pending Upload State */}
      {doc.status === 'PENDING_UPLOAD' && (
        <section className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-6">
          <div className="flex items-center gap-3 text-xs text-emerald-200/80">
            <Clock className="h-4 w-4 text-amber-400" />
            <span>
              Upload was reserved but not yet confirmed in S3 storage. Unconfirmed
              slots are automatically expired and refunded after 30 minutes.
            </span>
          </div>
        </section>
      )}

      {/* Completed Extraction Report */}
      {doc.extraction && (
        <div className="space-y-6">
          {/* Risk Score + Executive Summary */}
          <div className="grid gap-5 lg:grid-cols-12">
            <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-5 lg:col-span-4">
              <div className="font-mono text-[11px] uppercase tracking-wider text-emerald-300/80">
                Overall Risk Posture
              </div>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="font-serif text-5xl text-white">
                  {doc.riskScore ?? 0}
                </span>
                <span
                  className={`rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${riskBadgeStyle(doc.riskLevel)}`}
                >
                  {doc.riskLevel ?? 'N/A'}
                </span>
              </div>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-[#0c1814]">
                <div
                  className={`h-full rounded-full transition-all ${riskBarColor(doc.riskLevel)}`}
                  style={{ width: `${Math.min(100, doc.riskScore ?? 0)}%` }}
                />
              </div>
              <p className="mt-3 font-mono text-[11px] text-emerald-200/60">
                {doc.extraction.redFlags.length} flagged clause(s) ·{' '}
                {doc.extraction.keyDates.length} key date(s)
              </p>
            </div>

            <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-5 lg:col-span-8">
              <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Executive Summary
              </div>
              <p className="mt-3 text-sm leading-relaxed text-emerald-50/90">
                {doc.extraction.summary}
              </p>
            </div>
          </div>

          {/* Parties, Payment Terms & Key Dates */}
          <div className="grid gap-5 md:grid-cols-2">
            <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-5">
              <div className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-emerald-300">
                <Building2 className="h-3.5 w-3.5" />
                Parties &amp; Payment Terms
              </div>
              <ul className="mt-3 space-y-1.5 text-sm text-emerald-100/85">
                {doc.extraction.parties.map((party) => (
                  <li key={party}>• {party}</li>
                ))}
              </ul>
              <div className="mt-4 border-t border-emerald-900/80 pt-3.5 text-xs text-emerald-200/80">
                <span className="font-mono uppercase tracking-wider text-emerald-400/90">
                  Payment Terms:{' '}
                </span>
                {doc.extraction.paymentTerms ?? 'Not explicitly specified'}
              </div>
            </div>

            <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-5">
              <div className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-emerald-300">
                <Calendar className="h-3.5 w-3.5" />
                Key Dates &amp; Notice Windows
              </div>
              {doc.extraction.keyDates.length === 0 ? (
                <p className="mt-3 text-xs text-emerald-200/60">
                  No explicit effective or renewal dates extracted.
                </p>
              ) : (
                <ul className="mt-3 space-y-2.5 text-xs">
                  {doc.extraction.keyDates.map((kd) => (
                    <li
                      key={`${kd.label}-${kd.date}-${kd.pageNumber}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-emerald-900/70 bg-[#0c1814] px-3.5 py-2.5"
                    >
                      <span className="font-medium text-emerald-100">
                        {kd.label}
                      </span>
                      <span className="font-mono text-emerald-300">
                        {kd.date} · p.{kd.pageNumber}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Red Flags & Extracted Risk Clauses */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-rose-300">
                <ShieldAlert className="h-4 w-4" />
                Extracted Clauses &amp; Red Flags (
                {doc.extraction.redFlags.length})
              </h2>
            </div>

            {doc.extraction.redFlags.length === 0 ? (
              <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-6 text-sm text-emerald-200/80">
                No elevated risk clauses were flagged in this agreement.
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {doc.extraction.redFlags.map((flag, idx) => (
                  <article
                    key={`${flag.title}-${flag.pageNumber}-${idx}`}
                    className="flex flex-col justify-between rounded-2xl border border-emerald-900/80 bg-[#12231d] p-5"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                          {flag.title}
                        </h3>
                        <span
                          className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${riskBadgeStyle(flag.severity)}`}
                        >
                          {flag.severity} · p.{flag.pageNumber}
                        </span>
                      </div>

                      {flag.clauseReference && (
                        <div className="mt-1.5 font-mono text-[11px] text-emerald-400/90">
                          Reference: {flag.clauseReference}
                        </div>
                      )}

                      <blockquote className="mt-3 rounded-lg border-l-2 border-emerald-500/50 bg-[#0c1814] px-3 py-2.5 text-xs italic leading-relaxed text-emerald-100/80">
                        &ldquo;{flag.quote}&rdquo;
                      </blockquote>
                    </div>

                    <p className="mt-3.5 text-xs leading-relaxed text-emerald-100/85">
                      {flag.explanation}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
