"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  MapPin,
  PauseCircle,
  Printer,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  Users,
} from "lucide-react";
import {
  CampaignCardsSkeleton,
  DonutGridSkeleton,
  EmptyState,
  KpiGridSkeleton,
  PageHeader,
  SectionCard,
  TableSkeleton,
} from "@/components/leadflow/ui";
import {
  clearClientCache,
  readClientCache,
  writeClientCache,
} from "@/lib/client-cache";
import { HorizontalScrollTable } from "@/components/leadflow/HorizontalScrollTable";
import { CircleChart, getPaletteColor } from "@/components/CircleChart";

interface TargetingSummary {
  ageMin: number | null;
  ageMax: number | null;
  ageLabel: string;
  genderLabel: string;
  advantageAudience: boolean;
  areas: Array<{ name: string; detail: string; kind: string }>;
  interests: string[];
  publisherPlatforms: string[];
  placements: string[];
  devices: string[];
}

interface AdSetAudit {
  id: string;
  name: string;
  campaignId: string;
  adAccountName: string;
  effectiveStatus: string;
  optimizationGoal: string;
  dailyBudget: number | null;
  targeting: TargetingSummary;
}

interface CreativeAudit {
  adId: string;
  adName: string;
  campaignId: string;
  campaignName: string;
  adAccountName: string;
  effectiveStatus: string;
  title: string | null;
  body: string | null;
  thumbnailUrl: string | null;
  ctaType: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  metaLeads: number;
  crmLeads: number;
  crmQualified: number;
  cpl: number | null;
}

interface CampaignAuditRow {
  id: string;
  name: string;
  campaignType?: "BOOSTED" | "LEAD_AD";
  adAccountId: string;
  adAccountName: string;
  effectiveStatus: string;
  objective: string;
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  frequency: number;
  metaLeads: number;
  crmLeads: number;
  qualifiedTotal: number;
  disqualified: number;
  inProcess: number;
  optimization: {
    status: "NEEDS_OPTIMIZATION" | "HEALTHY" | "PAUSED_OR_IDLE";
    label: string;
    reasons: string[];
    suggestedAction: string;
    ctr: number;
    cpl: number | null;
  };
  ageRanges: string[];
  areas: Array<{ detail: string; kind: string }>;
  publisherPlatforms: string[];
  interests: string[];
  adSetCount: number;
  activeAdSetCount: number;
  adCount: number;
  activeAdCount: number;
  adSets: AdSetAudit[];
  creatives: CreativeAudit[];
}

interface AuditResponse {
  days: number;
  sinceYmd: string;
  untilYmd: string;
  accounts: Array<{ id: string; name: string; currency: string }>;
  summary: {
    totalAccounts: number;
    totalCampaigns: number;
    activeCampaigns: number;
    pausedCampaigns: number;
    leadCampaigns?: number;
    boostedCampaigns?: number;
    needsOptimizationCount: number;
    healthyCount: number;
    totalSpend: number;
    totalMetaLeads: number;
    totalCrmLeads: number;
    avgAccountCpl: number | null;
    totalAdSets: number;
    activeAdSets: number;
    totalCreatives: number;
    activeCreatives: number;
  };
  campaigns: CampaignAuditRow[];
  ageBreakdown: Array<{ ageRange: string; activeAdSets: number; totalAdSets: number }>;
  areaBreakdown: Array<{
    detail: string;
    kind: string;
    activeAdSets: number;
    campaignCount: number;
  }>;
  placementBreakdown: Array<{
    platform: string;
    spend: number;
    impressions: number;
    clicks: number;
    metaLeads: number;
  }>;
  crmPlatformSummary: Array<{ label: string; leads: number; qualified: number }>;
  creatives: CreativeAudit[];
  accountErrors: string[];
}

type AuditTabId = "campaigns" | "targeting" | "creatives";

function formatInr(n?: number | null): string {
  if (n === null || n === undefined) return "—";
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

function csvCell(val: unknown): string {
  const s = String(val ?? "").replace(/"/g, '""');
  const safe = s !== "" && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe}"`;
}

export default function MetaCampaignAuditDashboardPage() {
  const [data, setData] = useState<AuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingInsights, setSyncingInsights] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [days, setDays] = useState<number>(30);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "PAUSED">("ALL");
  const [adAccountId, setAdAccountId] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "LEAD_AD" | "BOOSTED">("ALL");
  const [optFilter, setOptFilter] = useState<
    "ALL" | "NEEDS_OPTIMIZATION" | "HEALTHY" | "PAUSED_OR_IDLE"
  >("ALL");
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<AuditTabId>("campaigns");
  const [campaignViewMode, setCampaignViewMode] = useState<"cards" | "table">("cards");
  const [presentationMode, setPresentationMode] = useState(false);
  const [expandedCampIds, setExpandedCampIds] = useState<Record<string, boolean>>({});

  const loadAudit = useCallback(
    async (forceRefresh = false) => {
      const cacheKey = `meta-audit-v2:${days}:${statusFilter}:${adAccountId || "all"}`;
      if (!forceRefresh) {
        const cached = readClientCache<AuditResponse>(cacheKey);
        if (cached) {
          setData(cached);
          setLoading(false);
        }
      }
      setRefreshing(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          days: String(days),
          status: statusFilter,
        });
        if (adAccountId) params.set("adAccountId", adAccountId);
        if (forceRefresh) params.set("refresh", "1");

        const res = await fetch(`/api/meta/campaign-audit?${params.toString()}`);
        const json = (await res.json()) as AuditResponse & { error?: string };
        if (!res.ok) throw new Error(json.error ?? "Failed to load Meta campaign audit");
        writeClientCache(cacheKey, json);
        setData(json);
        window.dispatchEvent(new CustomEvent("leadflow:updated"));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load audit");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [days, statusFilter, adAccountId]
  );

  useEffect(() => {
    void loadAudit(false);
  }, [loadAudit]);

  const handleSyncSpendInsights = async () => {
    if (syncingInsights) return;
    setSyncingInsights(true);
    setNotice(null);
    try {
      const res = await fetch("/api/meta/insights/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days }),
      });
      const json = (await res.json()) as {
        summary?: { campaignRowsSynced?: number; adRowsSynced?: number };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Spend sync failed");
      clearClientCache("meta-audit-v2:");
      setNotice(
        `Synced ${json.summary?.campaignRowsSynced ?? 0} campaign rows & ${
          json.summary?.adRowsSynced ?? 0
        } ad creative rows from Meta.`
      );
      await loadAudit(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to sync spend insights");
    } finally {
      setSyncingInsights(false);
    }
  };

  const q = search.trim().toLowerCase();

  const filteredCampaigns = useMemo(() => {
    const list = data?.campaigns ?? [];
    return list.filter((c) => {
      if (typeFilter !== "ALL" && (c.campaignType ?? "LEAD_AD") !== typeFilter) return false;
      if (optFilter !== "ALL" && c.optimization.status !== optFilter) return false;
      if (!q) return true;
      const hay = [
        c.name,
        c.id,
        c.adAccountName,
        c.objective,
        ...c.areas.map((a) => a.detail),
        ...c.ageRanges,
        ...c.publisherPlatforms,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data, typeFilter, optFilter, q]);

  const allAdSetsFiltered = useMemo(() => {
    const rows: Array<AdSetAudit & { campaignName: string }> = [];
    for (const c of filteredCampaigns) {
      for (const s of c.adSets) {
        rows.push({ ...s, campaignName: c.name });
      }
    }
    return rows;
  }, [filteredCampaigns]);

  const filteredCreatives = useMemo(() => {
    const list = data?.creatives ?? [];
    return list.filter((ad) => {
      if (statusFilter === "ACTIVE" && ad.effectiveStatus !== "ACTIVE") return false;
      if (statusFilter === "PAUSED" && ad.effectiveStatus === "ACTIVE") return false;
      if (!q) return true;
      const hay = [ad.adName, ad.campaignName, ad.title, ad.body, ad.adAccountName]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data, statusFilter, q]);

  const topCreativeId = useMemo(() => {
    const withLeads = filteredCreatives.filter((c) => c.metaLeads > 0 && c.cpl !== null);
    if (withLeads.length === 0) return null;
    return withLeads.reduce((best, cur) =>
      (cur.cpl ?? Infinity) < (best.cpl ?? Infinity) ? cur : best
    ).adId;
  }, [filteredCreatives]);

  const toggleExpand = (campId: string) => {
    setExpandedCampIds((prev) => ({ ...prev, [campId]: !prev[campId] }));
  };

  const expandAllVisible = () => {
    const next: Record<string, boolean> = {};
    for (const c of filteredCampaigns) next[c.id] = true;
    setExpandedCampIds(next);
  };

  const collapseAllVisible = () => setExpandedCampIds({});

  const handleExportCsv = () => {
    if (!data || filteredCampaigns.length === 0) return;
    const headers = [
      "Campaign",
      "Type",
      "Ad Account",
      "Status",
      "Objective",
      "Spend (INR)",
      "Meta Leads",
      "CRM Leads",
      "Qualified",
      "Not Qualified",
      "CPL (INR)",
      "CTR (%)",
      "Frequency",
      "Age Groups",
      "Targeted Areas",
      "Platforms",
      "Verdict",
      "Action",
    ];
    const lines = [
      headers.map(csvCell).join(","),
      ...filteredCampaigns.map((c) =>
        [
          c.name,
          c.campaignType === "BOOSTED" ? "Boosted Post" : "Lead Ad",
          c.adAccountName,
          c.effectiveStatus,
          c.objective.replace(/^OUTCOME_/, ""),
          Math.round(c.spend),
          c.metaLeads,
          c.crmLeads,
          c.qualifiedTotal,
          c.disqualified,
          c.optimization.cpl !== null ? Math.round(c.optimization.cpl) : "",
          c.optimization.ctr,
          c.frequency.toFixed(2),
          c.ageRanges.join(" | "),
          c.areas.map((a) => a.detail).join(" | "),
          c.publisherPlatforms.join(" | "),
          c.optimization.label,
          c.optimization.suggestedAction,
        ]
          .map(csvCell)
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `meta-campaigns-audit-${data.sinceYmd}-to-${data.untilYmd}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const summary = data?.summary;
  const crmTotals = useMemo(() => {
    const list = data?.crmPlatformSummary ?? [];
    const leads = list.reduce((s, x) => s + x.leads, 0);
    const qualified = list.reduce((s, x) => s + x.qualified, 0);
    return {
      leads,
      qualified,
      qualPct: leads > 0 ? Math.round((qualified / leads) * 100) : 0,
    };
  }, [data]);

  const maxAgeAdSets = useMemo(
    () => Math.max(1, ...(data?.ageBreakdown ?? []).map((a) => a.totalAdSets)),
    [data]
  );
  const maxAreaCampaigns = useMemo(
    () => Math.max(1, ...(data?.areaBreakdown ?? []).map((a) => a.campaignCount)),
    [data]
  );
  const maxPlatformLeads = useMemo(
    () => Math.max(1, ...(data?.crmPlatformSummary ?? []).map((p) => p.leads)),
    [data]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Meta Ads, Targeting & Optimization Hub"
        subtitle={
          data
            ? `Executive Meta Ads presentation (${data.sinceYmd} → ${data.untilYmd} • ${data.accounts.length} Ad Account${data.accounts.length === 1 ? "" : "s"})`
            : "Live Meta Ads overview: active campaigns, age & geo-area targeting, platform lead share, creatives used, and optimization actions."
        }
        actions={
          <div className="no-print flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPresentationMode((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                presentationMode
                  ? "border-[#2E3133] bg-[#2E3133] text-white"
                  : "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C] hover:bg-[#FDE6C4]"
              }`}
            >
              {presentationMode ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
              {presentationMode ? "Exit Present View" : "Present View"}
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6]"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / PDF
            </button>

            <button
              type="button"
              disabled={!data || filteredCampaigns.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>

            <button
              type="button"
              disabled={syncingInsights}
              onClick={() => void handleSyncSpendInsights()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {syncingInsights ? "Syncing..." : "Sync Live Spend"}
            </button>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadAudit(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        }
      />

      {notice && (
        <div className="no-print rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-semibold text-[#059669]">
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-xs font-semibold text-[#E11D48]">
          {error}
        </div>
      )}

      {data && data.accountErrors.length > 0 && (
        <div className="no-print rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] px-4 py-2.5 text-xs text-[#7A4409]">
          Partial Ad Account notes: {data.accountErrors.join(" • ")}
        </div>
      )}

      {/* Filter Bar (auto-hidden in clean Presentation Mode) */}
      {!presentationMode && (
        <SectionCard className="no-print">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#666A6E]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search campaign, location/area, age, ad creative..."
                className="w-full rounded-lg border border-[#E5E0D5] bg-white py-2 pl-9 pr-3 text-xs text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
              />
            </div>

            <select
              aria-label="Date window"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
            >
              <option value={7}>Last 7 Days</option>
              <option value={30}>Last 30 Days</option>
              <option value={90}>Last 90 Days</option>
            </select>

            <select
              aria-label="Campaign status filter"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as "ALL" | "ACTIVE" | "PAUSED")
              }
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
            >
              <option value="ALL">Status: All Campaigns</option>
              <option value="ACTIVE">Active Running Only</option>
              <option value="PAUSED">Paused Only</option>
            </select>

            <select
              aria-label="Campaign type filter"
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(e.target.value as "ALL" | "LEAD_AD" | "BOOSTED")
              }
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
            >
              <option value="ALL">Type: Lead Ads + Boosted</option>
              <option value="LEAD_AD">
                Lead Ads Only ({data?.summary.leadCampaigns ?? 0})
              </option>
              <option value="BOOSTED">
                Boosted Posts ({data?.summary.boostedCampaigns ?? 0})
              </option>
            </select>

            <select
              aria-label="Ad account filter"
              value={adAccountId}
              onChange={(e) => setAdAccountId(e.target.value)}
              className="max-w-[210px] rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
            >
              <option value="">All Ad Accounts ({data?.accounts.length ?? 0})</option>
              {(data?.accounts ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Optimization status filter"
              value={optFilter}
              onChange={(e) =>
                setOptFilter(
                  e.target.value as
                    | "ALL"
                    | "NEEDS_OPTIMIZATION"
                    | "HEALTHY"
                    | "PAUSED_OR_IDLE"
                )
              }
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
            >
              <option value="ALL">Optimization: All</option>
              <option value="NEEDS_OPTIMIZATION">Needs Optimization</option>
              <option value="HEALTHY">No Optimization Needed</option>
              <option value="PAUSED_OR_IDLE">Paused / Zero Spend</option>
            </select>
          </div>
        </SectionCard>
      )}

      {loading && !data ? (
        <div className="space-y-6">
          <KpiGridSkeleton count={5} />
          <div className="grid gap-5 lg:grid-cols-3">
            <TableSkeleton rows={4} cols={2} />
            <TableSkeleton rows={4} cols={2} />
            <TableSkeleton rows={4} cols={2} />
          </div>
          <DonutGridSkeleton count={2} />
          <CampaignCardsSkeleton count={4} />
        </div>
      ) : data && summary ? (
        <>
          {/* Presentation Executive Summary Banner */}
          <div className="rounded-2xl border border-[#F0CFA3] bg-gradient-to-r from-[#FFF9F0] via-[#FFF5E8] to-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full border border-[#F0CFA3] bg-white px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#B8660C]">
                  <BarChart3 className="h-3 w-3" />
                  Executive Meta Snapshot • Last {days} Days
                </div>
                <h2 className="mt-2 text-lg font-bold text-[#2E3133] sm:text-xl">
                  {summary.activeCampaigns} Active Campaigns generating{" "}
                  <span className="text-[#D97D16]">{summary.totalMetaLeads} Meta Leads</span> at{" "}
                  <span className="text-[#2E3133]">{formatInr(summary.avgAccountCpl)}</span> Avg CPL
                </h2>
                <p className="mt-0.5 text-xs text-[#666A6E]">
                  CRM Lead Quality: <strong className="text-[#059669]">{crmTotals.qualified}/{crmTotals.leads} Qualified ({crmTotals.qualPct}%)</strong> across Facebook, Instagram &amp; Website funnels • {summary.activeCreatives} active ad creatives running.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <div className="rounded-xl border border-[#E5E0D5] bg-white px-4 py-2.5 text-right">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#666A6E]">
                    Total Ad Spend
                  </div>
                  <div className="mt-0.5 text-xl font-extrabold text-[#2E3133] tabular-nums">
                    {formatInr(summary.totalSpend)}
                  </div>
                </div>
                <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-right">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#059669]">
                    Qualified Rate
                  </div>
                  <div className="mt-0.5 text-xl font-extrabold text-[#059669] tabular-nums">
                    {crmTotals.qualPct}%
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Interactive KPI Summary Strip (click Optimization cards to filter!) */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <button
              type="button"
              onClick={() => setOptFilter("ALL")}
              className={`rounded-xl border bg-white p-4 text-left transition-all hover:shadow-sm ${
                optFilter === "ALL" ? "border-[#D97D16] ring-1 ring-[#D97D16]/20" : "border-[#E5E0D5]"
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
                <span>Running Campaigns</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#059669]">
                  <Radio className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 text-3xl font-bold text-[#059669] tabular-nums">
                {summary.activeCampaigns}
              </div>
              <div className="mt-1.5 text-[11px] text-[#666A6E]">
                Lead Ads: {summary.leadCampaigns ?? 0} • Boosted:{" "}
                {summary.boostedCampaigns ?? 0} • Paused: {summary.pausedCampaigns}
              </div>
            </button>

            <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
                <span>Spend &amp; Avg CPL</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFF5E8] text-[#D97D16]">
                  <TrendingUp className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 text-3xl font-bold text-[#2E3133] tabular-nums">
                {formatInr(summary.totalSpend)}
              </div>
              <div className="mt-1.5 text-[11px] text-[#666A6E]">
                CPL: <strong className="text-[#B8660C]">{formatInr(summary.avgAccountCpl)}</strong> • Meta Leads: <strong>{summary.totalMetaLeads}</strong>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                setOptFilter(optFilter === "NEEDS_OPTIMIZATION" ? "ALL" : "NEEDS_OPTIMIZATION")
              }
              className={`rounded-xl border bg-[#FFF1F2] p-4 text-left transition-all hover:shadow-sm ${
                optFilter === "NEEDS_OPTIMIZATION"
                  ? "border-[#E11D48] ring-2 ring-[#E11D48]/20"
                  : "border-[#FECDD3]"
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-[#E11D48]">
                <span>Needs Optimization</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#E11D48]">
                  <AlertTriangle className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 text-3xl font-bold text-[#E11D48] tabular-nums">
                {summary.needsOptimizationCount}
              </div>
              <div className="mt-1.5 text-[11px] text-[#E11D48]">
                Click to inspect High CPL / Fatigue
              </div>
            </button>

            <button
              type="button"
              onClick={() => setOptFilter(optFilter === "HEALTHY" ? "ALL" : "HEALTHY")}
              className={`rounded-xl border bg-[#ECFDF5] p-4 text-left transition-all hover:shadow-sm ${
                optFilter === "HEALTHY"
                  ? "border-[#059669] ring-2 ring-[#059669]/20"
                  : "border-[#A7F3D0]"
              }`}
            >
              <div className="flex items-center justify-between text-xs font-semibold text-[#059669]">
                <span>Performing Well</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white text-[#059669]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 text-3xl font-bold text-[#059669] tabular-nums">
                {summary.healthyCount}
              </div>
              <div className="mt-1.5 text-[11px] text-[#059669]">
                Click to view scale-ready campaigns
              </div>
            </button>

            <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
                <span>AdSets &amp; Creatives</span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFF5E8] text-[#D97D16]">
                  <ImageIcon className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-2 text-3xl font-bold text-[#2E3133] tabular-nums">
                {summary.activeCreatives}
                <span className="text-lg font-semibold text-[#666A6E]">/{summary.totalCreatives}</span>
              </div>
              <div className="mt-1.5 text-[11px] text-[#666A6E]">
                Active Ads • AdSets: {summary.activeAdSets}/{summary.totalAdSets}
              </div>
            </div>
          </div>

          {/* Visual Intelligence Strip: Age + Area/Location + Platform Breakdown */}
          <div className="grid gap-5 lg:grid-cols-3">
            {/* Targeted Age Groups with visual bars */}
            <SectionCard
              title="Target Age Brackets"
              subtitle="Audience age distribution across AdSets"
              right={
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFF5E8] text-[#D97D16]">
                  <Users className="h-4 w-4" />
                </span>
              }
            >
              {data.ageBreakdown.length === 0 ? (
                <p className="text-xs text-[#666A6E]">No AdSet age data returned.</p>
              ) : (
                <div className="space-y-3">
                  {data.ageBreakdown.map((ag) => {
                    const widthPct = Math.max(8, Math.round((ag.totalAdSets / maxAgeAdSets) * 100));
                    return (
                      <div key={ag.ageRange} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-[#2E3133]">
                            Age {ag.ageRange} yrs
                          </span>
                          <span className="font-semibold text-[#B8660C] tabular-nums">
                            {ag.activeAdSets} Active / {ag.totalAdSets} AdSets
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#F4EFE4]">
                          <div
                            className="h-full rounded-full bg-[#D97D16]"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            {/* Targeted Areas & Locations */}
            <SectionCard
              title="Targeted Geo Areas & Locations"
              subtitle="Cities, localities & radius pins active"
              right={
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#059669]">
                  <MapPin className="h-4 w-4" />
                </span>
              }
            >
              {data.areaBreakdown.length === 0 ? (
                <p className="text-xs text-[#666A6E]">No area/location rules found.</p>
              ) : (
                <div className="max-h-60 space-y-2.5 overflow-y-auto pr-1">
                  {data.areaBreakdown.slice(0, 12).map((area) => {
                    const widthPct = Math.max(
                      10,
                      Math.round((area.campaignCount / maxAreaCampaigns) * 100)
                    );
                    return (
                      <div
                        key={`${area.kind}-${area.detail}`}
                        className="rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-[#2E3133]">
                            {area.detail}
                          </span>
                          <span className="shrink-0 rounded-full border border-[#A7F3D0] bg-white px-2 py-0.5 text-[10.5px] font-bold text-[#059669]">
                            {area.campaignCount} camp • {area.activeAdSets} active
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#E5E0D5]">
                            <div
                              className="h-full rounded-full bg-[#059669]"
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-[#666A6E]">{area.kind}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            {/* Leads by Platform with qualification progress */}
            <SectionCard
              title="Leads & Quality by Platform"
              subtitle="Volume & qualified conversion across sources"
              right={
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#FFF5E8] text-[#D97D16]">
                  <Layers className="h-4 w-4" />
                </span>
              }
            >
              <div className="space-y-3">
                {data.crmPlatformSummary.map((p) => {
                  const widthPct = Math.max(
                    p.leads > 0 ? 6 : 0,
                    Math.round((p.leads / maxPlatformLeads) * 100)
                  );
                  const qualRate =
                    p.leads > 0 ? Math.round((p.qualified / p.leads) * 100) : 0;
                  return (
                    <div key={p.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#2E3133]">{p.label}</span>
                        <div className="flex items-center gap-1.5 text-[11px] tabular-nums">
                          <span className="font-bold text-[#2E3133]">{p.leads}</span>
                          <span className="rounded bg-[#ECFDF5] px-1.5 py-0.5 font-semibold text-[#059669]">
                            {p.qualified} Qual ({qualRate}%)
                          </span>
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[#F4EFE4]">
                        <div
                          className="h-full rounded-full bg-[#2E3133]"
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {data.placementBreakdown.length > 0 && (
                  <div className="mt-2 border-t border-[#E5E0D5] pt-2.5">
                    <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#666A6E]">
                      Meta Ad Placement Delivery ({days}d)
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {data.placementBreakdown.map((pl) => (
                        <div
                          key={pl.platform}
                          className="rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="font-bold text-[#2E3133]">
                            {pl.platform.toUpperCase()}
                          </div>
                          <div className="text-[#666A6E] tabular-nums">
                            {formatInr(pl.spend)} • <strong>{pl.metaLeads}</strong> leads
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </SectionCard>
          </div>

          {/* Donut Charts Row */}
          <div className="grid gap-5 lg:grid-cols-2">
            <CircleChart
              title="Optimization Verdict Mix"
              subtitle="Campaigns needing optimization vs healthy vs paused"
              centerLabel="Campaigns"
              slices={[
                {
                  label: "Needs Optimization",
                  value: summary.needsOptimizationCount,
                  color: "#E11D48",
                },
                {
                  label: "Healthy (No Action Needed)",
                  value: summary.healthyCount,
                  color: "#059669",
                },
                {
                  label: "Paused / ₹0 Spend",
                  value:
                    summary.totalCampaigns -
                    summary.needsOptimizationCount -
                    summary.healthyCount,
                  color: "#94A3B8",
                },
              ]}
            />
            <CircleChart
              title="Ad Spend by Meta Placement"
              subtitle="How Meta distributes budget across Facebook, Instagram, WhatsApp & Audience Network"
              centerLabel="Placement Spend"
              emptyText="Click 'Sync Live Spend' above to populate placement spend"
              slices={data.placementBreakdown.map((p, idx) => ({
                label: p.platform.toUpperCase(),
                value: Math.round(p.spend),
                color: getPaletteColor(idx),
              }))}
            />
          </div>

          {/* Section Tab Bar + View Mode Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E0D5] pb-3">
            <div className="flex flex-wrap items-center gap-2">
              {[
                {
                  id: "campaigns" as const,
                  label: `1. Campaigns & Optimization (${filteredCampaigns.length})`,
                  icon: Target,
                },
                {
                  id: "targeting" as const,
                  label: `2. Age, Area & Placements (${allAdSetsFiltered.length})`,
                  icon: MapPin,
                },
                {
                  id: "creatives" as const,
                  label: `3. Creatives Used (${filteredCreatives.length})`,
                  icon: ImageIcon,
                },
              ].map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "border border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C] shadow-xs"
                        : "border border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {activeTab === "campaigns" && filteredCampaigns.length > 0 && (
              <div className="no-print flex flex-wrap items-center gap-2">
                {campaignViewMode === "cards" && (
                  <>
                    <button
                      type="button"
                      onClick={expandAllVisible}
                      className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#666A6E] hover:text-[#2E3133]"
                    >
                      Expand All
                    </button>
                    <button
                      type="button"
                      onClick={collapseAllVisible}
                      className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#666A6E] hover:text-[#2E3133]"
                    >
                      Collapse All
                    </button>
                  </>
                )}
                <div className="inline-flex rounded-lg border border-[#E5E0D5] bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => setCampaignViewMode("cards")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                      campaignViewMode === "cards"
                        ? "bg-[#FFF5E8] text-[#B8660C]"
                        : "text-[#666A6E]"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    Deck Cards
                  </button>
                  <button
                    type="button"
                    onClick={() => setCampaignViewMode("table")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold ${
                      campaignViewMode === "table"
                        ? "bg-[#FFF5E8] text-[#B8660C]"
                        : "text-[#666A6E]"
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                    Summary Table
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* TAB 1: Campaigns & Optimization Decisions */}
          {activeTab === "campaigns" && (
            <SectionCard
              title="Campaigns, Targeting & Optimization Decisions"
              subtitle={
                campaignViewMode === "table"
                  ? "Side-by-side comparison matrix for management presentation."
                  : "Click Details on any campaign to show its AdSets, Geo Areas, Age, Platforms, and Creatives."
              }
            >
              {filteredCampaigns.length === 0 ? (
                <EmptyState
                  title="No matching Meta campaigns"
                  description="Try clearing filters or switching Ad Account / Status."
                />
              ) : campaignViewMode === "table" ? (
                <HorizontalScrollTable watchKey={filteredCampaigns.length}>
                  <table className="w-full min-w-[980px] text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2.5">Campaign</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Targeting (Age / Areas / Platforms)</th>
                        <th className="px-3 py-2.5 text-right">Spend</th>
                        <th className="px-3 py-2.5 text-right">Leads (Meta/CRM)</th>
                        <th className="px-3 py-2.5 text-right">CPL</th>
                        <th className="px-3 py-2.5 text-right">Qual %</th>
                        <th className="px-3 py-2.5">Optimization Verdict &amp; Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {filteredCampaigns.map((c) => {
                        const qualPct =
                          c.crmLeads > 0
                            ? Math.round((c.qualifiedTotal / c.crmLeads) * 100)
                            : 0;
                        const optBadgeCls =
                          c.optimization.status === "NEEDS_OPTIMIZATION"
                            ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
                            : c.optimization.status === "HEALTHY"
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                              : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]";
                        return (
                          <tr key={c.id} className="hover:bg-[#FAF8F3]">
                            <td className="max-w-[210px] px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold ${
                                    c.campaignType === "BOOSTED"
                                      ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                      : "bg-[#FFF5E8] text-[#B8660C] border border-[#F0CFA3]"
                                  }`}
                                >
                                  {c.campaignType === "BOOSTED" ? "BOOSTED" : "LEAD AD"}
                                </span>
                                <span className="font-bold text-[#2E3133]">{c.name}</span>
                              </div>
                              <div className="mt-0.5 text-[11px] text-[#666A6E]">
                                {c.adAccountName}
                                {c.dailyBudget ? ` • ${formatInr(c.dailyBudget)}/d` : ""}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5">
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                  c.effectiveStatus === "ACTIVE"
                                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                                    : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]"
                                }`}
                              >
                                {c.effectiveStatus}
                              </span>
                            </td>
                            <td className="max-w-[230px] px-3 py-2.5">
                              <div className="font-semibold text-[#2E3133]">
                                Age {c.ageRanges.join(", ") || "—"} •{" "}
                                {c.publisherPlatforms
                                  .map((p) => p.toUpperCase())
                                  .join(", ") || "Auto"}
                              </div>
                              <div className="truncate text-[11px] text-[#065F46]">
                                {c.areas.map((a) => a.detail).join(", ") || "—"}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold tabular-nums text-[#2E3133]">
                              {formatInr(c.spend)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold tabular-nums text-[#2E3133]">
                              {c.metaLeads} / {c.crmLeads}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold tabular-nums text-[#B8660C]">
                              {formatInr(c.optimization.cpl)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold tabular-nums text-[#059669]">
                              {c.qualifiedTotal} ({qualPct}%)
                            </td>
                            <td className="max-w-[250px] px-3 py-2.5">
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${optBadgeCls}`}
                              >
                                {c.optimization.label}
                              </span>
                              <div className="mt-1 text-[11px] text-[#2E3133]">
                                {c.optimization.suggestedAction}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </HorizontalScrollTable>
              ) : (
                <div className="space-y-4">
                  {filteredCampaigns.map((c) => {
                    const expanded = Boolean(expandedCampIds[c.id]);
                    const optBadgeCls =
                      c.optimization.status === "NEEDS_OPTIMIZATION"
                        ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
                        : c.optimization.status === "HEALTHY"
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                          : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]";
                    const qualRate =
                      c.crmLeads > 0
                        ? Math.round((c.qualifiedTotal / c.crmLeads) * 100)
                        : 0;

                    return (
                      <div
                        key={c.id}
                        className="overflow-hidden rounded-2xl border border-[#E5E0D5] bg-white shadow-[0_1px_3px_rgba(46,49,51,0.04)]"
                      >
                        <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-start lg:justify-between">
                          <div className="min-w-0 flex-1 space-y-2.5">
                            {/* Top badges */}
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => toggleExpand(c.id)}
                                className="no-print inline-flex items-center gap-1 rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-2.5 py-1 text-xs font-bold text-[#2E3133] hover:bg-[#FFF5E8]"
                              >
                                {expanded ? (
                                  <ChevronDown className="h-3.5 w-3.5 text-[#D97D16]" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5 text-[#666A6E]" />
                                )}
                                {expanded ? "Hide Details" : "Inspect AdSets & Ads"}
                              </button>

                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${
                                  c.effectiveStatus === "ACTIVE"
                                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                                    : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]"
                                }`}
                              >
                                {c.effectiveStatus === "ACTIVE" ? (
                                  <Radio className="h-3 w-3" />
                                ) : (
                                  <PauseCircle className="h-3 w-3" />
                                )}
                                {c.effectiveStatus}
                              </span>

                              <span className="rounded-md bg-[#F4EFE4] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#666A6E]">
                                {c.adAccountName}
                              </span>

                              <span
                                className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${
                                  c.campaignType === "BOOSTED"
                                    ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                                    : "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                                }`}
                              >
                                {c.campaignType === "BOOSTED" ? "Boosted Post / Engagement" : "Lead Ad"}
                              </span>

                              <span
                                className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${optBadgeCls}`}
                              >
                                {c.optimization.label}
                              </span>
                            </div>

                            {/* Title & Budget */}
                            <div className="flex flex-wrap items-baseline gap-2.5">
                              <h3 className="text-base font-bold text-[#2E3133]">{c.name}</h3>
                              <span className="font-mono text-[11px] text-[#666A6E]">
                                {c.objective.replace(/^OUTCOME_/, "")}
                                {c.dailyBudget
                                  ? ` • Daily Budget: ${formatInr(c.dailyBudget)}`
                                  : ""}
                              </span>
                            </div>

                            {/* Quick Targeting & Location Pills */}
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="rounded-md border border-[#E5E0D5] bg-[#FAF8F3] px-2.5 py-0.5 font-semibold text-[#2E3133]">
                                Age: {c.ageRanges.join(", ") || "—"} yrs
                              </span>
                              <span className="rounded-md border border-[#E5E0D5] bg-[#FAF8F3] px-2.5 py-0.5 font-semibold text-[#2E3133]">
                                Platforms:{" "}
                                {c.publisherPlatforms
                                  .map((p) => p.toUpperCase())
                                  .join(", ") || "Auto"}
                              </span>
                              {c.areas.slice(0, 4).map((a) => (
                                <span
                                  key={a.detail}
                                  className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-semibold text-[#065F46]"
                                >
                                  <MapPin className="h-3 w-3" />
                                  {a.detail}
                                </span>
                              ))}
                              {c.areas.length > 4 && (
                                <span className="font-medium text-[#666A6E]">
                                  +{c.areas.length - 4} more areas
                                </span>
                              )}
                            </div>

                            {/* Action Callout Box */}
                            <div
                              className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                                c.optimization.status === "NEEDS_OPTIMIZATION"
                                  ? "border-[#FECDD3] bg-[#FFF8F8] text-[#2E3133]"
                                  : "border-[#E5E0D5] bg-[#FAF8F3] text-[#2E3133]"
                              }`}
                            >
                              <span className="font-bold text-[#2E3133]">Insight:</span>
                              <span className="text-[#666A6E]">
                                {c.optimization.reasons.join(" • ")}
                              </span>
                              <span className="font-bold text-[#B8660C]">
                                → Next Step: {c.optimization.suggestedAction}
                              </span>
                            </div>
                          </div>

                          {/* Right Presentation Metric Tiles */}
                          <div className="grid shrink-0 grid-cols-3 gap-2 sm:grid-cols-6 lg:w-[480px]">
                            <div className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-2.5 text-center">
                              <div className="text-[10px] font-semibold uppercase text-[#666A6E]">
                                Spend
                              </div>
                              <div className="mt-1 text-sm font-bold text-[#2E3133] tabular-nums">
                                {formatInr(c.spend)}
                              </div>
                            </div>
                            <div className="rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] p-2.5 text-center">
                              <div className="text-[10px] font-semibold uppercase text-[#B8660C]">
                                CPL
                              </div>
                              <div className="mt-1 text-sm font-bold text-[#B8660C] tabular-nums">
                                {formatInr(c.optimization.cpl)}
                              </div>
                            </div>
                            <div className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-2.5 text-center">
                              <div className="text-[10px] font-semibold uppercase text-[#666A6E]">
                                CTR / Freq
                              </div>
                              <div className="mt-1 text-xs font-bold text-[#2E3133] tabular-nums">
                                {c.optimization.ctr}% / {c.frequency.toFixed(1)}x
                              </div>
                            </div>
                            <div className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-2.5 text-center">
                              <div className="text-[10px] font-semibold uppercase text-[#666A6E]">
                                Meta/CRM
                              </div>
                              <div className="mt-1 text-sm font-bold text-[#2E3133] tabular-nums">
                                {c.metaLeads}/{c.crmLeads}
                              </div>
                            </div>
                            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-2.5 text-center">
                              <div className="text-[10px] font-semibold uppercase text-[#059669]">
                                Qualified
                              </div>
                              <div className="mt-1 text-sm font-bold text-[#059669] tabular-nums">
                                {c.qualifiedTotal} ({qualRate}%)
                              </div>
                            </div>
                            <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-2.5 text-center">
                              <div className="text-[10px] font-semibold uppercase text-[#E11D48]">
                                Not Qual
                              </div>
                              <div className="mt-1 text-sm font-bold text-[#E11D48] tabular-nums">
                                {c.disqualified}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Expanded Detail: AdSets Targeting + Creatives Used */}
                        {expanded && (
                          <div className="space-y-4 border-t border-[#E5E0D5] bg-[#FAF8F3] p-5">
                            <div className="grid gap-4 lg:grid-cols-2">
                              {/* AdSets Targeting */}
                              <div className="space-y-2.5">
                                <div className="text-xs font-bold uppercase tracking-wider text-[#666A6E]">
                                  AdSets &amp; Audience Targeting ({c.adSets.length})
                                </div>
                                {c.adSets.map((s) => (
                                  <div
                                    key={s.id}
                                    className="space-y-1.5 rounded-xl border border-[#E5E0D5] bg-white p-3.5 text-xs"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-bold text-[#2E3133]">{s.name}</span>
                                      <span className="rounded bg-[#F9F8F6] px-2 py-0.5 text-[10px] font-semibold text-[#666A6E]">
                                        {s.effectiveStatus} • {s.optimizationGoal}
                                      </span>
                                    </div>
                                    <div className="text-[#666A6E]">
                                      <strong>Age:</strong> {s.targeting.ageLabel} yrs •{" "}
                                      <strong>Gender:</strong> {s.targeting.genderLabel}
                                      {s.targeting.advantageAudience
                                        ? " • Advantage+ Audience ON"
                                        : ""}
                                    </div>
                                    <div className="text-[#666A6E]">
                                      <strong>Placements:</strong>{" "}
                                      {s.targeting.publisherPlatforms.join(", ")}
                                      {s.targeting.placements.length > 0
                                        ? ` (${s.targeting.placements.slice(0, 6).join(", ")})`
                                        : ""}
                                    </div>
                                    <div className="flex flex-wrap gap-1 pt-0.5">
                                      {s.targeting.areas.map((a) => (
                                        <span
                                          key={a.detail}
                                          className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[10.5px] font-semibold text-[#065F46]"
                                        >
                                          {a.detail}
                                        </span>
                                      ))}
                                    </div>
                                    {s.targeting.interests.length > 0 && (
                                      <div className="text-[11px] text-[#666A6E]">
                                        <strong>Interests/Audiences:</strong>{" "}
                                        {s.targeting.interests.slice(0, 8).join(", ")}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>

                              {/* Creatives Used */}
                              <div className="space-y-2.5">
                                <div className="flex items-center justify-between">
                                  <div className="text-xs font-bold uppercase tracking-wider text-[#666A6E]">
                                    Creatives Used ({c.creatives.length})
                                  </div>
                                  <Link
                                    href={`/lead-dashboard?campaignId=${encodeURIComponent(c.id)}`}
                                    className="no-print inline-flex items-center gap-1 text-[11px] font-semibold text-[#D97D16] hover:underline"
                                  >
                                    Open Leads <ExternalLink className="h-3 w-3" />
                                  </Link>
                                </div>
                                {c.creatives.map((ad) => (
                                  <div
                                    key={ad.adId}
                                    className="flex gap-3 rounded-xl border border-[#E5E0D5] bg-white p-3.5 text-xs"
                                  >
                                    {ad.thumbnailUrl ? (
                                      // eslint-disable-next-line @next/next/img-element
                                      <img
                                        src={ad.thumbnailUrl}
                                        alt={ad.adName}
                                        className="h-16 w-16 shrink-0 rounded-lg border border-[#E5E0D5] object-cover"
                                      />
                                    ) : (
                                      <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] text-[#666A6E]">
                                        <ImageIcon className="h-5 w-5" />
                                      </div>
                                    )}
                                    <div className="min-w-0 flex-1 space-y-1">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="truncate font-bold text-[#2E3133]">
                                          {ad.adName}
                                        </span>
                                        <span className="shrink-0 rounded bg-[#F9F8F6] px-2 py-0.5 text-[10px] font-semibold text-[#666A6E]">
                                          {ad.effectiveStatus}
                                        </span>
                                      </div>
                                      {ad.title && (
                                        <div className="truncate font-semibold text-[#B8660C]">
                                          {ad.title}
                                        </div>
                                      )}
                                      {ad.body && (
                                        <p className="line-clamp-2 text-[11px] text-[#666A6E]">
                                          {ad.body}
                                        </p>
                                      )}
                                      <div className="flex flex-wrap gap-3 text-[11px] font-semibold text-[#2E3133] tabular-nums">
                                        <span>Spend: {formatInr(ad.spend)}</span>
                                        <span>Leads: {ad.metaLeads}</span>
                                        <span>CPL: {formatInr(ad.cpl)}</span>
                                        <span>CTR: {ad.ctr}%</span>
                                        {ad.ctaType && (
                                          <span className="text-[#666A6E]">CTA: {ad.ctaType}</span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>
          )}

          {/* TAB 2: Full AdSet Targeting Matrix */}
          {activeTab === "targeting" && (
            <SectionCard
              title="Detailed AdSet Targeting (Age, Locations/Areas, Placements & Interests)"
              subtitle="Exact targeting configuration pulled live from Meta Ads Manager."
            >
              <HorizontalScrollTable watchKey={allAdSetsFiltered.length}>
                <table className="w-full min-w-[1040px] text-left text-xs">
                  <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] uppercase text-[#666A6E]">
                    <tr>
                      <th className="px-3 py-3">Account &amp; Campaign</th>
                      <th className="px-3 py-3">AdSet &amp; Status</th>
                      <th className="px-3 py-3">Age Range</th>
                      <th className="px-3 py-3">Gender</th>
                      <th className="px-3 py-3">Targeted Areas / Locations</th>
                      <th className="px-3 py-3">Platforms &amp; Placements</th>
                      <th className="px-3 py-3">Interests / Audiences</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E0D5]">
                    {allAdSetsFiltered.map((s) => (
                      <tr key={s.id} className="hover:bg-[#FAF8F3]">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-[#2E3133]">{s.campaignName}</div>
                          <div className="text-[11px] text-[#666A6E]">{s.adAccountName}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-[#2E3133]">{s.name}</div>
                          <div className="text-[11px] text-[#666A6E]">
                            {s.effectiveStatus} • {s.optimizationGoal}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-bold text-[#B8660C]">
                          {s.targeting.ageLabel} yrs
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-[#2E3133]">
                          {s.targeting.genderLabel}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex max-w-[300px] flex-wrap gap-1">
                            {s.targeting.areas.map((a) => (
                              <span
                                key={a.detail}
                                className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[10.5px] font-semibold text-[#065F46]"
                              >
                                {a.detail}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-[#2E3133]">
                            {s.targeting.publisherPlatforms
                              .map((p) => p.toUpperCase())
                              .join(", ")}
                          </div>
                          {s.targeting.placements.length > 0 && (
                            <div className="max-w-[220px] truncate text-[11px] text-[#666A6E]">
                              {s.targeting.placements.join(", ")}
                            </div>
                          )}
                        </td>
                        <td className="max-w-[220px] px-3 py-2.5 text-[#666A6E]">
                          {s.targeting.interests.length > 0
                            ? s.targeting.interests.slice(0, 5).join(", ")
                            : s.targeting.advantageAudience
                              ? "Advantage+ Broad"
                              : "Broad / No Interest Restriction"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </HorizontalScrollTable>
            </SectionCard>
          )}

          {/* TAB 3: Creatives Gallery */}
          {activeTab === "creatives" && (
            <SectionCard
              title="Ad Creatives Used Across Meta Campaigns"
              subtitle="Visual creative thumbnails, headlines, copy, CTA, spend & CPL performance."
            >
              {filteredCreatives.length === 0 ? (
                <EmptyState
                  title="No creatives match current filters"
                  description="Clear search or change status filter."
                />
              ) : (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {filteredCreatives.map((ad) => {
                    const isTop = topCreativeId === ad.adId;
                    return (
                      <div
                        key={ad.adId}
                        className={`flex flex-col justify-between rounded-2xl border bg-white p-4 shadow-xs ${
                          isTop
                            ? "border-[#D97D16] ring-1 ring-[#D97D16]/20"
                            : "border-[#E5E0D5]"
                        }`}
                      >
                        <div className="space-y-3">
                          <div className="flex items-start gap-3">
                            {ad.thumbnailUrl ? (
                              // eslint-disable-next-line @next/next/img-element
                              <img
                                src={ad.thumbnailUrl}
                                alt={ad.adName}
                                className="h-20 w-20 shrink-0 rounded-xl border border-[#E5E0D5] object-cover"
                              />
                            ) : (
                              <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] text-[#666A6E]">
                                <ImageIcon className="h-6 w-6" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                    ad.effectiveStatus === "ACTIVE"
                                      ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                                      : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]"
                                  }`}
                                >
                                  {ad.effectiveStatus}
                                </span>
                                {isTop && (
                                  <span className="rounded-full bg-[#D97D16] px-2 py-0.5 text-[10px] font-bold text-white">
                                    Lowest CPL ★
                                  </span>
                                )}
                                {ad.ctaType && (
                                  <span className="rounded bg-[#FFF5E8] px-2 py-0.5 text-[10px] font-bold text-[#B8660C]">
                                    {ad.ctaType.replace(/_/g, " ")}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1.5 truncate text-xs font-bold text-[#2E3133]">
                                {ad.adName}
                              </div>
                              <div className="truncate text-[11px] text-[#666A6E]">
                                {ad.campaignName} • {ad.adAccountName}
                              </div>
                            </div>
                          </div>

                          {ad.title && (
                            <div className="text-xs font-bold text-[#B8660C]">{ad.title}</div>
                          )}
                          {ad.body && (
                            <p className="line-clamp-3 rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-3 text-[11.5px] leading-relaxed text-[#2E3133]">
                              {ad.body}
                            </p>
                          )}
                        </div>

                        <div className="mt-4 grid grid-cols-4 gap-2 rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-2.5 text-center text-[11px]">
                          <div>
                            <div className="text-[10px] text-[#666A6E]">Spend</div>
                            <div className="font-bold text-[#2E3133] tabular-nums">
                              {formatInr(ad.spend)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#666A6E]">Leads</div>
                            <div className="font-bold text-[#059669] tabular-nums">
                              {ad.metaLeads}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#666A6E]">CPL</div>
                            <div className="font-bold text-[#B8660C] tabular-nums">
                              {formatInr(ad.cpl)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#666A6E]">CTR</div>
                            <div className="font-bold text-[#2E3133] tabular-nums">
                              {ad.ctr}%
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>
          )}
        </>
      ) : null}
    </div>
  );
}
