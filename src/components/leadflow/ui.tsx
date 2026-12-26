"use client";

import React from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Inbox,
  X,
} from "lucide-react";

import {
  formatLeadStageLabel,
  isCapiEligibleStage,
  LEAD_STAGE_LIST,
  LEAD_STAGE_META_MAP,
  type LeadStageValue,
  resolveDisplayLeadStage,
  stageToMacroStatus,
} from "@/lib/lead-stage";

export type LeadStatusValue = "RAW" | "QUALIFIED" | "DISQUALIFIED" | "CONVERTED";
export type SyncStatusValue = "PENDING" | "SYNCED" | "FAILED" | "SKIPPED";
export {
  formatLeadStageLabel,
  isCapiEligibleStage,
  LEAD_STAGE_LIST,
  LEAD_STAGE_META_MAP,
  resolveDisplayLeadStage,
  stageToMacroStatus,
};
export type { LeadStageValue };

export function LeadFlowMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="10" fill="#D97D16" />
      <path
        d="M10 12.5H20.5C22.9853 12.5 25 14.5147 25 17V17.5"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M21.5 14.5L25 18L28.5 14.5"
        stroke="#FFF5E8"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10 23.5H17.5C19.433 23.5 21 21.933 21 20"
        stroke="#FFF5E8"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="10" cy="12.5" r="2.2" fill="#FFFFFF" />
      <circle cx="10" cy="23.5" r="2.2" fill="#FFF5E8" />
      <circle cx="25" cy="23.5" r="2.5" fill="#FFFFFF" />
    </svg>
  );
}

export function GuruPunvaaniiLotusMark({ className = "h-9 w-12" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 42"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Left side: 3 charcoal-outlined lotus petals */}
      <path
        d="M30.5 34 C25.5 27 25.5 14 30.5 5.5 C26.8 11.5 23.8 17.5 22.8 24.2"
        stroke="#2E3133"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M29.2 33.5 C22.5 27.5 15.5 20.5 12.2 13.5 C19.5 14.5 25.8 19.8 29.2 27.5"
        stroke="#2E3133"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M30 35.5 C19.5 35.5 10.5 31.8 5.8 26 C13.2 22.5 22.8 24.8 30 33.5"
        fill="#FFFFFF"
        stroke="#2E3133"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Right side: 3 solid amber lotus petals */}
      <path
        d="M33.5 5.5 C39.5 13 40.5 24 33.5 34 Z"
        fill="#D97D16"
      />
      <path
        d="M34.5 29 C37.8 20.2 44.2 14.8 51.8 13.5 C48.5 21 41.8 27.5 34.5 32.5 Z"
        fill="#D97D16"
      />
      <path
        d="M34 34.2 C41.2 25 50.8 22.5 58.2 26 C53.5 32 44.5 35.5 34 35.5 Z"
        fill="#D97D16"
      />
    </svg>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[28px] font-bold leading-tight tracking-tight text-[#2E3133] sm:text-[30px]">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-sm text-[#666A6E]">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function SectionCard({
  title,
  subtitle,
  right,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-[0_1px_2px_rgba(46,49,51,0.04)] ${className}`}
    >
      {(title || right) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && (
              <h2 className="text-base font-semibold text-[#2E3133]">{title}</h2>
            )}
            {subtitle && (
              <p className="mt-0.5 text-xs text-[#666A6E]">{subtitle}</p>
            )}
          </div>
          {right && <div>{right}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function ExceptionBanner({
  errorQueueCount,
  erpFailedCount,
  capiFailedCount,
  onViewDetailsHref = "/error-queue",
}: {
  errorQueueCount: number;
  erpFailedCount: number;
  capiFailedCount: number;
  onViewDetailsHref?: string;
}) {
  const hasIssues = errorQueueCount > 0 || erpFailedCount > 0 || capiFailedCount > 0;
  if (!hasIssues) return null;

  const parts: string[] = [];
  if (errorQueueCount > 0) parts.push(`${errorQueueCount} in error queue`);
  if (erpFailedCount > 0) parts.push(`${erpFailedCount} ERP sync failed`);
  if (capiFailedCount > 0) parts.push(`${capiFailedCount} Meta CAPI failed`);

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#2E3133]"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-[#E11D48] ring-1 ring-[#FECDD3]">
          <AlertTriangle className="h-4 w-4" />
        </span>
        <div>
          <span className="font-semibold text-[#E11D48]">
            Attention required:{" "}
          </span>
          <span className="text-[13px] font-medium text-[#2E3133]">
            {parts.join(" • ")}
          </span>
        </div>
      </div>
      <Link
        href={onViewDetailsHref}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#FDA4AF] bg-white px-3 py-1.5 text-xs font-semibold text-[#E11D48] transition-colors hover:bg-[#FFF1F2] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D97D16]"
      >
        View sync details
      </Link>
    </div>
  );
}

export function SyncStatusBadge({
  status,
  inDlq,
  error,
}: {
  status: SyncStatusValue;
  inDlq?: boolean;
  error?: string | null;
}) {
  const styles: Record<SyncStatusValue, string> = {
    SYNCED: "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]",
    FAILED: "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]",
    PENDING: "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]",
    SKIPPED: "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]",
  };

  return (
    <span
      title={error ?? undefined}
      className={`inline-flex whitespace-nowrap items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${styles[status]}`}
    >
      {status === "SYNCED" ? (
        <CheckCircle2 className="h-3 w-3" />
      ) : status === "FAILED" ? (
        <AlertCircle className="h-3 w-3" />
      ) : status === "SKIPPED" ? (
        <X className="h-3 w-3" />
      ) : (
        <Clock className="h-3 w-3" />
      )}
      {status}
      {inDlq ? " (DLQ)" : ""}
    </span>
  );
}

export function formatLeadStatusLabel(status: LeadStatusValue): string {
  return status === "RAW" ? "In Progress" : status;
}

export function LeadStatusBadge({
  status,
  leadStage,
  erpStatus,
  erpLeadStage,
  erpAnalysisParam,
}: {
  status: LeadStatusValue;
  leadStage?: string | null;
  erpStatus?: string | null;
  erpLeadStage?: string | null;
  erpAnalysisParam?: string | null;
}) {
  const stage = resolveDisplayLeadStage({
    status,
    leadStage,
    erpStatus,
    erpLeadStage,
    erpAnalysisParam,
  });
  const meta = LEAD_STAGE_META_MAP[stage];

  return (
    <span
      className={`inline-flex whitespace-nowrap items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
    >
      {meta.label}
    </span>
  );
}

export function SkeletonBlock({ className = "h-24 w-full" }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-xl border border-[#E5E0D5] bg-[#F4EFE4] ${className}`}
      aria-hidden="true"
    />
  );
}

export function KpiGridSkeleton({ count = 4 }: { count?: number }) {
  const colsClass =
    count === 5
      ? "grid-cols-2 gap-4 lg:grid-cols-5"
      : count === 3
        ? "grid-cols-1 gap-4 sm:grid-cols-3"
        : "grid-cols-2 gap-4 lg:grid-cols-4";
  return (
    <div className={`grid ${colsClass}`} aria-hidden="true">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="animate-pulse rounded-xl border border-[#E5E0D5] bg-white p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="h-3 w-24 rounded bg-[#EFE9DA]" />
            <div className="h-4 w-4 rounded bg-[#EFE9DA]" />
          </div>
          <div className="h-7 w-20 rounded bg-[#E9E1CF]" />
          <div className="h-2.5 w-32 rounded bg-[#F4EFE4]" />
        </div>
      ))}
    </div>
  );
}

export function DonutGridSkeleton({ count = 2 }: { count?: number }) {
  return (
    <div className="grid gap-5 lg:grid-cols-2" aria-hidden="true">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="animate-pulse rounded-xl border border-[#E5E0D5] bg-white p-5 space-y-4"
        >
          <div className="space-y-1.5">
            <div className="h-4 w-44 rounded bg-[#EFE9DA]" />
            <div className="h-3 w-64 rounded bg-[#F4EFE4]" />
          </div>
          <div className="flex items-center gap-6 py-2">
            <div className="h-36 w-36 shrink-0 rounded-full border-[14px] border-[#EFE9DA] bg-[#FAF8F3]" />
            <div className="flex-1 space-y-2.5">
              <div className="h-3 w-full rounded bg-[#EFE9DA]" />
              <div className="h-3 w-5/6 rounded bg-[#F4EFE4]" />
              <div className="h-3 w-4/6 rounded bg-[#EFE9DA]" />
              <div className="h-3 w-3/4 rounded bg-[#F4EFE4]" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({
  rows = 6,
  cols = 6,
  withHeader = true,
}: {
  rows?: number;
  cols?: number;
  withHeader?: boolean;
}) {
  return (
    <div
      className="animate-pulse overflow-hidden rounded-xl border border-[#E5E0D5] bg-white"
      aria-hidden="true"
    >
      {withHeader && (
        <div className="flex items-center justify-between border-b border-[#E5E0D5] bg-[#FAF8F3] px-4 py-3">
          <div className="h-3.5 w-48 rounded bg-[#E9E1CF]" />
          <div className="h-3 w-20 rounded bg-[#EFE9DA]" />
        </div>
      )}
      <div className="divide-y divide-[#E5E0D5]">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="grid gap-3 px-4 py-3.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {Array.from({ length: cols }).map((__, cIdx) => (
              <div key={cIdx} className="space-y-1.5">
                <div
                  className={`h-3 rounded ${
                    cIdx === 0 ? "w-5/6 bg-[#E9E1CF]" : "w-3/4 bg-[#EFE9DA]"
                  }`}
                />
                {cIdx < 2 && <div className="h-2.5 w-1/2 rounded bg-[#F4EFE4]" />}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function CampaignCardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-3" aria-hidden="true">
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="animate-pulse rounded-xl border border-[#E5E0D5] bg-white p-4 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="min-w-[260px] flex-1 space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="h-6 w-16 rounded-md bg-[#EFE9DA]" />
              <div className="h-5 w-20 rounded-full bg-[#E9E1CF]" />
              <div className="h-5 w-36 rounded-full bg-[#F4EFE4]" />
            </div>
            <div className="h-4 w-64 rounded bg-[#E9E1CF]" />
            <div className="flex gap-2">
              <div className="h-5 w-24 rounded bg-[#F4EFE4]" />
              <div className="h-5 w-28 rounded bg-[#F4EFE4]" />
              <div className="h-5 w-32 rounded bg-[#EFE9DA]" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4 sm:grid-cols-6 shrink-0">
            {Array.from({ length: 6 }).map((__, mIdx) => (
              <div key={mIdx} className="space-y-1.5 text-right">
                <div className="ml-auto h-2.5 w-10 rounded bg-[#F4EFE4]" />
                <div className="ml-auto h-4 w-12 rounded bg-[#E9E1CF]" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E5E0D5] bg-[#FAF8F3] px-6 py-10 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E0D5] bg-white text-[#666A6E]">
        <Inbox className="h-5 w-5" />
      </div>
      <div className="mt-3 text-sm font-semibold text-[#2E3133]">{title}</div>
      {description && (
        <p className="mt-1 max-w-md text-xs text-[#666A6E]">{description}</p>
      )}
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#2E3133] transition-colors hover:border-[#D97D16] hover:bg-[#FFF5E8] hover:text-[#B8660C]"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function formatRate(numerator: number, denominator: number): string {
  if (!denominator || denominator <= 0) return "—";
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}
