"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertOctagon,
  ClipboardList,
  Gauge,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import {
  EmptyState,
  PageHeader,
  SectionCard,
  SkeletonBlock,
  SyncStatusBadge,
  SyncStatusValue,
} from "@/components/leadflow/ui";

export type MonitoringTabId = "sync" | "errors" | "audit";

interface ErrorQueueLead {
  id: string;
  leadgenId: string;
  name: string | null;
  campaignName: string | null;
  status: string;
  erpSyncStatus: SyncStatusValue;
  erpInDlq: boolean;
  erpSyncAttempts?: number;
  erpLastError: string | null;
  capiSyncStatus: SyncStatusValue;
  capiInDlq: boolean;
  capiSyncAttempts?: number;
  capiLastError: string | null;
  createdAt: string;
  updatedAt: string;
}

interface MonitoringPayload {
  webhookLogs: Array<{
    id: string;
    source: string;
    eventType: string;
    leadgenId: string | null;
    pageId: string | null;
    signatureValid: boolean;
    status: string;
    httpStatus: number;
    latencyMs: number | null;
    errorMessage: string | null;
    receivedAt: string;
  }>;
  latestRateLimit: {
    endpoint: string;
    callCount: number;
    totalCputime: number;
    totalTime: number;
    recordedAt: string;
  } | null;
  dlqLeads: ErrorQueueLead[];
  errorQueue?: ErrorQueueLead[];
  syncSummary?: {
    metaIngestion: {
      lastAttemptAt: string | null;
      lastSuccessAt: string | null;
      lastStatus: string;
      lastError: string | null;
    };
    erpDelivery: {
      synced: number;
      failed: number;
      pending: number;
      skipped: number;
      dlq: number;
      lastAttemptAt: string | null;
      lastSuccessAt: string | null;
      lastStatus: string;
      lastError: string | null;
    };
    capiFeedback: {
      synced: number;
      failed: number;
      pending: number;
      dlq: number;
      lastAttemptAt: string | null;
      lastSuccessAt: string | null;
      lastStatus: string;
      lastError: string | null;
    };
  };
  auditLogs?: Array<{
    id: string;
    timestamp: string;
    actorOrService: string;
    action: string;
    outcome: string;
    correlationId: string;
    subject: string;
    detail: string;
  }>;
  queueStats: {
    available: boolean;
    leadIngestion?: Record<string, number>;
    erpSync?: Record<string, number>;
    erpDlq?: Record<string, number>;
    capiSync?: Record<string, number>;
    capiDlq?: Record<string, number>;
  };
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function UsageBar({ label, pct }: { label: string; pct: number }) {
  const color =
    pct >= 80 ? "bg-[#E11D48]" : pct >= 50 ? "bg-[#D97D16]" : "bg-[#059669]";
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="font-medium text-[#2E3133]">{label}</span>
        <span className="font-mono text-[#666A6E] tabular-nums">{pct}%</span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[#F9F8F6]">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
}

export function MonitoringView({ defaultTab = "sync" }: { defaultTab?: MonitoringTabId }) {
  const [activeTab, setActiveTab] = useState<MonitoringTabId>(defaultTab);
  const [data, setData] = useState<MonitoringPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileResult, setReconcileResult] = useState<string | null>(null);

  // Error Queue filters + retry confirmation
  const [failureTypeFilter, setFailureTypeFilter] = useState<"ALL" | "ERP" | "CAPI" | "DLQ">("ALL");
  const [campaignFilter, setCampaignFilter] = useState("");
  const [ageFilter, setAgeFilter] = useState<"ALL" | "24H" | "7D" | "OLDER">("ALL");
  const [confirmRetry, setConfirmRetry] = useState<{
    lead: ErrorQueueLead;
    target: "ERP" | "CAPI" | "BOTH";
  } | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryNotice, setRetryNotice] = useState<string | null>(null);

  // Audit log search
  const [auditSearch, setAuditSearch] = useState("");

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  const loadMonitoring = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/monitoring");
      if (res.ok) {
        setData((await res.json()) as MonitoringPayload);
        window.dispatchEvent(new CustomEvent("leadflow:updated"));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadMonitoring();
  }, [loadMonitoring]);

  const handleRunReconciliation = async () => {
    if (reconciling) return;
    setReconciling(true);
    setReconcileResult(null);
    try {
      const res = await fetch("/api/reconciliation/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-dashboard-trigger": "true",
        },
        body: JSON.stringify({ lookbackHours: 48 }),
      });
      const json = (await res.json()) as { summary?: unknown; error?: string };
      setReconcileResult(JSON.stringify(json.summary ?? json, null, 2));
      await loadMonitoring();
    } finally {
      setReconciling(false);
    }
  };

  const executeRetry = async () => {
    if (!confirmRetry || retryingId) return;
    const { lead, target } = confirmRetry;
    setRetryingId(lead.id);
    setRetryNotice(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/resync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, force: false }),
      });
      const json = (await res.json()) as { queued?: string[]; errors?: string[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Retry failed");
      const errStr = json.errors?.length ? ` Errors: ${json.errors.join("; ")}` : "";
      setRetryNotice(
        `Retried ${lead.leadgenId} (${target}): ${(json.queued ?? []).join(", ") || "done"}.${errStr}`
      );
      setConfirmRetry(null);
      await loadMonitoring();
    } catch (err) {
      setRetryNotice(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetryingId(null);
    }
  };

  const errorList = data?.errorQueue ?? data?.dlqLeads ?? [];
  const campaignOptions = useMemo(() => {
    const set = new Set<string>();
    for (const l of errorList) {
      if (l.campaignName) set.add(l.campaignName);
    }
    return Array.from(set).sort();
  }, [errorList]);

  const filteredErrors = useMemo(() => {
    const now = Date.now();
    return errorList.filter((l) => {
      const erpFail = l.erpSyncStatus === "FAILED" || l.erpInDlq;
      const capiFail = l.capiSyncStatus === "FAILED" || l.capiInDlq;
      if (failureTypeFilter === "ERP" && !erpFail) return false;
      if (failureTypeFilter === "CAPI" && !capiFail) return false;
      if (failureTypeFilter === "DLQ" && !l.erpInDlq && !l.capiInDlq) return false;
      if (campaignFilter && l.campaignName !== campaignFilter) return false;
      const ageMs = now - new Date(l.updatedAt).getTime();
      if (ageFilter === "24H" && ageMs > 24 * 3600_000) return false;
      if (ageFilter === "7D" && (ageMs <= 24 * 3600_000 || ageMs > 7 * 24 * 3600_000)) return false;
      if (ageFilter === "OLDER" && ageMs <= 7 * 24 * 3600_000) return false;
      return true;
    });
  }, [errorList, failureTypeFilter, campaignFilter, ageFilter]);

  const filteredAuditLogs = useMemo(() => {
    const logs = data?.auditLogs ?? [];
    const q = auditSearch.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (a) =>
        a.action.toLowerCase().includes(q) ||
        a.actorOrService.toLowerCase().includes(q) ||
        a.correlationId.toLowerCase().includes(q) ||
        a.subject.toLowerCase().includes(q) ||
        a.detail.toLowerCase().includes(q)
    );
  }, [data?.auditLogs, auditSearch]);

  const headerMeta: Record<MonitoringTabId, { title: string; subtitle: string }> = {
    sync: {
      title: "Sync Monitor",
      subtitle: "Live status for Meta ingestion, StrategicERP delivery, CAPI feedback, and API quotas.",
    },
    errors: {
      title: "Error Queue",
      subtitle: "Failed ERP/CAPI deliveries and Dead-Letter Queue entries with safe idempotent retry.",
    },
    audit: {
      title: "Audit Logs",
      subtitle: "Masked operational history across webhooks, ingestion, ERP sync, and CAPI events.",
    },
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={headerMeta[activeTab].title}
        subtitle={headerMeta[activeTab].subtitle}
        actions={
          <>
            <button
              type="button"
              onClick={() => void handleRunReconciliation()}
              disabled={reconciling}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {reconciling ? "Reconciling..." : "Run 48h Reconciliation"}
            </button>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadMonitoring()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </>
        }
      />

      {/* View Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E0D5] pb-3">
        {[
          { id: "sync" as const, href: "/sync-monitor", label: "Sync Monitor", icon: Activity },
          {
            id: "errors" as const,
            href: "/error-queue",
            label: `Error Queue (${errorList.length})`,
            icon: AlertOctagon,
          },
          { id: "audit" as const, href: "/audit-logs", label: "Audit Logs", icon: ClipboardList },
        ].map((t) => {
          const Icon = t.icon;
          const isCurrent = activeTab === t.id;
          return (
            <Link
              key={t.id}
              href={t.href}
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                isCurrent
                  ? "bg-[#FFF5E8] text-[#2E3133] ring-1 ring-[#F0CFA3]"
                  : "border border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${isCurrent ? "text-[#D97D16]" : ""}`} />
              {t.label}
            </Link>
          );
        })}
      </div>

      {reconcileResult && (
        <pre className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-xs text-[#2E3133] overflow-x-auto">
          {reconcileResult}
        </pre>
      )}

      {retryNotice && (
        <div className="rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] px-4 py-2.5 text-xs font-medium text-[#B8660C]">
          {retryNotice}
        </div>
      )}

      {loading && !data ? (
        <SkeletonBlock className="h-72" />
      ) : (
        <>
          {/* TAB 1: SYNC MONITOR */}
          {activeTab === "sync" && (
            <div className="space-y-6">
              {data?.syncSummary && (
                <div className="grid gap-4 md:grid-cols-3">
                  {[
                    {
                      title: "Meta Ingestion",
                      direction: "Meta Graph / Webhook → LeadFlow",
                      status: data.syncSummary.metaIngestion.lastStatus,
                      lastAttempt: data.syncSummary.metaIngestion.lastAttemptAt,
                      lastSuccess: data.syncSummary.metaIngestion.lastSuccessAt,
                      error: data.syncSummary.metaIngestion.lastError,
                      stats: `${data.webhookLogs.length} recent webhooks`,
                    },
                    {
                      title: "ERP Delivery",
                      direction: "LeadFlow → StrategicERP",
                      status: data.syncSummary.erpDelivery.lastStatus,
                      lastAttempt: data.syncSummary.erpDelivery.lastAttemptAt,
                      lastSuccess: data.syncSummary.erpDelivery.lastSuccessAt,
                      error: data.syncSummary.erpDelivery.lastError,
                      stats: `${data.syncSummary.erpDelivery.synced} synced • ${data.syncSummary.erpDelivery.failed} failed • ${data.syncSummary.erpDelivery.dlq} DLQ`,
                    },
                    {
                      title: "CAPI Feedback",
                      direction: "LeadFlow → Meta Conversions API",
                      status: data.syncSummary.capiFeedback.lastStatus,
                      lastAttempt: data.syncSummary.capiFeedback.lastAttemptAt,
                      lastSuccess: data.syncSummary.capiFeedback.lastSuccessAt,
                      error: data.syncSummary.capiFeedback.lastError,
                      stats: `${data.syncSummary.capiFeedback.synced} sent • ${data.syncSummary.capiFeedback.failed} failed • ${data.syncSummary.capiFeedback.dlq} DLQ`,
                    },
                  ].map((item) => (
                    <SectionCard key={item.title} className="!p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-[#2E3133]">{item.title}</div>
                          <div className="text-[11px] text-[#666A6E]">{item.direction}</div>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            item.status === "FAILED"
                              ? "bg-[#FFF1F2] text-[#E11D48]"
                              : item.status === "SYNCED" || item.status === "PROCESSED" || item.status === "QUEUED"
                                ? "bg-[#ECFDF5] text-[#059669]"
                                : "bg-[#F9F8F6] text-[#666A6E]"
                          }`}
                        >
                          {item.status}
                        </span>
                      </div>
                      <div className="mt-3 space-y-1 text-xs text-[#666A6E]">
                        <div>
                          Last attempt: <strong className="text-[#2E3133]">{formatTime(item.lastAttempt)}</strong>
                        </div>
                        <div>
                          Last success: <strong className="text-[#2E3133]">{formatTime(item.lastSuccess)}</strong>
                        </div>
                        <div className="pt-1 font-medium text-[#2E3133]">{item.stats}</div>
                      </div>
                      {item.error && (
                        <div className="mt-2.5 rounded-lg bg-[#FFF1F2] px-2.5 py-1.5 text-[11px] text-[#E11D48]">
                          {item.error}
                        </div>
                      )}
                    </SectionCard>
                  ))}
                </div>
              )}

              <div className="grid gap-6 lg:grid-cols-2">
                <SectionCard
                  title="Meta Graph API Rate Limits (X-App-Usage)"
                  right={<Gauge className="h-4 w-4 text-[#D97D16]" />}
                >
                  {data?.latestRateLimit ? (
                    <div className="space-y-3">
                      <UsageBar label="Call Count" pct={data.latestRateLimit.callCount} />
                      <UsageBar label="Total CPU Time" pct={data.latestRateLimit.totalCputime} />
                      <UsageBar label="Total Time" pct={data.latestRateLimit.totalTime} />
                      <div className="text-[11px] text-[#666A6E]">
                        Sampled from <code>{data.latestRateLimit.endpoint}</code> at{" "}
                        {new Date(data.latestRateLimit.recordedAt).toLocaleString("en-IN")}
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-[#666A6E]">
                      No Graph API rate-limit headers captured yet.
                    </div>
                  )}
                </SectionCard>

                <SectionCard
                  title="Queue Mode & Background Workers"
                  right={<Activity className="h-4 w-4 text-[#2E3133]" />}
                >
                  {!data?.queueStats.available ? (
                    <div className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-3.5 text-xs text-[#666A6E]">
                      Running in <strong className="text-[#2E3133]">Direct Synchronous Mode</strong>{" "}
                      (Redis queue not configured; webhooks and retries execute directly against PostgreSQL &amp; StrategicERP).
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      {[
                        { name: "Lead Ingestion", stats: data.queueStats.leadIngestion },
                        { name: "ERP Sync", stats: data.queueStats.erpSync },
                        { name: "Meta CAPI Sync", stats: data.queueStats.capiSync },
                        { name: "ERP DLQ", stats: data.queueStats.erpDlq },
                      ].map((q) => (
                        <div
                          key={q.name}
                          className="rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] p-3"
                        >
                          <div className="font-semibold text-[#2E3133]">{q.name}</div>
                          <div className="mt-1 text-[#666A6E] tabular-nums">
                            wait: {q.stats?.waiting ?? 0} | active: {q.stats?.active ?? 0} | failed:{" "}
                            {q.stats?.failed ?? 0}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </SectionCard>
              </div>
            </div>
          )}

          {/* TAB 2: ERROR QUEUE */}
          {activeTab === "errors" && (
            <SectionCard
              title="Failed Deliveries & Dead-Letter Queue"
              subtitle="Filter by failure type, campaign, or age. Retries skip already-synced targets to prevent duplicates."
              right={<ShieldAlert className="h-4 w-4 text-[#E11D48]" />}
            >
              <div className="mb-4 flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="Filter by failure type"
                  value={failureTypeFilter}
                  onChange={(e) =>
                    setFailureTypeFilter(e.target.value as "ALL" | "ERP" | "CAPI" | "DLQ")
                  }
                  className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
                >
                  <option value="ALL">All failure types</option>
                  <option value="ERP">ERP failures</option>
                  <option value="CAPI">Meta CAPI failures</option>
                  <option value="DLQ">DLQ only</option>
                </select>

                <select
                  aria-label="Filter by campaign"
                  value={campaignFilter}
                  onChange={(e) => setCampaignFilter(e.target.value)}
                  className="max-w-[220px] rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
                >
                  <option value="">All campaigns</option>
                  {campaignOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by age"
                  value={ageFilter}
                  onChange={(e) => setAgeFilter(e.target.value as "ALL" | "24H" | "7D" | "OLDER")}
                  className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
                >
                  <option value="ALL">Any age</option>
                  <option value="24H">Last 24 hours</option>
                  <option value="7D">1 to 7 days old</option>
                  <option value="OLDER">Older than 7 days</option>
                </select>
              </div>

              {filteredErrors.length === 0 ? (
                <EmptyState
                  title="No failed deliveries match these filters"
                  description="All filtered ERP and Meta CAPI pipelines are clear."
                  actionLabel={
                    failureTypeFilter !== "ALL" || campaignFilter || ageFilter !== "ALL"
                      ? "Reset filters"
                      : undefined
                  }
                  onAction={() => {
                    setFailureTypeFilter("ALL");
                    setCampaignFilter("");
                    setAgeFilter("ALL");
                  }}
                />
              ) : (
                <div className="space-y-2.5">
                  {filteredErrors.map((lead) => {
                    const erpNeedsRetry = lead.erpSyncStatus === "FAILED" || lead.erpInDlq;
                    const capiNeedsRetry = lead.capiSyncStatus === "FAILED" || lead.capiInDlq;
                    const recommendedTarget: "ERP" | "CAPI" | "BOTH" =
                      erpNeedsRetry && capiNeedsRetry
                        ? "BOTH"
                        : capiNeedsRetry
                          ? "CAPI"
                          : "ERP";

                    return (
                      <div
                        key={lead.id}
                        className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[#2E3133]">
                              {lead.name ?? "Lead"}
                            </span>
                            <span className="font-mono text-[#666A6E]">{lead.leadgenId}</span>
                            {lead.campaignName && (
                              <span className="rounded-md border border-[#E5E0D5] bg-white px-2 py-0.5 text-[11px] font-medium text-[#2E3133]">
                                {lead.campaignName}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <span className="text-[#666A6E]">ERP:</span>
                            <SyncStatusBadge
                              status={lead.erpSyncStatus}
                              inDlq={lead.erpInDlq}
                              error={lead.erpLastError}
                            />
                            <span className="text-[#666A6E]">CAPI:</span>
                            <SyncStatusBadge
                              status={lead.capiSyncStatus}
                              inDlq={lead.capiInDlq}
                              error={lead.capiLastError}
                            />
                            <span className="text-[#666A6E]">
                              Updated {formatTime(lead.updatedAt)}
                            </span>
                          </div>
                          {(lead.erpLastError || lead.capiLastError) && (
                            <div className="text-[#E11D48]">
                              {lead.erpLastError ?? lead.capiLastError}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setConfirmRetry({ lead, target: recommendedTarget })}
                          className="rounded-lg border border-[#F0CFA3] bg-white px-3.5 py-2 font-semibold text-[#B8660C] hover:bg-[#FFF5E8]"
                        >
                          Retry {recommendedTarget}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>
          )}

          {/* TAB 3: AUDIT LOGS */}
          {activeTab === "audit" && (
            <SectionCard
              title="Operational Audit History"
              subtitle="Masked lead events and webhook verification history with correlation IDs."
              right={
                <div className="relative w-64">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#666A6E]" />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Filter action, ID, source..."
                    className="w-full rounded-lg border border-[#E5E0D5] bg-white py-1.5 pl-8 pr-3 text-xs text-[#2E3133] placeholder-[#666A6E] focus:border-[#D97D16] focus:outline-none"
                  />
                </div>
              }
            >
              {filteredAuditLogs.length === 0 ? (
                <EmptyState
                  title="No audit events found"
                  description="Events appear as webhooks arrive and ERP/CAPI syncs execute."
                  actionLabel={auditSearch ? "Clear search" : undefined}
                  onAction={() => setAuditSearch("")}
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase tracking-wide text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2.5">Timestamp</th>
                        <th className="px-3 py-2.5">Actor / Service</th>
                        <th className="px-3 py-2.5">Action</th>
                        <th className="px-3 py-2.5">Outcome</th>
                        <th className="px-3 py-2.5">Correlation ID</th>
                        <th className="px-3 py-2.5">Subject &amp; Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {filteredAuditLogs.map((row) => (
                        <tr key={row.id} className="hover:bg-[#FAF8F3]">
                          <td className="whitespace-nowrap px-3 py-2.5 text-[#666A6E] tabular-nums">
                            {new Date(row.timestamp).toLocaleString("en-IN")}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-[#2E3133]">
                            {row.actorOrService}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[#2E3133]">{row.action}</td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                row.outcome.includes("FAIL") || row.outcome.includes("REJECT")
                                  ? "bg-[#FFF1F2] text-[#E11D48]"
                                  : "bg-[#ECFDF5] text-[#059669]"
                              }`}
                            >
                              {row.outcome}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[#666A6E]">
                            {row.correlationId}
                          </td>
                          <td className="px-3 py-2.5 text-[#666A6E]">
                            <span className="font-medium text-[#2E3133]">{row.subject}</span>
                            {row.detail ? ` — ${row.detail}` : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>
          )}
        </>
      )}

      {/* Retry Confirmation Modal */}
      {confirmRetry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#2E3133]/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-[#E5E0D5] bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-[#2E3133]">Confirm Retry Delivery</h3>
            <p className="mt-1.5 text-xs text-[#666A6E]">
              Retry failed target <strong className="text-[#2E3133]">{confirmRetry.target}</strong>{" "}
              for lead <strong className="font-mono text-[#2E3133]">{confirmRetry.lead.leadgenId}</strong>?
              Already-synced deliveries will not be duplicated.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(retryingId)}
                onClick={() => setConfirmRetry(null)}
                className="rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(retryingId)}
                onClick={() => void executeRetry()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${retryingId ? "animate-spin" : ""}`} />
                {retryingId ? "Retrying..." : `Confirm Retry (${confirmRetry.target})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
