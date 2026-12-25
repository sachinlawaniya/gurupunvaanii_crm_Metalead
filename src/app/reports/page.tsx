"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  BarChart3,
  Clock,
  CopyCheck,
  DatabaseZap,
  Download,
  Filter,
  IndianRupee,
  Layers,
  Megaphone,
  PieChart,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Table2,
  TrendingUp,
} from "lucide-react";
import { CircleChart, getPaletteColor } from "@/components/CircleChart";
import {
  DonutGridSkeleton,
  KpiGridSkeleton,
  TableSkeleton,
} from "@/components/leadflow/ui";
import { readClientCache, writeClientCache } from "@/lib/client-cache";

type ReportTabId =
  | "platform-comparison"
  | "project-summary"
  | "funnel-tat"
  | "budget-intent"
  | "creative-form"
  | "erp-audit"
  | "capi-signal"
  | "duplicates-health"
  | "hourly-arrival";

interface ReportsResponse {
  availableProjects: string[];
  platformComparison: {
    summary: {
      total: number;
      qualified: number;
      converted: number;
      qualifiedTotal: number;
      disqualified: number;
      inProcess: number;
      qualifyRatePct: number;
      decidedQualifyRatePct: number;
    };
    platforms: Array<{
      platformKey: string;
      platformLabel: string;
      filterParam: string;
      total: number;
      sharePct: number;
      inProcess: number;
      qualified: number;
      converted: number;
      qualifiedTotal: number;
      disqualified: number;
      decidedCount: number;
      qualifyRatePct: number;
      decidedQualifyRatePct: number;
      disqRatePct: number;
      erpSynced: number;
      erpSyncRatePct: number;
      capiSynced: number;
    }>;
    projectByPlatform: Array<{
      key: string;
      projectName: string;
      platformKey: string;
      platformLabel: string;
      filterParam: string;
      total: number;
      inProcess: number;
      qualified: number;
      converted: number;
      qualifiedTotal: number;
      disqualified: number;
      qualifyRatePct: number;
    }>;
    websiteWarning: string | null;
  };
  projectSummary: Array<{
    key: string;
    projectName: string;
    campaignName: string;
    formName: string;
    erpSourceName: string;
    total: number;
    raw: number;
    qualified: number;
    disqualified: number;
    converted: number;
    qualRatePct: number;
    convRatePct: number;
  }>;
  funnelTat: {
    total: number;
    raw: number;
    qualified: number;
    disqualified: number;
    converted: number;
    totalValueInr: number;
    avgHoursToQualify: number | null;
    avgHoursToConvert: number | null;
    projectFunnel: Array<{
      projectName: string;
      total: number;
      raw: number;
      qualified: number;
      disqualified: number;
      converted: number;
      revenueInr: number;
    }>;
  };
  intentInsights: {
    budgetSlabs: Array<{
      key: string;
      projectName: string;
      budgetSlab: string;
      total: number;
      qualified: number;
      converted: number;
      qualRatePct: number;
    }>;
    intentQuestions: Array<{
      key: string;
      projectName: string;
      question: string;
      answer: string;
      total: number;
    }>;
  };
  creativePerformance: Array<{
    key: string;
    adName: string;
    campaignName: string;
    formId: string;
    formName: string;
    projectName: string;
    total: number;
    qualified: number;
    disqualified: number;
    converted: number;
    qualRatePct: number;
    disqRatePct: number;
  }>;
  erpAudit: {
    total: number;
    synced: number;
    skipped: number;
    pending: number;
    failed: number;
    dlqCount: number;
    successRatePct: number;
    avgSyncSeconds: number | null;
    totalForms: number;
    mappedActiveForms: number;
    unmappedForms: number;
    recentErrors: Array<{
      leadgenId: string;
      name: string;
      projectName: string;
      formName: string;
      attempts: number;
      lastError: string;
      createdAt: string;
    }>;
  };
  capiReport: {
    eligible: number;
    synced: number;
    pending: number;
    failed: number;
    totalEventsSent: number;
    signalRatePct: number;
    byCampaign: Array<{
      campaignName: string;
      eligible: number;
      synced: number;
      pending: number;
      failed: number;
      eventsSent: number;
    }>;
  };
  ingestionHealth: {
    duplicateContacts: Array<{
      contact: string;
      names: string;
      count: number;
      projects: string;
      campaigns: string;
      latestAt: string;
    }>;
    duplicateLeadInstances: number;
    webhookSummary: {
      total: number;
      processed: number;
      queued: number;
      rejected: number;
      failed: number;
      avgLatencyMs: number | null;
    };
    latestRateLimit: {
      endpoint: string;
      callCount: number;
      totalCputime: number;
      totalTime: number;
      recordedAt: string;
    } | null;
  };
  arrivalPattern: {
    byHour: Array<{
      hour: number;
      label: string;
      total: number;
      qualified: number;
      converted: number;
    }>;
    byWeekday: Array<{
      weekday: string;
      total: number;
      qualified: number;
      converted: number;
    }>;
    peakHourLabel: string;
    peakWeekdayLabel: string;
  };
  pivotMatrix: {
    projects: string[];
    rows: Array<{
      dateKey: string;
      dateLabel: string;
      counts: Record<string, number>;
      total: number;
    }>;
    columnTotals: Record<string, number>;
    grandTotal: number;
  };
  domesticVsNri: {
    india: number;
    international: number;
    unknown: number;
  };
}

const REPORT_TABS: Array<{
  id: ReportTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "platform-comparison", label: "1. Platform Comparison", icon: Layers },
  { id: "project-summary", label: "2. Project & Campaign", icon: BarChart3 },
  { id: "funnel-tat", label: "3. Funnel & TAT", icon: TrendingUp },
  { id: "budget-intent", label: "4. Budget & Intent", icon: IndianRupee },
  { id: "creative-form", label: "5. Ad & Form Quality", icon: Megaphone },
  { id: "erp-audit", label: "6. ERP Sync Audit", icon: DatabaseZap },
  { id: "capi-signal", label: "7. Meta CAPI Signal", icon: Sparkles },
  { id: "duplicates-health", label: "8. Duplicates & Health", icon: CopyCheck },
  { id: "hourly-arrival", label: "9. Hourly & Weekday", icon: Clock },
];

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

export default function ReportsPage() {
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ReportTabId>("platform-comparison");
  const [datePreset, setDatePreset] = useState<
    "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D" | "CUSTOM"
  >("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [projectName, setProjectName] = useState("");
  const [search, setSearch] = useState("");
  const [presentationMode, setPresentationMode] = useState(false);
  const [fourthCircleMode, setFourthCircleMode] = useState<"ERP" | "GEO">("ERP");

  const applyDatePreset = (
    preset: "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D" | "CUSTOM"
  ) => {
    setDatePreset(preset);
    const fmt = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };
    const now = new Date();
    if (preset === "ALL") {
      setStartDate("");
      setEndDate("");
    } else if (preset === "TODAY") {
      const t = fmt(now);
      setStartDate(t);
      setEndDate(t);
    } else if (preset === "YESTERDAY") {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      const s = fmt(y);
      setStartDate(s);
      setEndDate(s);
    } else if (preset === "7D") {
      const p = new Date(now);
      p.setDate(p.getDate() - 6);
      setStartDate(fmt(p));
      setEndDate(fmt(now));
    } else if (preset === "30D") {
      const p = new Date(now);
      p.setDate(p.getDate() - 29);
      setStartDate(fmt(p));
      setEndDate(fmt(now));
    }
  };

  const loadReports = useCallback(
    async (forceRefresh = false) => {
      const cacheKey = `reports:${startDate || "all"}:${endDate || "all"}:${projectName || "all"}`;
      if (!forceRefresh) {
        const cached = readClientCache<ReportsResponse>(cacheKey);
        if (cached) {
          setData(cached);
          setLoading(false);
        }
      }
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (startDate) {
          params.set("startDate", new Date(`${startDate}T00:00:00`).toISOString());
        }
        if (endDate) {
          params.set("endDate", new Date(`${endDate}T23:59:59.999`).toISOString());
        }
        if (projectName) {
          params.set("projectName", projectName);
        }
        if (forceRefresh) {
          params.set("refresh", "1");
        }

        const res = await fetch(`/api/reports?${params.toString()}`);
        const json = (await res.json()) as ReportsResponse & { error?: string };
        if (!res.ok) {
          throw new Error(json.error ?? "Failed to load reports");
        }
        writeClientCache(cacheKey, json);
        setData(json);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load reports");
      } finally {
        setLoading(false);
      }
    },
    [startDate, endDate, projectName]
  );

  useEffect(() => {
    void loadReports(false);
  }, [loadReports]);

  const q = search.trim().toLowerCase();

  const filteredPlatformRows = useMemo(() => {
    const list = data?.platformComparison.platforms ?? [];
    if (!q) return list;
    return list.filter((r) => r.platformLabel.toLowerCase().includes(q));
  }, [data, q]);

  const filteredProjectByPlatform = useMemo(() => {
    const list = data?.platformComparison.projectByPlatform ?? [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.projectName.toLowerCase().includes(q) ||
        r.platformLabel.toLowerCase().includes(q)
    );
  }, [data, q]);

  const filteredProjectSummary = useMemo(() => {
    const list = data?.projectSummary ?? [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.projectName.toLowerCase().includes(q) ||
        r.campaignName.toLowerCase().includes(q) ||
        r.formName.toLowerCase().includes(q) ||
        r.erpSourceName.toLowerCase().includes(q)
    );
  }, [data, q]);

  const filteredCreativePerf = useMemo(() => {
    const list = data?.creativePerformance ?? [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.adName.toLowerCase().includes(q) ||
        r.campaignName.toLowerCase().includes(q) ||
        r.formName.toLowerCase().includes(q) ||
        r.projectName.toLowerCase().includes(q)
    );
  }, [data, q]);

  const filteredBudgets = useMemo(() => {
    const list = data?.intentInsights.budgetSlabs ?? [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.projectName.toLowerCase().includes(q) ||
        r.budgetSlab.toLowerCase().includes(q)
    );
  }, [data, q]);

  const filteredIntentQuestions = useMemo(() => {
    const list = data?.intentInsights.intentQuestions ?? [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.projectName.toLowerCase().includes(q) ||
        r.question.toLowerCase().includes(q) ||
        r.answer.toLowerCase().includes(q)
    );
  }, [data, q]);

  const filteredDuplicates = useMemo(() => {
    const list = data?.ingestionHealth.duplicateContacts ?? [];
    if (!q) return list;
    return list.filter(
      (r) =>
        r.contact.toLowerCase().includes(q) ||
        r.names.toLowerCase().includes(q) ||
        r.projects.toLowerCase().includes(q) ||
        r.campaigns.toLowerCase().includes(q)
    );
  }, [data, q]);

  const handleExportActiveCsv = () => {
    if (!data) return;
    const stamp = new Date().toISOString().slice(0, 10);

    if (presentationMode) {
      const projects = data.pivotMatrix.projects;
      downloadCsv(
        `pivot-date-x-project-${stamp}.csv`,
        ["Date (IST)", ...projects, "Row Total"],
        [
          ...data.pivotMatrix.rows.map((r) => [
            r.dateLabel,
            ...projects.map((p) => r.counts[p] ?? 0),
            r.total,
          ]),
          [
            "Grand Total",
            ...projects.map((p) => data.pivotMatrix.columnTotals[p] ?? 0),
            data.pivotMatrix.grandTotal,
          ],
        ]
      );
      return;
    }

    if (activeTab === "platform-comparison") {
      downloadCsv(
        `report-platform-comparison-${stamp}.csv`,
        [
          "Platform",
          "Total Leads",
          "Share %",
          "Qualified",
          "Converted",
          "Not Qualified (Disqualified)",
          "In Progress",
          "Qualify Rate %",
          "Decided Qualify Rate %",
          "Not Qualify Rate %",
          "ERP Synced",
          "Meta CAPI Sent",
        ],
        filteredPlatformRows.map((r) => [
          r.platformLabel,
          r.total,
          `${r.sharePct}%`,
          r.qualified,
          r.converted,
          r.disqualified,
          r.inProcess,
          `${r.qualifyRatePct}%`,
          `${r.decidedQualifyRatePct}%`,
          `${r.disqRatePct}%`,
          r.erpSynced,
          r.capiSynced,
        ])
      );
      return;
    }

    if (activeTab === "project-summary") {
      downloadCsv(
        `report-project-campaign-${stamp}.csv`,
        [
          "Project Name",
          "Campaign",
          "Form Name",
          "ERP Source Name",
          "Total",
          "In Progress",
          "Qualified",
          "Disqualified",
          "Converted",
          "Qual Rate %",
          "Conv Rate %",
        ],
        filteredProjectSummary.map((r) => [
          r.projectName,
          r.campaignName,
          r.formName,
          r.erpSourceName,
          r.total,
          r.raw,
          r.qualified,
          r.disqualified,
          r.converted,
          `${r.qualRatePct}%`,
          `${r.convRatePct}%`,
        ])
      );
    } else if (activeTab === "funnel-tat") {
      downloadCsv(
        `report-funnel-tat-${stamp}.csv`,
        ["Project Name", "Total", "In Progress", "Qualified", "Disqualified", "Converted", "Revenue INR"],
        data.funnelTat.projectFunnel.map((r) => [
          r.projectName,
          r.total,
          r.raw,
          r.qualified,
          r.disqualified,
          r.converted,
          r.revenueInr,
        ])
      );
    } else if (activeTab === "budget-intent") {
      downloadCsv(
        `report-budget-intent-${stamp}.csv`,
        ["Project Name", "Budget Slab", "Total Leads", "Qualified", "Converted", "Qual Rate %"],
        filteredBudgets.map((r) => [
          r.projectName,
          r.budgetSlab,
          r.total,
          r.qualified,
          r.converted,
          `${r.qualRatePct}%`,
        ])
      );
    } else if (activeTab === "creative-form") {
      downloadCsv(
        `report-ad-form-performance-${stamp}.csv`,
        [
          "Project Name",
          "Campaign",
          "Ad Name",
          "Form Name",
          "Total",
          "Qualified",
          "Disqualified",
          "Converted",
          "Qual Rate %",
          "Disq Rate %",
        ],
        filteredCreativePerf.map((r) => [
          r.projectName,
          r.campaignName,
          r.adName,
          r.formName,
          r.total,
          r.qualified,
          r.disqualified,
          r.converted,
          `${r.qualRatePct}%`,
          `${r.disqRatePct}%`,
        ])
      );
    } else if (activeTab === "erp-audit") {
      downloadCsv(
        `report-erp-errors-${stamp}.csv`,
        ["Leadgen ID", "Name", "Project Name", "Form Name", "Attempts", "Last Error", "Created At"],
        data.erpAudit.recentErrors.map((r) => [
          r.leadgenId,
          r.name,
          r.projectName,
          r.formName,
          r.attempts,
          r.lastError,
          r.createdAt,
        ])
      );
    } else if (activeTab === "capi-signal") {
      downloadCsv(
        `report-capi-signal-${stamp}.csv`,
        ["Campaign Name", "Eligible", "Synced", "Pending", "Failed", "Events Sent"],
        data.capiReport.byCampaign.map((r) => [
          r.campaignName,
          r.eligible,
          r.synced,
          r.pending,
          r.failed,
          r.eventsSent,
        ])
      );
    } else if (activeTab === "duplicates-health") {
      downloadCsv(
        `report-duplicate-contacts-${stamp}.csv`,
        ["Contact", "Names", "Submissions", "Projects", "Campaigns", "Latest At"],
        filteredDuplicates.map((r) => [
          r.contact,
          r.names,
          r.count,
          r.projects,
          r.campaigns,
          r.latestAt,
        ])
      );
    } else if (activeTab === "hourly-arrival") {
      downloadCsv(
        `report-hourly-arrival-${stamp}.csv`,
        ["Hour (IST)", "Total Leads", "Qualified", "Converted"],
        data.arrivalPattern.byHour.map((r) => [r.label, r.total, r.qualified, r.converted])
      );
    }
  };

  const maxHourTotal = useMemo(
    () => Math.max(1, ...(data?.arrivalPattern.byHour.map((h) => h.total) ?? [1])),
    [data]
  );

  const maxWeekdayTotal = useMemo(
    () => Math.max(1, ...(data?.arrivalPattern.byWeekday.map((w) => w.total) ?? [1])),
    [data]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[#2E3133] sm:text-[30px]">
            Reports
          </h1>
          <p className="mt-1 text-sm text-[#666A6E]">
            Executive reports, visual charts, pivot tables, and CSV exports • Scope:{" "}
            <strong className="text-[#2E3133]">
              {projectName || "All Projects"} •{" "}
              {datePreset === "ALL"
                ? "All Time"
                : datePreset === "CUSTOM"
                  ? `${startDate || "..."} to ${endDate || "..."}`
                  : datePreset}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/spend-analytics"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3.5 py-2 text-xs font-semibold text-[#B8660C] hover:bg-[#FDE6C4]"
          >
            <IndianRupee className="h-3.5 w-3.5 text-[#D97D16]" />
            Meta Spend &amp; ROI
          </Link>
          <button
            type="button"
            onClick={() => setPresentationMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold shadow-xs transition-colors ${
              presentationMode
                ? "bg-[#2E3133] text-white hover:bg-[#1E2022]"
                : "border border-[#2E3133] bg-[#2E3133] text-white hover:bg-[#1E2022]"
            }`}
          >
            {presentationMode ? (
              <>
                <Table2 className="h-3.5 w-3.5 text-[#F0CFA3]" />
                Back to Tabular Reports
              </>
            ) : (
              <>
                <PieChart className="h-3.5 w-3.5 text-[#F0CFA3]" />
                Executive Visual Deck
              </>
            )}
          </button>
          {presentationMode && (
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6]"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / PDF
            </button>
          )}
          <button
            type="button"
            disabled={!data}
            onClick={handleExportActiveCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3.5 py-2 text-xs font-semibold text-[#B8660C] hover:bg-[#FDE6C4] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReports(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Global Filters */}
      <div className="no-print gp-card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#666A6E]">
            <Filter className="h-3.5 w-3.5 text-[#D97D16]" />
            Filters:
          </div>

          <select
            value={datePreset}
            onChange={(e) =>
              applyDatePreset(
                e.target.value as "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D" | "CUSTOM"
              )
            }
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-medium text-[#2E3133]"
          >
            <option value="ALL">All Dates</option>
            <option value="TODAY">Today</option>
            <option value="YESTERDAY">Yesterday</option>
            <option value="7D">Last 7 Days</option>
            <option value="30D">Last 30 Days</option>
            <option value="CUSTOM">Custom Range</option>
          </select>

          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setDatePreset("CUSTOM");
                setStartDate(e.target.value);
              }}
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
              className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133]"
            />
          </div>

          <select
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-medium text-[#2E3133]"
          >
            <option value="">All Projects</option>
            {(data?.availableProjects ?? []).map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
            <option value="Unmapped Project">Unmapped Project</option>
          </select>

          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-3 top-2 h-3.5 w-3.5 text-[#666A6E]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter rows in active report..."
              className="w-full rounded-lg border border-[#E5E0D5] bg-white py-1.5 pl-8 pr-3 text-xs text-[#2E3133] placeholder-[#666A6E] focus:border-[#D97D16] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* 9 Report Switcher Tabs */}
      {!presentationMode && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {REPORT_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition-colors ${
                  active
                    ? "border-[#D97D16] bg-[#FFF5E8] text-[#B8660C] shadow-xs"
                    : "border-[#E5E0D5] bg-white text-[#666A6E] hover:bg-[#FAF8F3] hover:text-[#2E3133]"
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? "text-[#D97D16]" : "text-[#666A6E]"}`} />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#E11D48]">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="space-y-6">
          <KpiGridSkeleton count={4} />
          <DonutGridSkeleton count={2} />
          <TableSkeleton rows={6} cols={8} />
        </div>
      ) : !data ? null : presentationMode ? (
        <div className="space-y-6">
          {/* Executive Presentation KPI Strip */}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
              <div className="text-xs font-medium text-[#666A6E]">Total Leads</div>
              <div className="mt-1 text-2xl font-bold text-[#2E3133]">{data.funnelTat.total}</div>
              <div className="mt-1 text-xs text-[#666A6E]">
                Across {data.pivotMatrix.projects.length} project(s)
              </div>
            </div>
            <div className="rounded-xl border border-[#F0CFA3] bg-[#FFFDF8] p-4 shadow-xs">
              <div className="text-xs font-medium text-[#B8660C]">Qualified + Converted</div>
              <div className="mt-1 text-2xl font-bold text-[#D97D16]">
                {data.funnelTat.qualified + data.funnelTat.converted}
              </div>
              <div className="mt-1 text-xs text-[#666A6E]">
                {data.funnelTat.total > 0
                  ? `${Math.round(((data.funnelTat.qualified + data.funnelTat.converted) / data.funnelTat.total) * 100)}% qualification rate`
                  : "0% qualification rate"}
              </div>
            </div>
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 shadow-xs">
              <div className="text-xs font-medium text-[#059669]">ERP Synced</div>
              <div className="mt-1 text-2xl font-bold text-[#059669]">{data.erpAudit.synced}</div>
              <div className="mt-1 text-xs text-[#059669]">
                Skipped: {data.erpAudit.skipped} | Failed: {data.erpAudit.failed}
              </div>
            </div>
            <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
              <div className="text-xs font-medium text-[#666A6E]">Peak Lead Hour (IST)</div>
              <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                {data.arrivalPattern.peakHourLabel}
              </div>
              <div className="mt-1 text-xs text-[#666A6E]">
                Top Day: {data.arrivalPattern.peakWeekdayLabel}
              </div>
            </div>
          </div>

          {/* 4 Circle / Donut Graphs */}
          <div className="grid gap-5 lg:grid-cols-2">
            <CircleChart
              title="1. Project-Wise Lead Share"
              subtitle="Hover any slice to inspect project count & share %"
              centerLabel="All Leads"
              slices={data.pivotMatrix.projects.map((proj, idx) => ({
                label: proj,
                value: data.pivotMatrix.columnTotals[proj] ?? 0,
                color: getPaletteColor(idx),
              }))}
            />

            <CircleChart
              title="2. Funnel Stage Breakdown"
              subtitle="In Progress vs Qualified vs Converted vs Disqualified"
              centerLabel="Pipeline"
              slices={[
                { label: "IN PROGRESS", value: data.funnelTat.raw, color: "#D97D16" },
                { label: "QUALIFIED", value: data.funnelTat.qualified, color: "#D97D16" },
                { label: "CONVERTED", value: data.funnelTat.converted, color: "#059669" },
                { label: "DISQUALIFIED", value: data.funnelTat.disqualified, color: "#94A3B8" },
              ]}
            />

            <CircleChart
              title="3. Customer Budget Bracket Share"
              subtitle="Based on Meta Lead Form budget responses"
              centerLabel="Responses"
              emptyText="No budget answers in selected range"
              slices={(() => {
                const agg = new Map<string, number>();
                for (const b of data.intentInsights.budgetSlabs) {
                  agg.set(b.budgetSlab, (agg.get(b.budgetSlab) ?? 0) + b.total);
                }
                return Array.from(agg.entries())
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 8)
                  .map(([label, value], idx) => ({
                    label,
                    value,
                    color: getPaletteColor(idx),
                  }));
              })()}
            />

            <div className="relative">
              <div className="absolute right-4 top-4 z-10 inline-flex rounded-lg border border-[#E5E0D5] bg-[#F9F8F6] p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setFourthCircleMode("ERP")}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    fourthCircleMode === "ERP"
                      ? "bg-[#D97D16] text-white"
                      : "text-[#666A6E] hover:text-[#2E3133]"
                  }`}
                >
                  ERP Sync
                </button>
                <button
                  type="button"
                  onClick={() => setFourthCircleMode("GEO")}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    fourthCircleMode === "GEO"
                      ? "bg-[#D97D16] text-white"
                      : "text-[#666A6E] hover:text-[#2E3133]"
                  }`}
                >
                  India vs NRI
                </button>
              </div>
              {fourthCircleMode === "ERP" ? (
                <CircleChart
                  title="4. StrategicERP Sync Mix"
                  subtitle="Synced vs Skipped vs Pending vs Failed"
                  centerLabel="ERP"
                  slices={[
                    { label: "SYNCED", value: data.erpAudit.synced, color: "#059669" },
                    { label: "SKIPPED", value: data.erpAudit.skipped, color: "#94A3B8" },
                    { label: "PENDING", value: data.erpAudit.pending, color: "#D97D16" },
                    { label: "FAILED", value: data.erpAudit.failed, color: "#E11D48" },
                  ]}
                />
              ) : (
                <CircleChart
                  title="4. Domestic (+91) vs NRI"
                  subtitle="Lead geography split by phone country code"
                  centerLabel="Buyers"
                  slices={[
                    { label: "India (+91)", value: data.domesticVsNri.india, color: "#D97D16" },
                    {
                      label: "International / NRI",
                      value: data.domesticVsNri.international,
                      color: "#2563EB",
                    },
                    { label: "Unknown", value: data.domesticVsNri.unknown, color: "#94A3B8" },
                  ]}
                />
              )}
            </div>
          </div>

          {/* Interactive Date x Project Pivot Matrix */}
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#2E3133]">
                  Date × Project Pivot Matrix (IST)
                </h2>
                <p className="text-xs text-[#666A6E]">
                  Daily lead count across each project — darker amber cells highlight peak volume.
                </p>
              </div>
              <span className="text-xs font-medium text-[#666A6E]">
                {data.pivotMatrix.rows.length} day(s) | Grand Total: {data.pivotMatrix.grandTotal}
              </span>
            </div>

            <div className="erp-scroll overflow-x-auto rounded-lg border border-[#E5E0D5]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                  <tr>
                    <th className="sticky left-0 z-10 bg-[#F9F8F6] px-3 py-2.5">Date (IST)</th>
                    {data.pivotMatrix.projects.map((proj) => (
                      <th key={proj} className="min-w-[130px] px-3 py-2.5 text-right">
                        {proj}
                      </th>
                    ))}
                    <th className="bg-[#FFF5E8] px-3 py-2.5 text-right font-bold text-[#B8660C]">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {data.pivotMatrix.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={data.pivotMatrix.projects.length + 2}
                        className="py-8 text-center text-[#666A6E]"
                      >
                        No leads in selected range.
                      </td>
                    </tr>
                  ) : (
                    data.pivotMatrix.rows
                      .filter((r) => !q || r.dateLabel.toLowerCase().includes(q))
                      .map((row) => {
                        const maxCell = Math.max(
                          1,
                          ...Object.values(row.counts)
                        );
                        return (
                          <tr key={row.dateKey} className="hover:bg-[#FAF8F3]">
                            <td className="sticky left-0 bg-white px-3 py-2.5 font-semibold text-[#2E3133] whitespace-nowrap">
                              {row.dateLabel}
                            </td>
                            {data.pivotMatrix.projects.map((proj) => {
                              const val = row.counts[proj] ?? 0;
                              const intensity = val > 0 ? Math.max(0.12, val / maxCell) : 0;
                              return (
                                <td
                                  key={proj}
                                  className="px-3 py-2.5 text-right font-mono"
                                  style={
                                    val > 0
                                      ? {
                                          backgroundColor: `rgba(217, 125, 22, ${
                                            Math.min(0.28, intensity * 0.25)
                                          })`,
                                        }
                                      : undefined
                                  }
                                >
                                  <span
                                    className={
                                      val > 0
                                        ? "font-semibold text-[#2E3133]"
                                        : "text-[#B8AFA0]"
                                    }
                                  >
                                    {val > 0 ? val : "—"}
                                  </span>
                                </td>
                              );
                            })}
                            <td className="bg-[#FFFDF8] px-3 py-2.5 text-right font-mono font-bold text-[#B8660C]">
                              {row.total}
                            </td>
                          </tr>
                        );
                      })
                  )}
                </tbody>
                {data.pivotMatrix.rows.length > 0 && (
                  <tfoot className="border-t-2 border-[#E5E0D5] bg-[#F9F8F6] font-bold text-[#2E3133]">
                    <tr>
                      <td className="sticky left-0 bg-[#F9F8F6] px-3 py-2.5">Grand Total</td>
                      {data.pivotMatrix.projects.map((proj) => (
                        <td key={proj} className="px-3 py-2.5 text-right font-mono">
                          {data.pivotMatrix.columnTotals[proj] ?? 0}
                        </td>
                      ))}
                      <td className="bg-[#FFF5E8] px-3 py-2.5 text-right font-mono text-[#B8660C]">
                        {data.pivotMatrix.grandTotal}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* TAB 1: Platform Comparison Report (Meta FB/IG + SEO + Google Ads + Meta Website) */}
          {activeTab === "platform-comparison" && (
            <div className="space-y-5">
              {data.platformComparison.websiteWarning && (
                <div className="rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] px-4 py-2.5 text-xs font-medium text-[#7A4409]">
                  Website MySQL note: {data.platformComparison.websiteWarning} (showing Meta CRM metrics).
                </div>
              )}

              {/* Summary Strip */}
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs font-medium text-[#666A6E]">Total Leads (All Platforms)</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133] tabular-nums">
                    {data.platformComparison.summary.total}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    Across {data.platformComparison.platforms.length} active channel(s)
                  </div>
                </div>
                <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 shadow-xs">
                  <div className="text-xs font-medium text-[#059669]">Qualified + Converted</div>
                  <div className="mt-1 text-2xl font-bold text-[#059669] tabular-nums">
                    {data.platformComparison.summary.qualifiedTotal}
                  </div>
                  <div className="mt-1 text-xs text-[#059669]">
                    {data.platformComparison.summary.qualifyRatePct}% overall •{" "}
                    {data.platformComparison.summary.decidedQualifyRatePct}% of decided
                  </div>
                </div>
                <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4 shadow-xs">
                  <div className="text-xs font-medium text-[#E11D48]">Not Qualified (Disqualified)</div>
                  <div className="mt-1 text-2xl font-bold text-[#E11D48] tabular-nums">
                    {data.platformComparison.summary.disqualified}
                  </div>
                  <div className="mt-1 text-xs text-[#E11D48]">
                    {data.platformComparison.summary.total > 0
                      ? `${Math.round((data.platformComparison.summary.disqualified / data.platformComparison.summary.total) * 100)}% of total leads`
                      : "0% of total leads"}
                  </div>
                </div>
                <div className="rounded-xl border border-[#F0CFA3] bg-[#FFFDF8] p-4 shadow-xs">
                  <div className="text-xs font-medium text-[#B8660C]">In Progress (Follow-Up)</div>
                  <div className="mt-1 text-2xl font-bold text-[#D97D16] tabular-nums">
                    {data.platformComparison.summary.inProcess}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    Pending sales qualification feedback
                  </div>
                </div>
              </div>

              {/* Side-by-Side Comparison Donuts */}
              <div className="grid gap-5 lg:grid-cols-2">
                <CircleChart
                  title="Total Leads by Platform"
                  subtitle="Volume share across Meta FB, Meta IG, SEO, Meta Website & Google Ads"
                  centerLabel="All Platforms"
                  slices={data.platformComparison.platforms.map((p, idx) => ({
                    label: p.platformLabel,
                    value: p.total,
                    color: getPaletteColor(idx),
                  }))}
                />
                <CircleChart
                  title="Qualified + Converted by Platform"
                  subtitle="Which platform delivers the highest number of qualified buyers"
                  centerLabel="Qualified"
                  emptyText="No qualified leads in this filter range yet"
                  slices={data.platformComparison.platforms
                    .filter((p) => p.qualifiedTotal > 0)
                    .map((p, idx) => ({
                      label: p.platformLabel,
                      value: p.qualifiedTotal,
                      color: getPaletteColor(idx),
                    }))}
                />
              </div>

              {/* Platform Comparison Matrix */}
              <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#2E3133]">
                      Platform-Wise Qualification Comparison
                    </h2>
                    <p className="text-xs text-[#666A6E]">
                      Total leads, Qualified, Converted, Not Qualified (Disqualified), In Progress, aur Qualification Rate % har channel ke liye.
                    </p>
                  </div>
                  <span className="text-xs font-medium text-[#666A6E]">
                    {filteredPlatformRows.length} platforms
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[920px] text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2.5">Platform / Channel</th>
                        <th className="px-3 py-2.5 text-right">Total Leads</th>
                        <th className="px-3 py-2.5 text-right">Share %</th>
                        <th className="px-3 py-2.5 text-right text-[#D97D16]">Qualified</th>
                        <th className="px-3 py-2.5 text-right text-[#059669]">Converted</th>
                        <th className="px-3 py-2.5 text-right text-[#E11D48]">Not Qualified</th>
                        <th className="px-3 py-2.5 text-right">In Progress</th>
                        <th className="px-3 py-2.5 text-right">Qualify %</th>
                        <th className="px-3 py-2.5 text-right" title="Qualified / (Qualified + Not Qualified), excluding In Progress">
                          Decided Qual %
                        </th>
                        <th className="px-3 py-2.5 text-right">Not Qual %</th>
                        <th className="px-3 py-2.5 text-right">ERP Synced</th>
                        <th className="px-3 py-2.5 text-right">CAPI Sent</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {filteredPlatformRows.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="py-8 text-center text-[#666A6E]">
                            No platform records found.
                          </td>
                        </tr>
                      ) : (
                        filteredPlatformRows.map((p) => (
                          <tr key={p.platformKey} className="hover:bg-[#FAF8F3]">
                            <td className="px-3 py-2.5 font-semibold text-[#2E3133]">
                              <Link
                                href={`/lead-dashboard?platform=${encodeURIComponent(p.filterParam)}`}
                                className="hover:text-[#D97D16] hover:underline"
                              >
                                {p.platformLabel}
                              </Link>
                            </td>
                            <td className="px-3 py-2.5 text-right font-bold text-[#2E3133] tabular-nums">
                              {p.total}
                            </td>
                            <td className="px-3 py-2.5 text-right text-[#666A6E] tabular-nums">
                              {p.sharePct}%
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold text-[#D97D16] tabular-nums">
                              {p.qualified}
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold text-[#059669] tabular-nums">
                              {p.converted}
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold text-[#E11D48] tabular-nums">
                              {p.disqualified}
                            </td>
                            <td className="px-3 py-2.5 text-right text-[#666A6E] tabular-nums">
                              {p.inProcess}
                            </td>
                            <td className="px-3 py-2.5 text-right font-bold text-[#B8660C] tabular-nums">
                              {p.qualifyRatePct}%
                            </td>
                            <td className="px-3 py-2.5 text-right font-semibold text-[#059669] tabular-nums">
                              {p.decidedCount > 0 ? `${p.decidedQualifyRatePct}%` : "—"}
                            </td>
                            <td className="px-3 py-2.5 text-right text-[#E11D48] tabular-nums">
                              {p.disqRatePct}%
                            </td>
                            <td className="px-3 py-2.5 text-right text-[#2E3133] tabular-nums">
                              {p.erpSynced} ({p.erpSyncRatePct}%)
                            </td>
                            <td className="px-3 py-2.5 text-right font-medium text-[#059669] tabular-nums">
                              {p.capiSynced}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {filteredPlatformRows.length > 0 && (
                      <tfoot className="border-t-2 border-[#E5E0D5] bg-[#F9F8F6] font-bold text-[#2E3133]">
                        <tr>
                          <td className="px-3 py-2.5">Grand Total</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {data.platformComparison.summary.total}
                          </td>
                          <td className="px-3 py-2.5 text-right">100%</td>
                          <td className="px-3 py-2.5 text-right text-[#D97D16] tabular-nums">
                            {data.platformComparison.summary.qualified}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#059669] tabular-nums">
                            {data.platformComparison.summary.converted}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#E11D48] tabular-nums">
                            {data.platformComparison.summary.disqualified}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#666A6E] tabular-nums">
                            {data.platformComparison.summary.inProcess}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#B8660C] tabular-nums">
                            {data.platformComparison.summary.qualifyRatePct}%
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#059669] tabular-nums">
                            {data.platformComparison.summary.decidedQualifyRatePct}%
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#E11D48] tabular-nums">
                            {data.platformComparison.summary.total > 0
                              ? `${Math.round((data.platformComparison.summary.disqualified / data.platformComparison.summary.total) * 100)}%`
                              : "0%"}
                          </td>
                          <td className="px-3 py-2.5 text-right">—</td>
                          <td className="px-3 py-2.5 text-right">—</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>

              {/* Project × Platform Comparison */}
              <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-[#2E3133]">
                      Project × Platform Breakdown
                    </h2>
                    <p className="text-xs text-[#666A6E]">
                      Har project me Meta FB, Meta IG, SEO, Meta Website, aur Google Ads se kitni leads qualify aur not-qualify huin.
                    </p>
                  </div>
                  <span className="text-xs font-medium text-[#666A6E]">
                    {filteredProjectByPlatform.length} rows
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2.5">Project Name</th>
                        <th className="px-3 py-2.5">Platform</th>
                        <th className="px-3 py-2.5 text-right">Total Leads</th>
                        <th className="px-3 py-2.5 text-right text-[#D97D16]">Qualified</th>
                        <th className="px-3 py-2.5 text-right text-[#059669]">Converted</th>
                        <th className="px-3 py-2.5 text-right text-[#E11D48]">Not Qualified</th>
                        <th className="px-3 py-2.5 text-right">In Progress</th>
                        <th className="px-3 py-2.5 text-right">Qualify %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {filteredProjectByPlatform.map((r) => (
                        <tr key={r.key} className="hover:bg-[#FAF8F3]">
                          <td className="px-3 py-2.5 font-semibold text-[#2E3133]">
                            {r.projectName}
                          </td>
                          <td className="px-3 py-2.5 text-[#666A6E]">{r.platformLabel}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-[#2E3133] tabular-nums">
                            {r.total}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[#D97D16] tabular-nums">
                            {r.qualified}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[#059669] tabular-nums">
                            {r.converted}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[#E11D48] tabular-nums">
                            {r.disqualified}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#666A6E] tabular-nums">
                            {r.inProcess}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-[#B8660C] tabular-nums">
                            {r.qualifyRatePct}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Project & Campaign Summary */}
          {activeTab === "project-summary" && (
            <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-[#2E3133]">
                    Report 1: Project &amp; Campaign-Wise Lead Summary
                  </h2>
                  <p className="text-xs text-[#666A6E]">
                    Lead volume, qualification rate, and conversion rate across every Project, Campaign, and Form.
                  </p>
                </div>
                <span className="text-xs font-medium text-[#666A6E]">
                  {filteredProjectSummary.length} rows
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                    <tr>
                      <th className="px-3 py-2.5">Project Name</th>
                      <th className="px-3 py-2.5">Campaign</th>
                      <th className="px-3 py-2.5">Form / ERP Source</th>
                      <th className="px-3 py-2.5 text-right">Total</th>
                      <th className="px-3 py-2.5 text-right">In Progress</th>
                      <th className="px-3 py-2.5 text-right">Qualified</th>
                      <th className="px-3 py-2.5 text-right">Disqualified</th>
                      <th className="px-3 py-2.5 text-right">Converted</th>
                      <th className="px-3 py-2.5 text-right">Qual %</th>
                      <th className="px-3 py-2.5 text-right">Conv %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E0D5]">
                    {filteredProjectSummary.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-8 text-center text-[#666A6E]">
                          No matching records.
                        </td>
                      </tr>
                    ) : (
                      filteredProjectSummary.map((r) => (
                        <tr key={r.key} className="hover:bg-[#FAF8F3]">
                          <td className="px-3 py-2.5 font-semibold text-[#2E3133]">
                            {r.projectName}
                          </td>
                          <td className="px-3 py-2.5 text-[#2E3133]">{r.campaignName}</td>
                          <td className="px-3 py-2.5">
                            <div className="font-medium text-[#2E3133]">{r.formName}</div>
                            <div className="font-mono text-[10px] text-[#666A6E]">
                              {r.erpSourceName}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold text-[#2E3133]">
                            {r.total}
                          </td>
                          <td className="px-3 py-2.5 text-right text-[#666A6E]">{r.raw}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[#D97D16]">
                            {r.qualified}
                          </td>
                          <td className="px-3 py-2.5 text-right text-stone-500">
                            {r.disqualified}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[#059669]">
                            {r.converted}
                          </td>
                          <td className="px-3 py-2.5 text-right font-medium text-[#B8660C]">
                            {r.qualRatePct}%
                          </td>
                          <td className="px-3 py-2.5 text-right font-medium text-[#059669]">
                            {r.convRatePct}%
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: Funnel & Conversion TAT */}
          {activeTab === "funnel-tat" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Total Pipeline Leads</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                    {data.funnelTat.total}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    In Progress: {data.funnelTat.raw} | Disq: {data.funnelTat.disqualified}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#B8660C]">Avg Time to Qualify</div>
                  <div className="mt-1 text-2xl font-bold text-[#D97D16]">
                    {data.funnelTat.avgHoursToQualify !== null
                      ? `${data.funnelTat.avgHoursToQualify} hrs`
                      : "—"}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    Qualified: {data.funnelTat.qualified}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#059669]">Avg Time to Convert</div>
                  <div className="mt-1 text-2xl font-bold text-[#059669]">
                    {data.funnelTat.avgHoursToConvert !== null
                      ? `${data.funnelTat.avgHoursToConvert} hrs`
                      : "—"}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    Converted: {data.funnelTat.converted}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Tracked Conversion Value</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                    ₹{data.funnelTat.totalValueInr.toLocaleString("en-IN")}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">From converted/qualified leads</div>
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
                <h2 className="mb-3 text-sm font-semibold text-[#2E3133]">
                  Project-Wise Funnel Breakdown
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2.5">Project Name</th>
                        <th className="px-3 py-2.5 text-right">Total</th>
                        <th className="px-3 py-2.5 text-right">In Progress</th>
                        <th className="px-3 py-2.5 text-right">Qualified</th>
                        <th className="px-3 py-2.5 text-right">Disqualified</th>
                        <th className="px-3 py-2.5 text-right">Converted</th>
                        <th className="px-3 py-2.5 text-right">Pipeline Value (INR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {data.funnelTat.projectFunnel.map((p) => (
                        <tr key={p.projectName} className="hover:bg-[#FAF8F3]">
                          <td className="px-3 py-2.5 font-semibold text-[#2E3133]">
                            {p.projectName}
                          </td>
                          <td className="px-3 py-2.5 text-right font-bold">{p.total}</td>
                          <td className="px-3 py-2.5 text-right text-[#666A6E]">{p.raw}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[#D97D16]">
                            {p.qualified}
                          </td>
                          <td className="px-3 py-2.5 text-right text-stone-500">
                            {p.disqualified}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold text-[#059669]">
                            {p.converted}
                          </td>
                          <td className="px-3 py-2.5 text-right font-medium text-[#2E3133]">
                            ₹{p.revenueInr.toLocaleString("en-IN")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: Budget & Intent Insights */}
          {activeTab === "budget-intent" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
                <h2 className="mb-1 text-sm font-semibold text-[#2E3133]">
                  Report 3A: Budget Slab Distribution
                </h2>
                <p className="mb-3 text-xs text-[#666A6E]">
                  Lead volume and qualification quality grouped by Meta Lead Form budget brackets.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2">Project</th>
                        <th className="px-3 py-2">Budget Bracket</th>
                        <th className="px-3 py-2 text-right">Leads</th>
                        <th className="px-3 py-2 text-right">Qual</th>
                        <th className="px-3 py-2 text-right">Qual %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {filteredBudgets.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-[#666A6E]">
                            No budget responses recorded yet.
                          </td>
                        </tr>
                      ) : (
                        filteredBudgets.map((b) => (
                          <tr key={b.key} className="hover:bg-[#FAF8F3]">
                            <td className="px-3 py-2 font-medium text-[#2E3133]">
                              {b.projectName}
                            </td>
                            <td className="px-3 py-2 font-semibold text-[#B8660C]">
                              {b.budgetSlab}
                            </td>
                            <td className="px-3 py-2 text-right font-bold">{b.total}</td>
                            <td className="px-3 py-2 text-right text-[#D97D16]">
                              {b.qualified + b.converted}
                            </td>
                            <td className="px-3 py-2 text-right">{b.qualRatePct}%</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
                <h2 className="mb-1 text-sm font-semibold text-[#2E3133]">
                  Report 3B: Location &amp; Custom Question Responses
                </h2>
                <p className="mb-3 text-xs text-[#666A6E]">
                  Preferred location and other custom form question responses by project.
                </p>
                <div className="max-h-[420px] overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2">Project</th>
                        <th className="px-3 py-2">Question</th>
                        <th className="px-3 py-2">Answer</th>
                        <th className="px-3 py-2 text-right">Leads</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {filteredIntentQuestions.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-[#666A6E]">
                            No custom intent questions recorded.
                          </td>
                        </tr>
                      ) : (
                        filteredIntentQuestions.map((item) => (
                          <tr key={item.key} className="hover:bg-[#FAF8F3]">
                            <td className="px-3 py-2 font-medium text-[#2E3133]">
                              {item.projectName}
                            </td>
                            <td className="max-w-[180px] truncate px-3 py-2 text-[#666A6E]" title={item.question}>
                              {item.question}
                            </td>
                            <td className="px-3 py-2 font-medium text-[#2E3133]">
                              {item.answer}
                            </td>
                            <td className="px-3 py-2 text-right font-bold">{item.total}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: Ad Creative & Form Quality */}
          {activeTab === "creative-form" && (
            <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-[#2E3133]">
                  Report 4: Ad Creative &amp; Form Quality Comparison
                </h2>
                <p className="text-xs text-[#666A6E]">
                  Compare Ad creatives and Lead Forms by qualification rate vs disqualification rate.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                    <tr>
                      <th className="px-3 py-2.5">Project</th>
                      <th className="px-3 py-2.5">Campaign</th>
                      <th className="px-3 py-2.5">Ad Name</th>
                      <th className="px-3 py-2.5">Form Name</th>
                      <th className="px-3 py-2.5 text-right">Total</th>
                      <th className="px-3 py-2.5 text-right">Qualified</th>
                      <th className="px-3 py-2.5 text-right">Disqualified</th>
                      <th className="px-3 py-2.5 text-right">Converted</th>
                      <th className="px-3 py-2.5 text-right">Qual %</th>
                      <th className="px-3 py-2.5 text-right">Disq %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E0D5]">
                    {filteredCreativePerf.map((r) => (
                      <tr key={r.key} className="hover:bg-[#FAF8F3]">
                        <td className="px-3 py-2.5 font-semibold text-[#2E3133]">
                          {r.projectName}
                        </td>
                        <td className="px-3 py-2.5 text-[#2E3133]">{r.campaignName}</td>
                        <td className="px-3 py-2.5 text-[#2E3133]">{r.adName}</td>
                        <td className="px-3 py-2.5 text-[#666A6E]">{r.formName}</td>
                        <td className="px-3 py-2.5 text-right font-bold">{r.total}</td>
                        <td className="px-3 py-2.5 text-right font-semibold text-[#D97D16]">
                          {r.qualified}
                        </td>
                        <td className="px-3 py-2.5 text-right text-stone-500">
                          {r.disqualified}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold text-[#059669]">
                          {r.converted}
                        </td>
                        <td className="px-3 py-2.5 text-right font-medium text-[#B8660C]">
                          {r.qualRatePct}%
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#E11D48]">
                          {r.disqRatePct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: ERP Sync Audit */}
          {activeTab === "erp-audit" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">ERP Synced</div>
                  <div className="mt-1 text-2xl font-bold text-[#059669]">
                    {data.erpAudit.synced}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    {data.erpAudit.successRatePct}% of eligible
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Skipped (Unmapped)</div>
                  <div className="mt-1 text-2xl font-bold text-[#666A6E]">
                    {data.erpAudit.skipped}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">ERP push OFF</div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#E11D48]">Failed / DLQ</div>
                  <div className="mt-1 text-2xl font-bold text-[#E11D48]">
                    {data.erpAudit.failed}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    DLQ: {data.erpAudit.dlqCount} | Pending: {data.erpAudit.pending}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Avg Delivery Time</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                    {data.erpAudit.avgSyncSeconds !== null
                      ? `${data.erpAudit.avgSyncSeconds}s`
                      : "—"}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">Ingestion to ERP</div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#B8660C]">Active Mapped Forms</div>
                  <div className="mt-1 text-2xl font-bold text-[#D97D16]">
                    {data.erpAudit.mappedActiveForms} / {data.erpAudit.totalForms}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    {data.erpAudit.unmappedForms} unmapped
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
                <h2 className="mb-3 text-sm font-semibold text-[#2E3133]">
                  Recent ERP Sync Errors
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2">Lead</th>
                        <th className="px-3 py-2">Project / Form</th>
                        <th className="px-3 py-2 text-right">Attempts</th>
                        <th className="px-3 py-2">Last Error</th>
                        <th className="px-3 py-2">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {data.erpAudit.recentErrors.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-[#666A6E]">
                            No ERP sync errors in selected range.
                          </td>
                        </tr>
                      ) : (
                        data.erpAudit.recentErrors.map((e) => (
                          <tr key={e.leadgenId} className="hover:bg-[#FAF8F3]">
                            <td className="px-3 py-2">
                              <div className="font-semibold text-[#2E3133]">{e.name}</div>
                              <div className="font-mono text-[10px] text-[#666A6E]">
                                {e.leadgenId}
                              </div>
                            </td>
                            <td className="px-3 py-2">
                              <div className="font-medium">{e.projectName}</div>
                              <div className="text-[#666A6E]">{e.formName}</div>
                            </td>
                            <td className="px-3 py-2 text-right">{e.attempts}</td>
                            <td className="max-w-[260px] truncate px-3 py-2 text-[#E11D48]" title={e.lastError}>
                              {e.lastError}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap text-[#666A6E]">
                              {new Date(e.createdAt).toLocaleString("en-IN")}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: Meta CAPI Signal */}
          {activeTab === "capi-signal" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">CAPI Eligible Leads</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                    {data.capiReport.eligible}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">Qualified + Converted</div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#059669]">CAPI Synced</div>
                  <div className="mt-1 text-2xl font-bold text-[#059669]">
                    {data.capiReport.synced}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    {data.capiReport.signalRatePct}% signal coverage
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#B8660C]">Pending / Failed</div>
                  <div className="mt-1 text-2xl font-bold text-[#D97D16]">
                    {data.capiReport.pending} / {data.capiReport.failed}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">Needs CAPI delivery</div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Total CAPI Events Sent</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                    {data.capiReport.totalEventsSent}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">CRM feedback signals</div>
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
                <h2 className="mb-3 text-sm font-semibold text-[#2E3133]">
                  Campaign-Wise Meta CAPI Delivery
                </h2>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2.5">Campaign</th>
                        <th className="px-3 py-2.5 text-right">Eligible</th>
                        <th className="px-3 py-2.5 text-right">Synced</th>
                        <th className="px-3 py-2.5 text-right">Pending</th>
                        <th className="px-3 py-2.5 text-right">Failed</th>
                        <th className="px-3 py-2.5 text-right">Events Sent</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {data.capiReport.byCampaign.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-[#666A6E]">
                            No Qualified/Converted leads in selected range yet.
                          </td>
                        </tr>
                      ) : (
                        data.capiReport.byCampaign.map((c) => (
                          <tr key={c.campaignName} className="hover:bg-[#FAF8F3]">
                            <td className="px-3 py-2.5 font-semibold text-[#2E3133]">
                              {c.campaignName}
                            </td>
                            <td className="px-3 py-2.5 text-right font-bold">{c.eligible}</td>
                            <td className="px-3 py-2.5 text-right text-[#059669]">{c.synced}</td>
                            <td className="px-3 py-2.5 text-right text-[#D97D16]">{c.pending}</td>
                            <td className="px-3 py-2.5 text-right text-[#E11D48]">{c.failed}</td>
                            <td className="px-3 py-2.5 text-right">{c.eventsSent}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 7: Duplicates & Ingestion Health */}
          {activeTab === "duplicates-health" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Repeat Contacts</div>
                  <div className="mt-1 text-2xl font-bold text-[#D97D16]">
                    {data.ingestionHealth.duplicateContacts.length}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    {data.ingestionHealth.duplicateLeadInstances} total submissions
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Meta Webhooks Logged</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                    {data.ingestionHealth.webhookSummary.total}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    Processed: {data.ingestionHealth.webhookSummary.processed} | Failed:{" "}
                    {data.ingestionHealth.webhookSummary.failed}
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Avg Webhook Latency</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                    {data.ingestionHealth.webhookSummary.avgLatencyMs !== null
                      ? `${data.ingestionHealth.webhookSummary.avgLatencyMs} ms`
                      : "—"}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">Target &lt; 200 ms</div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Meta API Call Usage</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                    {data.ingestionHealth.latestRateLimit
                      ? `${data.ingestionHealth.latestRateLimit.callCount}%`
                      : "—"}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    {data.ingestionHealth.latestRateLimit
                      ? `CPU: ${data.ingestionHealth.latestRateLimit.totalCputime}%`
                      : "No rate-limit logs yet"}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
                <div className="mb-3 flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#D97D16]" />
                  <h2 className="text-sm font-semibold text-[#2E3133]">
                    Duplicate / Repeat Buyer Submissions (Same Phone / Email)
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-2">Phone / Email</th>
                        <th className="px-3 py-2">Lead Names</th>
                        <th className="px-3 py-2 text-right">Times Submitted</th>
                        <th className="px-3 py-2">Projects</th>
                        <th className="px-3 py-2">Campaigns</th>
                        <th className="px-3 py-2">Latest Submission</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {filteredDuplicates.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-[#666A6E]">
                            No duplicate contacts found in selected range.
                          </td>
                        </tr>
                      ) : (
                        filteredDuplicates.map((d) => (
                          <tr key={d.contact} className="hover:bg-[#FAF8F3]">
                            <td className="px-3 py-2 font-mono font-semibold text-[#2E3133]">
                              {d.contact}
                            </td>
                            <td className="px-3 py-2 text-[#2E3133]">{d.names}</td>
                            <td className="px-3 py-2 text-right font-bold text-[#D97D16]">
                              {d.count}x
                            </td>
                            <td className="px-3 py-2 text-[#666A6E]">{d.projects}</td>
                            <td className="max-w-[220px] truncate px-3 py-2 text-[#666A6E]" title={d.campaigns}>
                              {d.campaigns}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap text-[#666A6E]">
                              {new Date(d.latestAt).toLocaleString("en-IN")}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 8: Hourly & Weekday Arrival */}
          {activeTab === "hourly-arrival" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Peak Lead Hour (IST)</div>
                  <div className="mt-1 text-2xl font-bold text-[#D97D16]">
                    {data.arrivalPattern.peakHourLabel}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">
                    Best hour for instant calling team coverage
                  </div>
                </div>
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
                  <div className="text-xs text-[#666A6E]">Peak Lead Day</div>
                  <div className="mt-1 text-2xl font-bold text-[#2E3133]">
                    {data.arrivalPattern.peakWeekdayLabel}
                  </div>
                  <div className="mt-1 text-xs text-[#666A6E]">Highest volume weekday</div>
                </div>
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
                  <h2 className="mb-3 text-sm font-semibold text-[#2E3133]">
                    Hour-of-Day Distribution (IST)
                  </h2>
                  <div className="space-y-2">
                    {data.arrivalPattern.byHour.map((h) => (
                      <div key={h.hour} className="flex items-center gap-3 text-xs">
                        <span className="w-12 font-mono text-[#666A6E]">{h.label}</span>
                        <div className="h-3 flex-1 overflow-hidden rounded-full bg-[#F9F8F6]">
                          <div
                            className="h-full rounded-full bg-[#D97D16]"
                            style={{ width: `${Math.round((h.total / maxHourTotal) * 100)}%` }}
                          />
                        </div>
                        <span className="w-10 text-right font-semibold text-[#2E3133]">
                          {h.total}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
                  <h2 className="mb-3 text-sm font-semibold text-[#2E3133]">
                    Day-of-Week Lead Volume
                  </h2>
                  <div className="space-y-3">
                    {data.arrivalPattern.byWeekday.map((w) => (
                      <div key={w.weekday} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#2E3133]">{w.weekday}</span>
                          <span className="text-[#666A6E]">
                            Total: <strong className="text-[#2E3133]">{w.total}</strong> | Qual:{" "}
                            <strong className="text-[#D97D16]">{w.qualified}</strong> | Conv:{" "}
                            <strong className="text-[#059669]">{w.converted}</strong>
                          </span>
                        </div>
                        <div className="h-3.5 w-full overflow-hidden rounded-full bg-[#F9F8F6]">
                          <div
                            className="h-full rounded-full bg-[#2E3133]"
                            style={{ width: `${Math.round((w.total / maxWeekdayTotal) * 100)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
