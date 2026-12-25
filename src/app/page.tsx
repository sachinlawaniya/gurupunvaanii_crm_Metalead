"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Database,
  Link2,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trophy,
  Users,
} from "lucide-react";
import {
  EmptyState,
  ExceptionBanner,
  KpiGridSkeleton,
  LeadStatusBadge,
  LeadStatusValue,
  PageHeader,
  SectionCard,
  SkeletonBlock,
  SyncStatusBadge,
  SyncStatusValue,
  TableSkeleton,
  formatRate,
} from "@/components/leadflow/ui";
import { HorizontalScrollTable } from "@/components/leadflow/HorizontalScrollTable";
import { clearClientCache, readClientCache, writeClientCache } from "@/lib/client-cache";

type DatePreset = "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D";

interface OverviewLeadRow {
  id: string;
  leadgenId: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  phone10Digit: string | null;
  city: string | null;
  platform?: string | null;
  campaignName: string | null;
  formId: string | null;
  source: string;
  status: LeadStatusValue;
  erpSyncStatus: SyncStatusValue;
  erpInDlq: boolean;
  erpLastError: string | null;
  capiSyncStatus: SyncStatusValue;
  capiInDlq: boolean;
  capiLastError: string | null;
  metaCreatedTime: string | null;
  createdAt: string;
}

function getInitials(name?: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

interface OverviewResponse {
  leads: OverviewLeadRow[];
  funnel: {
    total: number;
    today: number;
    yesterday: number;
    raw: number;
    qualified: number;
    disqualified: number;
    converted: number;
    erpSynced: number;
    erpFailed: number;
    erpPending?: number;
    erpSkipped?: number;
    capiSynced: number;
    capiFailed: number;
    capiPending?: number;
    dlqCount: number;
    lastLeadCapturedAt?: string | null;
    lastErpSyncedAt?: string | null;
    lastCapiSyncedAt?: string | null;
  };
}

function formatPresetRange(preset: DatePreset): {
  startDate: string;
  endDate: string;
  label: string;
} {
  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };
  const now = new Date();
  if (preset === "TODAY") {
    const s = fmt(now);
    return { startDate: s, endDate: s, label: "Today (IST)" };
  }
  if (preset === "YESTERDAY") {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const s = fmt(y);
    return { startDate: s, endDate: s, label: "Yesterday (IST)" };
  }
  if (preset === "7D") {
    const p = new Date(now);
    p.setDate(p.getDate() - 6);
    return { startDate: fmt(p), endDate: fmt(now), label: "Last 7 days" };
  }
  if (preset === "30D") {
    const p = new Date(now);
    p.setDate(p.getDate() - 29);
    return { startDate: fmt(p), endDate: fmt(now), label: "Last 30 days" };
  }
  return { startDate: "", endDate: "", label: "All captured leads" };
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return "No sync recorded";
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function OverviewPage() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingMeta, setSyncingMeta] = useState(false);
  const [datePreset, setDatePreset] = useState<DatePreset>("ALL");
  const [platformFilter, setPlatformFilter] = useState<string>("");
  const [metaConnected, setMetaConnected] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );
  const [staleTimestamp, setStaleTimestamp] = useState<string | null>(null);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlPlat = params.get("platform");
      const saved = urlPlat ?? window.localStorage.getItem("leadflow:platform") ?? "";
      if (saved) setPlatformFilter(saved);
    } catch {
      // Ignore storage errors
    }
    const onPlatformChange = (ev: Event) => {
      const custom = ev as CustomEvent<{ platform?: string }>;
      setPlatformFilter(custom.detail?.platform ?? "");
    };
    window.addEventListener("leadflow:platform", onPlatformChange);
    return () => window.removeEventListener("leadflow:platform", onPlatformChange);
  }, []);

  useEffect(() => {
    fetch("/api/meta/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((h: { metaConnected?: boolean } | null) => {
        if (h) setMetaConnected(Boolean(h.metaConnected));
      })
      .catch(() => { });
  }, []);

  const loadOverview = useCallback(
    async (silent = false, forceRefresh = false) => {
      const cacheKey = `overview:${datePreset}:${platformFilter || "ALL"}`;
      const cached = !forceRefresh ? readClientCache<OverviewResponse>(cacheKey, 90_000) : null;
      if (cached) {
        setData(cached);
        setInitialLoading(false);
      } else if (!silent && !data) {
        setInitialLoading(true);
      }
      setRefreshing(true);
      try {
        const now = new Date();
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
        const yesterdayStart = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() - 1,
          0,
          0,
          0,
          0
        );
        const yesterdayEnd = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() - 1,
          23,
          59,
          59,
          999
        );

        const range = formatPresetRange(datePreset);
        const params = new URLSearchParams({
          page: "1",
          limit: "10",
          todayStart: todayStart.toISOString(),
          todayEnd: todayEnd.toISOString(),
          yesterdayStart: yesterdayStart.toISOString(),
          yesterdayEnd: yesterdayEnd.toISOString(),
        });
        if (platformFilter) {
          params.set("platform", platformFilter);
        }
        if (range.startDate) {
          params.set("startDate", new Date(`${range.startDate}T00:00:00`).toISOString());
        }
        if (range.endDate) {
          params.set("endDate", new Date(`${range.endDate}T23:59:59.999`).toISOString());
        }
        if (forceRefresh) {
          params.set("refresh", "1");
        }

        const res = await fetch(`/api/leads?${params.toString()}`);
        if (!res.ok) throw new Error(`Failed to fetch overview (${res.status})`);
        const json = (await res.json()) as OverviewResponse;
        setData(json);
        writeClientCache(cacheKey, json);
        const timeStr = new Date().toLocaleTimeString("en-IN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        setStaleTimestamp(null);
        window.dispatchEvent(new CustomEvent("leadflow:updated", { detail: { at: timeStr } }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to refresh overview";
        setNotice({ type: "error", text: msg });
        if (data || cached) {
          setStaleTimestamp(
            new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
          );
        }
      } finally {
        setInitialLoading(false);
        setRefreshing(false);
      }
    },
    [datePreset, platformFilter, data]
  );

  useEffect(() => {
    void loadOverview(true, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datePreset, platformFilter]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadOverview(true, false);
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [loadOverview]);

  const handleSyncMetaNow = async () => {
    if (syncingMeta) return;
    setSyncingMeta(true);
    setNotice(null);
    try {
      const res = await fetch("/api/leads/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      const json = (await res.json()) as {
        summary?: { directSaved?: number; missingQueued?: number; leadsChecked?: number };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Meta sync failed");
      const added = (json.summary?.directSaved ?? 0) + (json.summary?.missingQueued ?? 0);
      setNotice({
        type: "success",
        text:
          added > 0
            ? `Synced ${added} new lead(s) from Meta.`
            : `Checked ${json.summary?.leadsChecked ?? 0} recent Meta leads — already up to date.`,
      });
      clearClientCache();
      await loadOverview(true, true);
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Meta sync failed",
      });
    } finally {
      setSyncingMeta(false);
    }
  };

  const funnel = data?.funnel;
  const scopeInfo = formatPresetRange(datePreset);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lead operations"
        subtitle="Meta → LeadFlow → Strategic ERP; CAPI feedback"
        actions={
          <>
            <select
              aria-label="Overview date scope"
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as DatePreset)}
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
            >
              <option value="ALL">Scope: All time</option>
              <option value="TODAY">Scope: Today</option>
              <option value="YESTERDAY">Scope: Yesterday</option>
              <option value="7D">Scope: Last 7 days</option>
              <option value="30D">Scope: Last 30 days</option>
            </select>

            <button
              type="button"
              disabled={syncingMeta}
              onClick={() => void handleSyncMetaNow()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#B8660C] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingMeta ? "animate-spin" : ""}`} />
              {syncingMeta ? "Syncing Meta..." : "Sync Meta Leads"}
            </button>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadOverview(false, true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] transition-colors hover:bg-[#F9F8F6] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </>
        }
      />

      {/* Exception Banner (only visible when issues exist) */}
      {funnel && (
        <ExceptionBanner
          errorQueueCount={funnel.dlqCount}
          erpFailedCount={funnel.erpFailed}
          capiFailedCount={funnel.capiFailed}
          onViewDetailsHref="/error-queue"
        />
      )}

      {metaConnected === false && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] p-4">
          <div>
            <h2 className="text-sm font-semibold text-[#2E3133]">
              Connect Meta Business to sync Pages &amp; Lead Forms
            </h2>
            <p className="mt-0.5 text-xs text-[#666A6E]">
              Authorize Facebook Login once to enable real-time leadgen ingestion and form mapping.
            </p>
          </div>
          <Link
            href="/login"
            className="inline-flex items-center gap-2 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C]"
          >
            <Link2 className="h-3.5 w-3.5" />
            Connect Meta
          </Link>
        </div>
      )}

      {notice && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-medium ${notice.type === "error"
            ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
            : "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
            }`}
        >
          <span>{notice.text}</span>
          {staleTimestamp && (
            <span className="font-mono text-[11px] text-[#666A6E]">
              Showing last known data ({staleTimestamp})
            </span>
          )}
        </div>
      )}

      {/* Row 1: 4 Acquisition & Outcome KPI Cards */}
      {initialLoading && !funnel ? (
        <KpiGridSkeleton count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {/* KPI 1: Total Leads */}
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                Total leads
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F9F8F6] text-[#2E3133]">
                <Users className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2.5 text-[34px] font-bold leading-none text-[#2E3133] tabular-nums">
              {funnel?.total ?? 0}
            </div>
            <div className="mt-2 text-xs text-[#666A6E]">{scopeInfo.label}</div>
          </div>

          {/* KPI 2: New Today vs Yesterday */}
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                New today
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFF5E8] text-[#D97D16]">
                <CalendarDays className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2.5 text-[34px] font-bold leading-none text-[#2E3133] tabular-nums">
              {funnel?.today ?? 0}
            </div>
            <div className="mt-2 text-xs text-[#666A6E]">
              Yesterday:{" "}
              <span className="font-semibold text-[#2E3133] tabular-nums">
                {funnel?.yesterday ?? 0}
              </span>
            </div>
          </div>

          {/* KPI 3: Qualified */}
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                Qualified
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFF5E8] text-[#D97D16]">
                <Sparkles className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-[34px] font-bold leading-none text-[#2E3133] tabular-nums">
                {funnel?.qualified ?? 0}
              </span>
              <span className="rounded-full bg-[#FFF5E8] px-2 py-0.5 text-xs font-semibold text-[#B8660C] tabular-nums">
                {formatRate(funnel?.qualified ?? 0, funnel?.total ?? 0)}
              </span>
            </div>
            <div className="mt-2 text-xs text-[#666A6E]">
              Qualification rate ({scopeInfo.label.toLowerCase()})
            </div>
          </div>

          {/* KPI 4: Converted */}
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                Converted
              </span>
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#059669]">
                <Trophy className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-[34px] font-bold leading-none text-[#059669] tabular-nums">
                {funnel?.converted ?? 0}
              </span>
              <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-xs font-semibold text-[#059669] tabular-nums">
                {formatRate(funnel?.converted ?? 0, funnel?.total ?? 0)}
              </span>
            </div>
            <div className="mt-2 text-xs text-[#666A6E]">
              Confirmed won • Disqualified:{" "}
              <span className="font-semibold text-[#2E3133] tabular-nums">
                {funnel?.disqualified ?? 0}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Row 2: Lead Funnel (Left) + Integration Health (Right) */}
      {initialLoading && !funnel ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SkeletonBlock className="h-64" />
          <SkeletonBlock className="h-64" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Left Panel: Lead Funnel */}
          <SectionCard
            title="Lead funnel"
            subtitle={`Stage distribution across ${scopeInfo.label.toLowerCase()}`}
            right={
              <Link
                href="/lead-dashboard"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#D97D16] hover:text-[#B8660C]"
              >
                Open Lead Dashboard
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            }
          >
            <div className="space-y-4">
              {[
                {
                  label: "In Progress / awaiting qualification",
                  count: funnel?.raw ?? 0,
                  barColor: "bg-[#666A6E]",
                  pillClass: "bg-[#F9F8F6] text-[#666A6E]",
                },
                {
                  label: "Qualified",
                  count: funnel?.qualified ?? 0,
                  barColor: "bg-[#D97D16]",
                  pillClass: "bg-[#FFF5E8] text-[#B8660C]",
                },
                {
                  label: "Converted",
                  count: funnel?.converted ?? 0,
                  barColor: "bg-[#059669]",
                  pillClass: "bg-[#ECFDF5] text-[#059669]",
                },
              ].map((stage) => {
                const total = funnel?.total ?? 0;
                const pctWidth = total > 0 ? Math.min(100, (stage.count / total) * 100) : 0;
                return (
                  <div key={stage.label} className="space-y-1.5">
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="font-medium text-[#2E3133]">{stage.label}</span>
                      <div className="flex items-center gap-2 tabular-nums">
                        <span className="font-bold text-[#2E3133]">{stage.count}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${stage.pillClass}`}
                        >
                          {formatRate(stage.count, total)}
                        </span>
                      </div>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F9F8F6]">
                      <div
                        className={`h-full rounded-full transition-all ${stage.barColor}`}
                        style={{ width: `${pctWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E0D5] pt-3 text-xs text-[#666A6E]">
                <span>
                  Disqualified:{" "}
                  <strong className="text-[#2E3133] tabular-nums">
                    {funnel?.disqualified ?? 0}
                  </strong>
                </span>
                <Link
                  href="/campaign-performance"
                  className="inline-flex items-center gap-1 font-semibold text-[#D97D16] hover:text-[#B8660C]"
                >
                  View Campaign Performance
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </SectionCard>

          {/* Right Panel: Integration Health */}
          <SectionCard
            title="Integration health"
            subtitle="Delivery status across StrategicERP and Meta CAPI"
            right={
              <Link
                href="/sync-monitor"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#D97D16] hover:text-[#B8660C]"
              >
                Open Sync Monitor
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            }
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-3.5">
                <div className="flex items-center justify-between text-xs font-medium text-[#666A6E]">
                  <span>ERP synced</span>
                  <CheckCircle2 className="h-4 w-4 text-[#059669]" />
                </div>
                <div className="mt-1.5 text-2xl font-bold text-[#059669] tabular-nums">
                  {funnel?.erpSynced ?? 0}
                </div>
                <div className="mt-1 text-[11px] text-[#666A6E]">
                  Last: {formatTimestamp(funnel?.lastErpSyncedAt)}
                </div>
              </div>

              <div
                className={`rounded-xl border p-3.5 ${(funnel?.erpFailed ?? 0) > 0
                  ? "border-[#FECDD3] bg-[#FFF1F2]"
                  : "border-[#E5E0D5] bg-[#FAF8F3]"
                  }`}
              >
                <div className="flex items-center justify-between text-xs font-medium text-[#666A6E]">
                  <span>ERP failed</span>
                  <Database
                    className={`h-4 w-4 ${(funnel?.erpFailed ?? 0) > 0 ? "text-[#E11D48]" : "text-[#666A6E]"
                      }`}
                  />
                </div>
                <div
                  className={`mt-1.5 text-2xl font-bold tabular-nums ${(funnel?.erpFailed ?? 0) > 0 ? "text-[#E11D48]" : "text-[#2E3133]"
                    }`}
                >
                  {funnel?.erpFailed ?? 0}
                </div>
                <div className="mt-1 text-[11px] text-[#666A6E]">
                  Pending: {funnel?.erpPending ?? 0} • Skipped: {funnel?.erpSkipped ?? 0}
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-3.5">
                <div className="flex items-center justify-between text-xs font-medium text-[#666A6E]">
                  <span>Meta CAPI sent</span>
                  <Radio className="h-4 w-4 text-[#059669]" />
                </div>
                <div className="mt-1.5 text-2xl font-bold text-[#059669] tabular-nums">
                  {funnel?.capiSynced ?? 0}
                </div>
                <div className="mt-1 text-[11px] text-[#666A6E]">
                  Last: {formatTimestamp(funnel?.lastCapiSyncedAt)}
                </div>
              </div>

              <div
                className={`rounded-xl border p-3.5 ${(funnel?.capiFailed ?? 0) > 0
                  ? "border-[#FECDD3] bg-[#FFF1F2]"
                  : "border-[#E5E0D5] bg-[#FAF8F3]"
                  }`}
              >
                <div className="flex items-center justify-between text-xs font-medium text-[#666A6E]">
                  <span>Meta CAPI failed</span>
                  <ShieldAlert
                    className={`h-4 w-4 ${(funnel?.capiFailed ?? 0) > 0 ? "text-[#E11D48]" : "text-[#666A6E]"
                      }`}
                  />
                </div>
                <div
                  className={`mt-1.5 text-2xl font-bold tabular-nums ${(funnel?.capiFailed ?? 0) > 0 ? "text-[#E11D48]" : "text-[#2E3133]"
                    }`}
                >
                  {funnel?.capiFailed ?? 0}
                </div>
                <div className="mt-1 text-[11px] text-[#666A6E]">
                  Error queue (DLQ):{" "}
                  <strong className="text-[#2E3133] tabular-nums">
                    {funnel?.dlqCount ?? 0}
                  </strong>
                </div>
              </div>
            </div>
          </SectionCard>
        </div>
      )}

      {/* Row 3: Latest 10 Leads Preview + View More to Lead Dashboard */}
      {initialLoading && !data ? (
        <TableSkeleton rows={6} cols={5} />
      ) : (
        <SectionCard
          title="Latest 10 leads"
          subtitle={`Most recent captured entries (${scopeInfo.label.toLowerCase()})`}
          right={
            <Link
              href="/lead-dashboard"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3 py-1.5 text-xs font-semibold text-[#B8660C] transition-colors hover:bg-[#FDE6C4]"
            >
              View more
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          {(data?.leads ?? []).length === 0 ? (
            <EmptyState
              title="No leads captured yet"
              description="Leads will appear here as soon as Meta Lead Ads arrive or Sync Meta Leads completes."
            />
          ) : (
            <HorizontalScrollTable
              watchKey={data?.leads.length ?? 0}
              rightHint="More columns on right (Status, ERP Sync & CAPI Sync)"
            >
              <table className="w-full min-w-[1040px] text-left text-[13px]">
                <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                  <tr>
                    <th className="px-3 py-3">Date / Time</th>
                    <th className="px-3 py-3">Name &amp; ID</th>
                    <th className="px-3 py-3">Contact</th>
                    <th className="px-3 py-3">Campaign / Source</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">ERP Sync</th>
                    <th className="px-3 py-3">CAPI Sync</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {data?.leads.map((lead) => (
                    <tr key={lead.id} className="hover:bg-[#FAF8F3]">
                      <td className="whitespace-nowrap px-3 py-3 text-xs text-[#2E3133]">
                        {(() => {
                          const dt = new Date(lead.metaCreatedTime ?? lead.createdAt);
                          return (
                            <>
                              <div className="font-medium">
                                {dt.toLocaleDateString("en-IN", {
                                  day: "2-digit",
                                  month: "short",
                                  year: "numeric",
                                })}
                              </div>
                              <div className="text-[11px] text-[#666A6E] tabular-nums">
                                {dt.toLocaleTimeString("en-IN", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </div>
                            </>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-3">
                        <Link
                          href={`/lead-dashboard?search=${encodeURIComponent(lead.leadgenId)}`}
                          className="group flex items-center gap-2.5 text-left"
                        >
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#FFF5E8] text-[11px] font-bold text-[#B8660C] transition-colors group-hover:bg-[#D97D16] group-hover:text-white">
                            {getInitials(lead.name)}
                          </span>
                          <div>
                            <div className="font-semibold text-[#2E3133] group-hover:text-[#D97D16]">
                              {lead.name ?? "Unnamed Lead"}
                            </div>
                            <div className="font-mono text-[11px] text-[#666A6E]">
                              {lead.leadgenId}
                            </div>
                          </div>
                        </Link>
                      </td>
                      <td className="px-3 py-3 text-xs text-[#2E3133]">
                        <div className="font-mono">{lead.phone ?? lead.phone10Digit ?? "—"}</div>
                        <div className="text-[#666A6E]">{lead.email ?? "—"}</div>
                      </td>
                      <td className="px-3 py-3 text-xs text-[#2E3133]">
                        <div className="max-w-[200px] truncate font-medium">
                          {lead.campaignName ?? lead.formId ?? "—"}
                        </div>
                        <div className="text-[#666A6E]">
                          {lead.platform ? `${lead.platform.toUpperCase()} • ` : ""}
                          {lead.city ?? lead.source}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <LeadStatusBadge status={lead.status} />
                      </td>
                      <td className="px-3 py-3">
                        <SyncStatusBadge
                          status={lead.erpSyncStatus}
                          inDlq={lead.erpInDlq}
                          error={lead.erpLastError}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <SyncStatusBadge
                          status={lead.capiSyncStatus}
                          inDlq={lead.capiInDlq}
                          error={lead.capiLastError}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </HorizontalScrollTable>
          )}

          {(data?.leads ?? []).length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E0D5] pt-4">
              <span className="text-xs text-[#666A6E]">
                Showing latest{" "}
                <strong className="text-[#2E3133] tabular-nums">
                  {data?.leads.length ?? 0}
                </strong>{" "}
                of{" "}
                <strong className="text-[#2E3133] tabular-nums">
                  {funnel?.total ?? 0}
                </strong>{" "}
                total leads
              </span>
              <Link
                href="/lead-dashboard"
                className="inline-flex items-center gap-2 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#B8660C]"
              >
                View more in Lead Dashboard
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
