"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CalendarDays,
  Download,
  Filter,
  IndianRupee,
  Megaphone,
  PauseCircle,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  TrendingUp,
} from "lucide-react";
import {
  EmptyState,
  PageHeader,
  SectionCard,
  SkeletonBlock,
} from "@/components/leadflow/ui";
import { HorizontalScrollTable } from "@/components/leadflow/HorizontalScrollTable";
import { CircleChart, getPaletteColor } from "@/components/CircleChart";

type SpendTabId = "campaigns" | "projects" | "creatives" | "platforms" | "daily-funnel";
type DatePreset = "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D" | "CUSTOM";

interface SpendReportResponse {
  summary: {
    hasInsightData: boolean;
    lastSyncedAt: string | null;
    includeGst: boolean;
    totalSpend: number;
    activeDailyBudget: number;
    totalImpressions: number;
    totalReach: number;
    totalClicks: number;
    overallCtrPct: number;
    totalMetaLeads: number;
    totalCrmLeads: number;
    totalQualified: number;
    totalConverted: number;
    overallCpl: number | null;
    overallCpql: number | null;
    overallCostPerBooking: number | null;
    totalWastedSpend: number;
    productiveSpend: number;
    qualRatePct: number;
  };
  campaignRows: Array<{
    campaignId: string;
    campaignName: string;
    adAccountName: string;
    projectName: string;
    effectiveStatus: string;
    dailyBudget: number | null;
    lifetimeBudget: number | null;
    spend: number;
    spendSharePct: number;
    impressions: number;
    reach: number;
    clicks: number;
    ctrPct: number;
    cpc: number | null;
    cpm: number | null;
    metaLeads: number;
    crmLeads: number;
    effectiveLeads: number;
    qualified: number;
    converted: number;
    disqualified: number;
    cpl: number | null;
    cpql: number | null;
    costPerBooking: number | null;
    qualRatePct: number;
    wastedSpend: number;
    recommendation:
      | "SCALE_UP"
      | "QUALITY_TRAP"
      | "PAUSE_WASTE"
      | "CREATIVE_CHECK"
      | "MONITOR";
  }>;
  projectBreakdown: Array<{
    projectName: string;
    spend: number;
    dailyBudget: number;
    spendSharePct: number;
    metaLeads: number;
    crmLeads: number;
    qualified: number;
    converted: number;
    disqualified: number;
    cpl: number | null;
    cpql: number | null;
    qualRatePct: number;
    revenueInr: number;
    roas: number | null;
  }>;
  adCreatives: Array<{
    adId: string;
    adName: string;
    campaignName: string;
    adSetName: string;
    projectName: string;
    spend: number;
    impressions: number;
    reach: number;
    clicks: number;
    ctrPct: number;
    frequency: number | null;
    fatigueAlert: boolean;
    metaLeads: number;
    crmLeads: number;
    qualified: number;
    converted: number;
    disqualified: number;
    qualRatePct: number;
    cpl: number | null;
    cpql: number | null;
  }>;
  platformBreakdown: Array<{
    platform: string;
    label: string;
    spend: number;
    spendSharePct: number;
    impressions: number;
    clicks: number;
    ctrPct: number;
    metaLeads: number;
    crmLeads: number;
    qualified: number;
    converted: number;
    qualRatePct: number;
    cpl: number | null;
    cpql: number | null;
  }>;
  dailyTrend: Array<{
    date: string;
    spend: number;
    impressions: number;
    clicks: number;
    metaLeads: number;
    crmLeads: number;
    qualified: number;
    converted: number;
    cpl: number | null;
    cpql: number | null;
  }>;
  availableProjects: string[];
  adAccounts: Array<{ id: string; name: string }>;
}

function fmtInr(val: number | null | undefined): string {
  if (val === null || val === undefined) return "—";
  return `₹${val.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escape = (val: string | number) => {
    const s = String(val ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    headers.map(escape).join(","),
    ...rows.map((r) => r.map(escape).join(",")),
  ].join("\n");
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function RecommendationBadge({
  rec,
}: {
  rec: SpendReportResponse["campaignRows"][number]["recommendation"];
}) {
  const map: Record<
    typeof rec,
    { label: string; cls: string }
  > = {
    SCALE_UP: {
      label: "Scale Up (Winner)",
      cls: "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]",
    },
    QUALITY_TRAP: {
      label: "Quality Trap",
      cls: "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]",
    },
    PAUSE_WASTE: {
      label: "Pause / Cut Waste",
      cls: "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]",
    },
    CREATIVE_CHECK: {
      label: "Check Creative (Low CTR)",
      cls: "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]",
    },
    MONITOR: {
      label: "Monitor",
      cls: "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]",
    },
  };
  const item = map[rec];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${item.cls}`}
    >
      {item.label}
    </span>
  );
}

export default function SpendAnalyticsPage() {
  const [data, setData] = useState<SpendReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [activeTab, setActiveTab] = useState<SpendTabId>("campaigns");
  const [datePreset, setDatePreset] = useState<DatePreset>("30D");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [adAccountFilter, setAdAccountFilter] = useState("");
  const [includeGst, setIncludeGst] = useState(false);
  const [pauseThreshold, setPauseThreshold] = useState("5000");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const applyDatePreset = useCallback((preset: DatePreset) => {
    setDatePreset(preset);
    const fmt = (d: Date) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d);
    const now = new Date();
    if (preset === "ALL") {
      setStartDate("");
      setEndDate("");
    } else if (preset === "TODAY") {
      const s = fmt(now);
      setStartDate(s);
      setEndDate(s);
    } else if (preset === "YESTERDAY") {
      const y = new Date(now.getTime() - 86_400_000);
      const s = fmt(y);
      setStartDate(s);
      setEndDate(s);
    } else if (preset === "7D") {
      const p = new Date(now.getTime() - 6 * 86_400_000);
      setStartDate(fmt(p));
      setEndDate(fmt(now));
    } else if (preset === "30D") {
      const p = new Date(now.getTime() - 29 * 86_400_000);
      setStartDate(fmt(p));
      setEndDate(fmt(now));
    }
  }, []);

  useEffect(() => {
    applyDatePreset("30D");
  }, [applyDatePreset]);

  const loadSpendReport = useCallback(async () => {
    setRefreshing(true);
    try {
      const params = new URLSearchParams({
        includeGst: String(includeGst),
        pauseThreshold: pauseThreshold || "5000",
      });
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);
      if (projectFilter) params.set("projectName", projectFilter);
      if (adAccountFilter) params.set("adAccountId", adAccountFilter);

      const res = await fetch(`/api/reports/spend?${params.toString()}`);
      if (!res.ok) throw new Error(`Failed to fetch spend report (${res.status})`);
      const json = (await res.json()) as SpendReportResponse;
      setData(json);
      window.dispatchEvent(new CustomEvent("leadflow:updated"));
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to load Meta spend report",
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [startDate, endDate, projectFilter, adAccountFilter, includeGst, pauseThreshold]);

  useEffect(() => {
    void loadSpendReport();
  }, [loadSpendReport]);

  const handleSyncInsights = async () => {
    if (syncing) return;
    setSyncing(true);
    setNotice(null);
    try {
      const res = await fetch("/api/meta/insights/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days: 30 }),
      });
      const json = (await res.json()) as {
        summary?: {
          adAccountsChecked: number;
          campaignRowsSynced: number;
          adRowsSynced: number;
          errors: string[];
        };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Insights sync failed");
      const s = json.summary;
      if (s?.errors?.length) {
        setNotice({ type: "err", text: `Partial sync warning: ${s.errors.join("; ")}` });
      } else {
        setNotice({
          type: "ok",
          text: `Synced last 30 days from ${s?.adAccountsChecked ?? 0} Ad Account(s): ${s?.campaignRowsSynced ?? 0} campaign rows, ${s?.adRowsSynced ?? 0} ad creative rows.`,
        });
      }
      await loadSpendReport();
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Meta spend sync failed",
      });
    } finally {
      setSyncing(false);
    }
  };

  const q = search.trim().toLowerCase();

  const filteredCampaigns = useMemo(() => {
    const list = data?.campaignRows ?? [];
    if (!q) return list;
    return list.filter(
      (c) =>
        c.campaignName.toLowerCase().includes(q) ||
        c.projectName.toLowerCase().includes(q) ||
        c.campaignId.toLowerCase().includes(q)
    );
  }, [data?.campaignRows, q]);

  const filteredCreatives = useMemo(() => {
    const list = data?.adCreatives ?? [];
    if (!q) return list;
    return list.filter(
      (a) =>
        a.adName.toLowerCase().includes(q) ||
        a.campaignName.toLowerCase().includes(q) ||
        a.projectName.toLowerCase().includes(q)
    );
  }, [data?.adCreatives, q]);

  const handleExportCsv = () => {
    if (!data) return;
    const stamp = new Date().toISOString().slice(0, 10);
    if (activeTab === "campaigns") {
      downloadCsv(
        `meta-campaign-spend-roi-${stamp}.csv`,
        [
          "Campaign",
          "Project",
          "Status",
          "Daily Budget",
          "Spend",
          "Spend Share %",
          "Impressions",
          "Clicks",
          "CTR %",
          "Meta Leads",
          "CRM Leads",
          "Qualified",
          "Converted",
          "Qual Rate %",
          "CPL",
          "CPQL",
          "Wasted Spend",
          "Recommendation",
        ],
        filteredCampaigns.map((c) => [
          c.campaignName,
          c.projectName,
          c.effectiveStatus,
          c.dailyBudget ?? "",
          c.spend,
          `${c.spendSharePct}%`,
          c.impressions,
          c.clicks,
          `${c.ctrPct}%`,
          c.metaLeads,
          c.crmLeads,
          c.qualified,
          c.converted,
          `${c.qualRatePct}%`,
          c.cpl ?? "",
          c.cpql ?? "",
          c.wastedSpend,
          c.recommendation,
        ])
      );
    } else if (activeTab === "projects") {
      downloadCsv(
        `meta-project-spend-roi-${stamp}.csv`,
        [
          "Project",
          "Spend",
          "Spend Share %",
          "Active Daily Budget",
          "Meta Leads",
          "CRM Leads",
          "Qualified",
          "Converted",
          "Qual Rate %",
          "CPL",
          "CPQL",
          "Booking Value",
          "ROAS",
        ],
        data.projectBreakdown.map((p) => [
          p.projectName,
          p.spend,
          `${p.spendSharePct}%`,
          p.dailyBudget,
          p.metaLeads,
          p.crmLeads,
          p.qualified,
          p.converted,
          `${p.qualRatePct}%`,
          p.cpl ?? "",
          p.cpql ?? "",
          p.revenueInr,
          p.roas ?? "",
        ])
      );
    } else if (activeTab === "creatives") {
      downloadCsv(
        `meta-ad-creatives-roi-${stamp}.csv`,
        [
          "Ad Name",
          "Campaign",
          "Ad Set",
          "Project",
          "Spend",
          "Impressions",
          "Reach",
          "Frequency",
          "Clicks",
          "CTR %",
          "CRM Leads",
          "Qualified",
          "Qual Rate %",
          "CPL",
          "CPQL",
          "Fatigue Alert",
        ],
        filteredCreatives.map((a) => [
          a.adName,
          a.campaignName,
          a.adSetName,
          a.projectName,
          a.spend,
          a.impressions,
          a.reach,
          a.frequency ?? "",
          a.clicks,
          `${a.ctrPct}%`,
          a.crmLeads,
          a.qualified,
          `${a.qualRatePct}%`,
          a.cpl ?? "",
          a.cpql ?? "",
          a.fatigueAlert ? "YES" : "NO",
        ])
      );
    } else if (activeTab === "platforms") {
      downloadCsv(
        `meta-platform-fb-ig-spend-${stamp}.csv`,
        [
          "Platform",
          "Spend",
          "Spend Share %",
          "Impressions",
          "Clicks",
          "CTR %",
          "Meta Leads",
          "CRM Leads",
          "Qualified",
          "Qual Rate %",
          "CPL",
          "CPQL",
        ],
        data.platformBreakdown.map((p) => [
          p.label,
          p.spend,
          `${p.spendSharePct}%`,
          p.impressions,
          p.clicks,
          `${p.ctrPct}%`,
          p.metaLeads,
          p.crmLeads,
          p.qualified,
          `${p.qualRatePct}%`,
          p.cpl ?? "",
          p.cpql ?? "",
        ])
      );
    } else {
      downloadCsv(
        `meta-daily-spend-trend-${stamp}.csv`,
        ["Date", "Spend", "Impressions", "Clicks", "Meta Leads", "CRM Leads", "Qualified", "Converted", "CPL", "CPQL"],
        data.dailyTrend.map((d) => [
          d.date,
          d.spend,
          d.impressions,
          d.clicks,
          d.metaLeads,
          d.crmLeads,
          d.qualified,
          d.converted,
          d.cpl ?? "",
          d.cpql ?? "",
        ])
      );
    }
  };

  const summary = data?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Meta Spend & ROI Analytics"
        subtitle="Real-time Meta Ads investment joined with LeadFlow & StrategicERP Analysis Parameters (CPL, CPQL, Wasted Spend & Scale Advisor)."
        actions={
          <>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncInsights()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing Meta Spend..." : "Sync Meta Spend (30d)"}
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6]"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadSpendReport()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </>
        }
      />

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            notice.type === "err"
              ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
              : "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
          }`}
        >
          {notice.text}
        </div>
      )}

      {!loading && summary && !summary.hasInsightData && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] p-4">
          <div>
            <h2 className="text-sm font-semibold text-[#2E3133]">
              Pull Meta Ads Spend &amp; Budget Data
            </h2>
            <p className="mt-0.5 text-xs text-[#666A6E]">
              Click <strong>Sync Meta Spend (30d)</strong> to pull campaign budgets, daily spend, ad creatives, and FB/IG breakdown from your connected Meta Ad Account.
            </p>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSyncInsights()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing..." : "Sync Meta Spend Now"}
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <SectionCard className="!p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#666A6E]">
            <Filter className="h-3.5 w-3.5 text-[#D97D16]" />
            Filters:
          </div>

          <select
            aria-label="Spend date preset"
            value={datePreset}
            onChange={(e) => applyDatePreset(e.target.value as DatePreset)}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-semibold text-[#2E3133]"
          >
            <option value="30D">Last 30 Days</option>
            <option value="7D">Last 7 Days</option>
            <option value="TODAY">Today</option>
            <option value="YESTERDAY">Yesterday</option>
            <option value="ALL">All Synced Dates</option>
            <option value="CUSTOM">Custom Range</option>
          </select>

          <div className="flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5 text-[#666A6E]" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setDatePreset("CUSTOM");
                setStartDate(e.target.value);
              }}
              aria-label="Start date"
              className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133]"
            />
            <span className="text-xs text-[#666A6E]">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setDatePreset("CUSTOM");
                setEndDate(e.target.value);
              }}
              aria-label="End date"
              className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133]"
            />
          </div>

          <select
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-semibold text-[#2E3133]"
          >
            <option value="">All Projects</option>
            {(data?.availableProjects ?? []).map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          {(data?.adAccounts ?? []).length > 1 && (
            <select
              aria-label="Filter by ad account"
              value={adAccountFilter}
              onChange={(e) => setAdAccountFilter(e.target.value)}
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-semibold text-[#2E3133]"
            >
              <option value="">All Ad Accounts</option>
              {data?.adAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-1.5 text-xs font-semibold text-[#2E3133]">
            <input
              type="checkbox"
              checked={includeGst}
              onChange={(e) => setIncludeGst(e.target.checked)}
              className="accent-[#D97D16]"
            />
            Include +18% GST
          </label>

          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[#666A6E]">Pause Waste ≥ ₹</span>
            <input
              type="number"
              min={500}
              step={500}
              value={pauseThreshold}
              onChange={(e) => setPauseThreshold(e.target.value)}
              aria-label="Pause waste threshold"
              className="w-20 rounded-lg border border-[#E5E0D5] bg-white px-2 py-1 text-xs font-semibold text-[#2E3133]"
            />
          </div>

          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#666A6E]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search campaign, ad, project..."
              className="w-full rounded-lg border border-[#E5E0D5] bg-white py-1.5 pl-8 pr-3 text-xs text-[#2E3133]"
            />
          </div>
        </div>
      </SectionCard>

      {/* Executive KPI Cards */}
      {loading && !summary ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="gp-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
              <span>Total Ad Spend {includeGst ? "(incl. GST)" : "(Raw)"}</span>
              <IndianRupee className="h-4 w-4 text-[#D97D16]" />
            </div>
            <div className="mt-2 text-2xl font-bold text-[#2E3133] tabular-nums">
              {fmtInr(summary?.totalSpend)}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              Active Daily Budget: <strong className="text-[#2E3133]">{fmtInr(summary?.activeDailyBudget)}</strong>
            </div>
          </div>

          <div className="gp-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
              <span>Cost per Qualified Lead (CPQL)</span>
              <TrendingUp className="h-4 w-4 text-[#D97D16]" />
            </div>
            <div className="mt-2 text-2xl font-bold text-[#D97D16] tabular-nums">
              {fmtInr(summary?.overallCpql)}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              Avg CPL: <strong className="text-[#2E3133]">{fmtInr(summary?.overallCpl)}</strong> • Cost/Booking: <strong>{fmtInr(summary?.overallCostPerBooking)}</strong>
            </div>
          </div>

          <div className="gp-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
              <span>ERP Qualified &amp; Booked</span>
              <Rocket className="h-4 w-4 text-[#059669]" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-[#059669] tabular-nums">
                {(summary?.totalQualified ?? 0) + (summary?.totalConverted ?? 0)}
              </span>
              <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-xs font-semibold text-[#059669]">
                {summary?.qualRatePct ?? 0}% qual
              </span>
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              CRM Leads: {summary?.totalCrmLeads ?? 0} • Meta Leads: {summary?.totalMetaLeads ?? 0}
            </div>
          </div>

          <div className="gp-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
              <span>Estimated Wasted Spend (Junk/Disq.)</span>
              <AlertTriangle className="h-4 w-4 text-[#E11D48]" />
            </div>
            <div className="mt-2 text-2xl font-bold text-[#E11D48] tabular-nums">
              {fmtInr(summary?.totalWastedSpend)}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              Productive Spend: <strong className="text-[#059669]">{fmtInr(summary?.productiveSpend)}</strong>
            </div>
          </div>
        </div>
      )}

      {/* Visual Presentation Circle Charts */}
      {summary?.hasInsightData && (
        <div className="grid gap-4 lg:grid-cols-3">
          <CircleChart
            title="Spend Share by Project"
            subtitle="Which property gets the highest investment"
            centerLabel="Spend ₹"
            slices={(data?.projectBreakdown ?? []).map((p, i) => ({
              label: p.projectName,
              value: Math.round(p.spend),
              color: getPaletteColor(i),
            }))}
          />
          <CircleChart
            title="Spend by Top Campaigns"
            subtitle="Top 6 investment campaigns"
            centerLabel="Spend ₹"
            slices={(data?.campaignRows ?? []).slice(0, 6).map((c, i) => ({
              label: c.campaignName,
              value: Math.round(c.spend),
              color: getPaletteColor(i),
            }))}
          />
          <CircleChart
            title="Facebook vs Instagram Spend"
            subtitle="Ad budget distribution across placements"
            centerLabel="Platform ₹"
            slices={(data?.platformBreakdown ?? []).map((p, i) => ({
              label: p.label,
              value: Math.round(p.spend),
              color: p.platform === "instagram" ? "#D97D16" : p.platform === "facebook" ? "#2563EB" : getPaletteColor(i),
            }))}
          />
        </div>
      )}

      {/* Report Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E0D5] pb-3">
        {[
          { id: "campaigns" as const, label: "1. Campaign Spend & Scale/Pause Advisor", icon: TrendingUp },
          { id: "projects" as const, label: "2. Project-Wise ROI", icon: IndianRupee },
          { id: "creatives" as const, label: "3. Ad Creative Winners & Fatigue", icon: Megaphone },
          { id: "platforms" as const, label: "4. FB vs IG Efficiency", icon: Radio },
          { id: "daily-funnel" as const, label: "5. Daily Spend & Funnel Drop-Off", icon: BarChart3 },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                active
                  ? "border border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                  : "border border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? "text-[#D97D16]" : ""}`} />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Campaign Investment & Scale/Pause */}
      {activeTab === "campaigns" && (
        <SectionCard
          title="Campaign Investment, CPQL & Action Advisor"
          subtitle="Ranked by highest Meta Spend. Compares cheap CPL vs real ERP CPQL and flags Scale Up / Quality Trap / Pause Waste."
        >
          {filteredCampaigns.length === 0 ? (
            <EmptyState
              title="No campaign spend data in this window"
              description="Click Sync Meta Spend (30d) above to fetch live budgets and ad spend from Meta Ads Manager."
            />
          ) : (
            <HorizontalScrollTable
              watchKey={filteredCampaigns.length}
              rightHint="More columns on right (Qual %, CPL, CPQL, Wasted Spend & Advisor)"
            >
              <table className="w-full min-w-[1380px] text-left text-xs">
                <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase text-[#666A6E]">
                  <tr>
                    <th className="px-3 py-3">Campaign &amp; Project</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3 text-right">Daily Budget</th>
                    <th className="px-3 py-3 text-right">Spend</th>
                    <th className="px-3 py-3 text-right">Share %</th>
                    <th className="px-3 py-3 text-right">Clicks / CTR</th>
                    <th className="px-3 py-3 text-right">Leads (Meta/CRM)</th>
                    <th className="px-3 py-3 text-right">Qualified</th>
                    <th className="px-3 py-3 text-right">Qual %</th>
                    <th className="px-3 py-3 text-right">CPL</th>
                    <th className="px-3 py-3 text-right">CPQL</th>
                    <th className="px-3 py-3 text-right">Wasted ₹</th>
                    <th className="px-3 py-3">Action Advisor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {filteredCampaigns.map((c) => (
                    <tr key={c.campaignId} className="hover:bg-[#FAF8F3]">
                      <td className="px-3 py-3">
                        <div className="max-w-[240px] truncate font-semibold text-[#2E3133]" title={c.campaignName}>
                          {c.campaignName}
                        </div>
                        <div className="text-[11px] text-[#666A6E]">{c.projectName}</div>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            c.effectiveStatus === "ACTIVE"
                              ? "bg-[#ECFDF5] text-[#059669]"
                              : "bg-[#F9F8F6] text-[#666A6E]"
                          }`}
                        >
                          {c.effectiveStatus}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#666A6E] tabular-nums">
                        {fmtInr(c.dailyBudget)}
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-[#2E3133] tabular-nums">
                        {fmtInr(c.spend)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#666A6E] tabular-nums">
                        {c.spendSharePct}%
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <div className="text-[#2E3133]">{c.clicks.toLocaleString("en-IN")}</div>
                        <div className="text-[11px] text-[#666A6E]">{c.ctrPct}% CTR</div>
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-[#2E3133] tabular-nums">
                        {c.metaLeads} / {c.crmLeads}
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-[#059669] tabular-nums">
                        {c.qualified + c.converted}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold text-[#D97D16] tabular-nums">
                        {c.qualRatePct}%
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#2E3133] tabular-nums">
                        {fmtInr(c.cpl)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-bold text-[#B8660C] tabular-nums">
                        {fmtInr(c.cpql)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[#E11D48] tabular-nums">
                        {c.wastedSpend > 0 ? fmtInr(c.wastedSpend) : "—"}
                      </td>
                      <td className="px-3 py-3">
                        <RecommendationBadge rec={c.recommendation} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </HorizontalScrollTable>
          )}
        </SectionCard>
      )}

      {/* Tab 2: Project-Wise ROI */}
      {activeTab === "projects" && (
        <SectionCard
          title="Project-Wise Investment & Return"
          subtitle="Total Meta ad spend, daily budget, CPQL, and booking ROAS grouped by real-estate project."
        >
          {(data?.projectBreakdown ?? []).length === 0 ? (
            <EmptyState title="No project spend data" description="Sync Meta Spend to populate project breakdowns." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-left text-xs">
                <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase text-[#666A6E]">
                  <tr>
                    <th className="px-3 py-3">Project Name</th>
                    <th className="px-3 py-3 text-right">Active Daily Budget</th>
                    <th className="px-3 py-3 text-right">Total Spend</th>
                    <th className="px-3 py-3 text-right">Share %</th>
                    <th className="px-3 py-3 text-right">CRM Leads</th>
                    <th className="px-3 py-3 text-right">Qualified</th>
                    <th className="px-3 py-3 text-right">Booked</th>
                    <th className="px-3 py-3 text-right">Qual %</th>
                    <th className="px-3 py-3 text-right">CPL</th>
                    <th className="px-3 py-3 text-right">CPQL</th>
                    <th className="px-3 py-3 text-right">ROAS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {data?.projectBreakdown.map((p) => (
                    <tr key={p.projectName} className="hover:bg-[#FAF8F3]">
                      <td className="px-3 py-3 font-semibold text-[#2E3133]">{p.projectName}</td>
                      <td className="px-3 py-3 text-right font-mono text-[#666A6E]">{fmtInr(p.dailyBudget)}</td>
                      <td className="px-3 py-3 text-right font-bold text-[#2E3133]">{fmtInr(p.spend)}</td>
                      <td className="px-3 py-3 text-right font-mono text-[#666A6E]">{p.spendSharePct}%</td>
                      <td className="px-3 py-3 text-right">{p.crmLeads || p.metaLeads}</td>
                      <td className="px-3 py-3 text-right font-semibold text-[#D97D16]">{p.qualified}</td>
                      <td className="px-3 py-3 text-right font-semibold text-[#059669]">{p.converted}</td>
                      <td className="px-3 py-3 text-right font-semibold">{p.qualRatePct}%</td>
                      <td className="px-3 py-3 text-right font-mono">{fmtInr(p.cpl)}</td>
                      <td className="px-3 py-3 text-right font-mono font-bold text-[#B8660C]">{fmtInr(p.cpql)}</td>
                      <td className="px-3 py-3 text-right font-mono text-[#059669]">
                        {p.roas !== null ? `${p.roas}x` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {/* Tab 3: Ad Creative Winners & Fatigue */}
      {activeTab === "creatives" && (
        <SectionCard
          title="Ad Creative Winners & Fatigue Detector"
          subtitle="Tracks individual ad spend, reach, frequency, CTR, and true ERP CPQL."
        >
          {filteredCreatives.length === 0 ? (
            <EmptyState title="No ad-level data synced yet" description="Click Sync Meta Spend (30d) to load creative insights." />
          ) : (
            <HorizontalScrollTable watchKey={filteredCreatives.length}>
              <table className="w-full min-w-[1200px] text-left text-xs">
                <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase text-[#666A6E]">
                  <tr>
                    <th className="px-3 py-3">Ad Creative</th>
                    <th className="px-3 py-3">Campaign / Ad Set</th>
                    <th className="px-3 py-3 text-right">Spend</th>
                    <th className="px-3 py-3 text-right">Reach / Freq</th>
                    <th className="px-3 py-3 text-right">CTR</th>
                    <th className="px-3 py-3 text-right">CRM Leads</th>
                    <th className="px-3 py-3 text-right">Qualified</th>
                    <th className="px-3 py-3 text-right">Qual %</th>
                    <th className="px-3 py-3 text-right">CPL</th>
                    <th className="px-3 py-3 text-right">CPQL</th>
                    <th className="px-3 py-3">Health</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {filteredCreatives.map((a) => (
                    <tr key={a.adId} className="hover:bg-[#FAF8F3]">
                      <td className="px-3 py-3">
                        <div className="max-w-[220px] truncate font-semibold text-[#2E3133]" title={a.adName}>
                          {a.adName}
                        </div>
                        <div className="text-[11px] text-[#666A6E]">{a.projectName}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="max-w-[200px] truncate text-[#2E3133]">{a.campaignName}</div>
                        <div className="max-w-[200px] truncate text-[11px] text-[#666A6E]">{a.adSetName}</div>
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-[#2E3133]">{fmtInr(a.spend)}</td>
                      <td className="px-3 py-3 text-right">
                        <div>{a.reach.toLocaleString("en-IN")}</div>
                        <div className="text-[11px] text-[#666A6E]">Freq: {a.frequency ?? "—"}</div>
                      </td>
                      <td className="px-3 py-3 text-right">{a.ctrPct}%</td>
                      <td className="px-3 py-3 text-right">{a.crmLeads || a.metaLeads}</td>
                      <td className="px-3 py-3 text-right font-bold text-[#059669]">{a.qualified + a.converted}</td>
                      <td className="px-3 py-3 text-right font-semibold text-[#D97D16]">{a.qualRatePct}%</td>
                      <td className="px-3 py-3 text-right font-mono">{fmtInr(a.cpl)}</td>
                      <td className="px-3 py-3 text-right font-mono font-bold text-[#B8660C]">{fmtInr(a.cpql)}</td>
                      <td className="px-3 py-3">
                        {a.fatigueAlert ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#FECDD3] bg-[#FFF1F2] px-2.5 py-0.5 text-[11px] font-semibold text-[#E11D48]">
                            <PauseCircle className="h-3 w-3" />
                            Fatigue Alert
                          </span>
                        ) : (
                          <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#059669]">
                            Healthy
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </HorizontalScrollTable>
          )}
        </SectionCard>
      )}

      {/* Tab 4: FB vs IG Efficiency */}
      {activeTab === "platforms" && (
        <SectionCard
          title="Facebook vs Instagram Spend & Quality Efficiency"
          subtitle="Compares Meta Spend distribution with LeadFlow's FB / IG platform attribution."
        >
          {(data?.platformBreakdown ?? []).length === 0 ? (
            <EmptyState title="No platform breakdown synced yet" description="Click Sync Meta Spend (30d) to load FB vs IG insights." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase text-[#666A6E]">
                  <tr>
                    <th className="px-3 py-3">Platform</th>
                    <th className="px-3 py-3 text-right">Spend</th>
                    <th className="px-3 py-3 text-right">Share %</th>
                    <th className="px-3 py-3 text-right">Impressions</th>
                    <th className="px-3 py-3 text-right">Clicks / CTR</th>
                    <th className="px-3 py-3 text-right">Meta Leads</th>
                    <th className="px-3 py-3 text-right">CRM Leads</th>
                    <th className="px-3 py-3 text-right">Qualified</th>
                    <th className="px-3 py-3 text-right">Qual %</th>
                    <th className="px-3 py-3 text-right">CPL</th>
                    <th className="px-3 py-3 text-right">CPQL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {data?.platformBreakdown.map((p) => (
                    <tr key={p.platform} className="hover:bg-[#FAF8F3]">
                      <td className="px-3 py-3 font-semibold text-[#2E3133]">{p.label}</td>
                      <td className="px-3 py-3 text-right font-bold">{fmtInr(p.spend)}</td>
                      <td className="px-3 py-3 text-right font-mono">{p.spendSharePct}%</td>
                      <td className="px-3 py-3 text-right">{p.impressions.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-3 text-right">{p.clicks.toLocaleString("en-IN")} ({p.ctrPct}%)</td>
                      <td className="px-3 py-3 text-right">{p.metaLeads}</td>
                      <td className="px-3 py-3 text-right">{p.crmLeads}</td>
                      <td className="px-3 py-3 text-right font-bold text-[#059669]">{p.qualified + p.converted}</td>
                      <td className="px-3 py-3 text-right font-semibold text-[#D97D16]">{p.qualRatePct}%</td>
                      <td className="px-3 py-3 text-right font-mono">{fmtInr(p.cpl)}</td>
                      <td className="px-3 py-3 text-right font-mono font-bold text-[#B8660C]">{fmtInr(p.cpql)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {/* Tab 5: Daily Trend & Funnel */}
      {activeTab === "daily-funnel" && (
        <div className="space-y-6">
          <SectionCard
            title="Full Media-to-ERP Conversion Funnel"
            subtitle="End-to-end drop-off from Ad Impressions to StrategicERP Booked units."
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: "Impressions", val: (summary?.totalImpressions ?? 0).toLocaleString("en-IN") },
                { label: "Link Clicks", val: `${(summary?.totalClicks ?? 0).toLocaleString("en-IN")} (${summary?.overallCtrPct ?? 0}%)` },
                { label: "Meta Leads", val: String(summary?.totalMetaLeads ?? 0) },
                { label: "LeadFlow Captured", val: String(summary?.totalCrmLeads ?? 0) },
                { label: "ERP Qualified", val: String(summary?.totalQualified ?? 0) },
                { label: "Converted / Booked", val: String(summary?.totalConverted ?? 0) },
              ].map((step) => (
                <div key={step.label} className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-3.5 text-center">
                  <div className="text-[11px] font-semibold uppercase text-[#666A6E]">{step.label}</div>
                  <div className="mt-1.5 text-lg font-bold text-[#2E3133] tabular-nums">{step.val}</div>
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Daily Spend vs Lead Quality Trend">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase text-[#666A6E]">
                  <tr>
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5 text-right">Spend</th>
                    <th className="px-3 py-2.5 text-right">Impressions</th>
                    <th className="px-3 py-2.5 text-right">Clicks</th>
                    <th className="px-3 py-2.5 text-right">Meta Leads</th>
                    <th className="px-3 py-2.5 text-right">CRM Leads</th>
                    <th className="px-3 py-2.5 text-right">Qualified</th>
                    <th className="px-3 py-2.5 text-right">CPL</th>
                    <th className="px-3 py-2.5 text-right">CPQL</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {(data?.dailyTrend ?? []).map((d) => (
                    <tr key={d.date} className="hover:bg-[#FAF8F3]">
                      <td className="px-3 py-2.5 font-mono font-semibold text-[#2E3133]">{d.date}</td>
                      <td className="px-3 py-2.5 text-right font-bold">{fmtInr(d.spend)}</td>
                      <td className="px-3 py-2.5 text-right">{d.impressions.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2.5 text-right">{d.clicks.toLocaleString("en-IN")}</td>
                      <td className="px-3 py-2.5 text-right">{d.metaLeads}</td>
                      <td className="px-3 py-2.5 text-right">{d.crmLeads}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-[#059669]">{d.qualified + d.converted}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{fmtInr(d.cpl)}</td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-[#B8660C]">{fmtInr(d.cpql)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
