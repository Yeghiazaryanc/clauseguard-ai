'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { DocumentStatus, OrgRole, RiskLevel } from '@clauseguard/shared';
import type {
  DocumentListItem,
  WorkspaceQuotaSnapshot,
} from '../lib/documents';

interface DashboardWorkspaceProps {
  organizationName: string;
  organizationSlug: string;
  userRole: OrgRole;
  canUpload: boolean;
  initialDocuments: DocumentListItem[];
  initialQuota: WorkspaceQuotaSnapshot;
}

type StatusFilter = 'ALL' | 'READY' | 'PROCESSING' | 'FAILED';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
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
      return 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300';
    case 'QUEUED':
      return 'border-sky-400/30 bg-sky-500/15 text-sky-300';
    case 'PROCESSING':
      return 'border-amber-400/30 bg-amber-500/15 text-amber-300';
    case 'PENDING_UPLOAD':
      return 'border-stone-500/40 bg-stone-500/15 text-stone-300';
    case 'FAILED':
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
  }
}

function riskBadgeStyle(level: RiskLevel | null): string {
  switch (level) {
    case 'HIGH':
      return 'border-rose-500/35 bg-rose-500/15 text-rose-300';
    case 'MEDIUM':
      return 'border-amber-400/35 bg-amber-500/15 text-amber-300';
    case 'LOW':
      return 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300';
    default:
      return 'border-emerald-900 bg-[#0c1814] text-emerald-200/50';
  }
}

function matchesStatusFilter(
  status: DocumentStatus,
  filter: StatusFilter,
): boolean {
  switch (filter) {
    case 'ALL':
      return true;
    case 'READY':
      return status === 'READY';
    case 'PROCESSING':
      return (
        status === 'QUEUED' ||
        status === 'PROCESSING' ||
        status === 'PENDING_UPLOAD'
      );
    case 'FAILED':
      return status === 'FAILED';
  }
}

export function DashboardWorkspace({
  organizationName,
  organizationSlug,
  userRole,
  canUpload,
  initialDocuments,
  initialQuota,
}: DashboardWorkspaceProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [documents, setDocuments] =
    useState<DocumentListItem[]>(initialDocuments);
  const [quota, setQuota] = useState<WorkspaceQuotaSnapshot>(initialQuota);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(
    initialDocuments[0]?.id ?? null,
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadPhase, setUploadPhase] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const highRiskCount = documents.filter((d) => d.riskLevel === 'HIGH').length;
  const readyCount = documents.filter((d) => d.status === 'READY').length;
  const processingCount = documents.filter((d) =>
    matchesStatusFilter(d.status, 'PROCESSING'),
  ).length;
  const failedCount = documents.filter((d) => d.status === 'FAILED').length;

  const filteredDocuments = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      if (!matchesStatusFilter(doc.status, statusFilter)) {
        return false;
      }
      if (
        normalizedSearch.length > 0 &&
        !doc.title.toLowerCase().includes(normalizedSearch)
      ) {
        return false;
      }
      return true;
    });
  }, [documents, searchQuery, statusFilter]);

  async function refreshWorkspace() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/documents', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        documents: DocumentListItem[];
        quota: WorkspaceQuotaSnapshot;
      };
      setDocuments(data.documents);
      setQuota(data.quota);
      router.refresh();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleQuickDelete(docId: string, title: string) {
    setUploadError(null);
    setUploadSuccess(null);
    setDeletingDocId(docId);

    try {
      const res = await fetch(`/api/documents/${docId}`, {
        method: 'DELETE',
      });
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        setUploadError(
          extractApiError(data, `Could not delete "${title}".`),
        );
        return;
      }

      if (expandedDocId === docId) {
        setExpandedDocId(null);
      }
      setConfirmDeleteId(null);
      setUploadSuccess(`Deleted "${title}" and updated workspace quota.`);
      await refreshWorkspace();
    } catch {
      setUploadError('Unexpected network error while deleting contract.');
    } finally {
      setDeletingDocId(null);
    }
  }

  async function handleFileUpload(file: File) {
    setUploadError(null);
    setUploadSuccess(null);

    if (
      file.type !== 'application/pdf' &&
      !file.name.toLowerCase().endsWith('.pdf')
    ) {
      setUploadError('Only PDF documents (.pdf) are supported.');
      return;
    }

    if (file.size <= 0) {
      setUploadError('Selected PDF file is empty.');
      return;
    }

    if (file.size > quota.maxFileSizeBytes) {
      setUploadError(
        `File exceeds the ${formatBytes(quota.maxFileSizeBytes)} limit for this session.`,
      );
      return;
    }

    try {
      setUploadPhase('Reserving quota & signing S3 upload...');
      const presignRes = await fetch('/api/documents/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          mimeType: 'application/pdf',
          sizeBytes: file.size,
        }),
      });
      const presignData: unknown = await presignRes.json().catch(() => null);
      if (!presignRes.ok) {
        setUploadError(
          extractApiError(presignData, 'Failed to initialize upload.'),
        );
        return;
      }

      const { documentId, uploadUrl } = presignData as {
        documentId: string;
        uploadUrl: string;
      };

      setUploadPhase('Uploading PDF directly to encrypted S3 vault...');
      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body: file,
      });

      if (!putRes.ok) {
        setUploadError(
          `Direct storage upload failed (HTTP ${putRes.status}). Please retry.`,
        );
        return;
      }

      setUploadPhase('Verifying object integrity & queueing worker...');
      const confirmRes = await fetch(`/api/documents/${documentId}/confirm`, {
        method: 'POST',
      });
      const confirmData: unknown = await confirmRes.json().catch(() => null);
      if (!confirmRes.ok) {
        setUploadError(
          extractApiError(confirmData, 'Upload confirmation failed.'),
        );
        return;
      }

      setUploadSuccess(
        `"${file.name}" uploaded and queued for AI contract analysis.`,
      );
      await refreshWorkspace();
      router.push(`/documents/${documentId}`);
    } catch {
      setUploadError('Unexpected network error during upload.');
    } finally {
      setUploadPhase(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  function onFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      void handleFileUpload(file);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (!canUpload || uploadPhase !== null) return;
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void handleFileUpload(file);
    }
  }

  const filterPills: ReadonlyArray<{
    id: StatusFilter;
    label: string;
    count: number;
  }> = [
    { id: 'ALL', label: 'All', count: documents.length },
    { id: 'READY', label: 'Ready', count: readyCount },
    { id: 'PROCESSING', label: 'Processing', count: processingCount },
    { id: 'FAILED', label: 'Failed', count: failedCount },
  ];

  return (
    <div className="space-y-7">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-emerald-400">
            <Lock className="h-3.5 w-3.5" />
            PostgreSQL RLS Active · {organizationSlug}
          </div>
          <h1 className="mt-1.5 font-serif text-3xl font-normal tracking-tight text-white">
            {organizationName}
          </h1>
          <p className="mt-1 text-sm text-emerald-100/70">
            Inspect extracted contract risks or upload new PDF agreements for
            asynchronous ingestion.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshWorkspace()}
          disabled={refreshing}
          className="inline-flex items-center gap-2 self-start rounded-xl border border-emerald-900 bg-[#12231d] px-3.5 py-2 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-700 hover:text-white disabled:opacity-60 sm:self-auto"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
          />
          Refresh Vault
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-4">
          <div className="font-mono text-[11px] uppercase tracking-wider text-emerald-200/60">
            Contracts in Vault
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-serif text-3xl text-white">
              {documents.length}
            </span>
            <span className="font-mono text-[11px] text-emerald-300">
              {readyCount} ready
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-4">
          <div className="font-mono text-[11px] uppercase tracking-wider text-emerald-200/60">
            High-Risk Flagged
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-serif text-3xl text-rose-300">
              {highRiskCount}
            </span>
            <span className="font-mono text-[11px] text-rose-300/80">
              Requires review
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-4">
          <div className="font-mono text-[11px] uppercase tracking-wider text-emerald-200/60">
            {quota.isDemoUser ? 'Demo Live Uploads' : 'Org Upload Quota'}
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-serif text-3xl text-white">
              {quota.isDemoUser
                ? `${quota.demoUploadsUsed ?? 0} / ${quota.demoUploadsLimit ?? 2}`
                : `${quota.docQuotaUsed} / ${quota.docQuotaLimit}`}
            </span>
            <span className="font-mono text-[11px] text-emerald-300">
              {quota.plan}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-4">
          <div className="font-mono text-[11px] uppercase tracking-wider text-emerald-200/60">
            Max PDF Size
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-serif text-3xl text-white">
              {formatBytes(quota.maxFileSizeBytes)}
            </span>
            <span className="font-mono text-[11px] text-emerald-200/65">
              Role: {userRole}
            </span>
          </div>
        </div>
      </div>

      {/* Direct-to-S3 PDF Upload Dropzone */}
      <section className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-5">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (canUpload) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          className={`flex flex-col items-center justify-between gap-4 rounded-xl border border-dashed p-6 transition-colors sm:flex-row ${
            isDragging
              ? 'border-emerald-400 bg-emerald-500/10'
              : 'border-emerald-800 bg-[#0c1814]/80'
          }`}
        >
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              {uploadPhase ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Upload className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                {uploadPhase
                  ? uploadPhase
                  : 'Upload Contract PDF (Direct-to-S3 Presigned PUT)'}
              </h2>
              <p className="mt-0.5 text-xs text-emerald-100/65">
                {canUpload
                  ? `Drop a .pdf file here or select from disk. Max ${formatBytes(quota.maxFileSizeBytes)} · Atomic quota enforced.`
                  : 'Your current VIEWER role has read-only workspace permissions.'}
              </p>
            </div>
          </div>

          <div className="shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={onFileInputChange}
              disabled={!canUpload || uploadPhase !== null}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={!canUpload || uploadPhase !== null}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-[#061812] transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              Select PDF
            </button>
          </div>
        </div>

        {uploadError && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{uploadError}</span>
          </div>
        )}

        {uploadSuccess && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>{uploadSuccess}</span>
          </div>
        )}
      </section>

      {/* Search & Status Filters + Documents Vault List */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-2 text-sm font-semibold uppercase tracking-wider text-emerald-200/80">
              Organization Contracts ({filteredDocuments.length})
            </h2>
            {filterPills.map((pill) => {
              const active = statusFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 font-mono text-[11px] transition-colors ${
                    active
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                      : 'border-emerald-900 bg-[#12231d] text-emerald-200/70 hover:border-emerald-700 hover:text-white'
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="text-emerald-300/80">{pill.count}</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-emerald-400/60" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search contracts by filename..."
              className="w-full rounded-xl border border-emerald-900 bg-[#12231d] py-2 pl-9 pr-8 text-xs text-white placeholder:text-emerald-200/40 focus:border-emerald-500 focus:outline-none"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-emerald-300/60 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {documents.length === 0 ? (
          <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-10 text-center">
            <FileText className="mx-auto h-8 w-8 text-emerald-400/50" />
            <p className="mt-3 text-sm font-medium text-white">
              No contracts uploaded yet
            </p>
            <p className="mt-1 text-xs text-emerald-100/60">
              Upload your first PDF agreement above to trigger asynchronous risk
              extraction.
            </p>
          </div>
        ) : filteredDocuments.length === 0 ? (
          <div className="rounded-2xl border border-emerald-900/80 bg-[#12231d] p-8 text-center">
            <Search className="mx-auto h-6 w-6 text-emerald-400/50" />
            <p className="mt-2.5 text-sm font-medium text-white">
              No matching contracts
            </p>
            <p className="mt-1 text-xs text-emerald-100/60">
              Try clearing your filename search or switching the status filter.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredDocuments.map((doc) => {
              const isExpanded = expandedDocId === doc.id;
              const isConfirming = confirmDeleteId === doc.id;
              const isDeleting = deletingDocId === doc.id;

              return (
                <div
                  key={doc.id}
                  className="overflow-hidden rounded-2xl border border-emerald-900/80 bg-[#12231d] transition-colors hover:border-emerald-700/80"
                >
                  <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0c1814] text-emerald-400 ring-1 ring-emerald-900">
                        <FileText className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="truncate text-sm font-semibold text-white transition-colors hover:text-emerald-300"
                          >
                            {doc.title}
                          </Link>
                          {doc.isSeeded && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                              <Sparkles className="h-2.5 w-2.5" />
                              Sample
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-emerald-200/55">
                          <span>{formatBytes(doc.fileSizeBytes)}</span>
                          {doc.pageCount !== null && (
                            <span>{doc.pageCount} pages</span>
                          )}
                          <span>Added {formatDate(doc.createdAt)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${statusBadgeStyle(doc.status)}`}
                      >
                        {doc.status}
                      </span>

                      {doc.riskLevel && doc.riskScore !== null ? (
                        <span
                          className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${riskBadgeStyle(doc.riskLevel)}`}
                        >
                          RISK {doc.riskScore} · {doc.riskLevel}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-900 bg-[#0c1814] px-2 py-0.5 font-mono text-[10px] text-emerald-200/60">
                          <Clock className="h-3 w-3" />
                          {doc.status === 'FAILED'
                            ? 'Action Needed'
                            : 'Awaiting Worker'}
                        </span>
                      )}

                      <Link
                        href={`/documents/${doc.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 hover:text-white"
                      >
                        Open
                        <ArrowUpRight className="h-3 w-3" />
                      </Link>

                      {canUpload && !doc.isSeeded && (
                        isConfirming ? (
                          <div className="inline-flex items-center gap-1 rounded-lg border border-rose-500/45 bg-rose-500/15 px-2 py-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                void handleQuickDelete(doc.id, doc.title)
                              }
                              disabled={isDeleting}
                              className="text-[11px] font-semibold text-rose-200 hover:text-white disabled:opacity-60"
                            >
                              {isDeleting ? '...' : 'Confirm'}
                            </button>
                            <span className="text-rose-400/50">/</span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={isDeleting}
                              className="text-[11px] text-rose-200/75 hover:text-white"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Delete ${doc.title}`}
                            title="Delete contract"
                            onClick={() => setConfirmDeleteId(doc.id)}
                            className="rounded-lg border border-emerald-900 bg-[#0c1814] p-1.5 text-rose-300/70 transition-colors hover:border-rose-500/45 hover:bg-rose-500/10 hover:text-rose-200"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        aria-label="Toggle quick preview"
                        onClick={() =>
                          setExpandedDocId(isExpanded ? null : doc.id)
                        }
                        className="rounded-lg border border-emerald-900 bg-[#0c1814] p-1.5 text-emerald-300/80 transition-colors hover:border-emerald-700 hover:text-white"
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-emerald-900/70 bg-[#0c1814]/70 p-5">
                      {doc.extraction ? (
                        <div className="space-y-5">
                          <div>
                            <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-400">
                              Executive Summary
                            </div>
                            <p className="mt-1.5 text-sm leading-relaxed text-emerald-50/90">
                              {doc.extraction.summary}
                            </p>
                          </div>

                          <div className="grid gap-4 md:grid-cols-2">
                            <div className="rounded-xl border border-emerald-900/70 bg-[#12231d]/70 p-3.5">
                              <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                                Parties &amp; Payment Terms
                              </div>
                              <ul className="mt-2 space-y-1 text-xs text-emerald-100/80">
                                {doc.extraction.parties.map((party) => (
                                  <li key={party}>• {party}</li>
                                ))}
                              </ul>
                              {doc.extraction.paymentTerms && (
                                <p className="mt-2.5 border-t border-emerald-900/70 pt-2 text-xs text-emerald-200/75">
                                  <strong className="text-white">
                                    Payment:
                                  </strong>{' '}
                                  {doc.extraction.paymentTerms}
                                </p>
                              )}
                            </div>

                            <div className="rounded-xl border border-emerald-900/70 bg-[#12231d]/70 p-3.5">
                              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                                <Calendar className="h-3 w-3" />
                                Key Dates
                              </div>
                              <ul className="mt-2 space-y-1.5 text-xs">
                                {doc.extraction.keyDates.map((kd) => (
                                  <li
                                    key={`${kd.label}-${kd.date}`}
                                    className="flex items-center justify-between gap-2 text-emerald-100/80"
                                  >
                                    <span>{kd.label}</span>
                                    <span className="font-mono text-[11px] text-emerald-300">
                                      {kd.date} (p.{kd.pageNumber})
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          </div>

                          <div>
                            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-rose-300">
                              <ShieldAlert className="h-3.5 w-3.5" />
                              Extracted Red Flags (
                              {doc.extraction.redFlags.length})
                            </div>
                            <div className="mt-2.5 grid gap-3 md:grid-cols-2">
                              {doc.extraction.redFlags.map((flag) => (
                                <div
                                  key={`${flag.title}-${flag.pageNumber}`}
                                  className="rounded-xl border border-emerald-900/80 bg-[#12231d] p-3.5"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                      {flag.title}
                                    </div>
                                    <span
                                      className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${riskBadgeStyle(flag.severity)}`}
                                    >
                                      {flag.severity} · p.{flag.pageNumber}
                                    </span>
                                  </div>
                                  <blockquote className="mt-2 border-l-2 border-emerald-500/40 pl-2.5 text-[11px] italic text-emerald-100/70">
                                    &ldquo;{flag.quote}&rdquo;
                                  </blockquote>
                                  <p className="mt-2 text-xs leading-snug text-emerald-100/80">
                                    {flag.explanation}
                                  </p>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3 text-xs text-emerald-200/75">
                          <div className="flex items-center gap-2.5">
                            <Clock className="h-4 w-4 text-sky-400" />
                            <span>
                              Status is <strong>{doc.status}</strong>. Open the
                              analysis page to follow live worker progress.
                            </span>
                          </div>
                          <Link
                            href={`/documents/${doc.id}`}
                            className="shrink-0 font-mono text-emerald-300 hover:underline"
                          >
                            View Status →
                          </Link>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
