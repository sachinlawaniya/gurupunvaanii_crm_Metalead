"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Mail,
  Phone,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  EmptyState,
  formatLeadStatusLabel,
  LeadStatusBadge,
  LeadStatusValue,
  PageHeader,
  SectionCard,
  SyncStatusBadge,
  SyncStatusValue,
  TableSkeleton,
} from "@/components/leadflow/ui";
import { HorizontalScrollTable } from "@/components/leadflow/HorizontalScrollTable";
import {
  clearClientCache,
  readClientCache,
  writeClientCache,
} from "@/lib/client-cache";

function getInitials(name?: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

interface LeadRecord {
  id: string;
  leadgenId: string;
  pageId: string | null;
  formId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  mappedProjectName?: string | null;
  mappedFormName?: string | null;
  adName: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  phone10Digit: string | null;
  city: string | null;
  recordOrigin?: "META_CRM" | "WEBSITE_MYSQL";
  platform?: string | null;
  platformLabel?: string | null;
  pageUrl?: string | null;
  otpStatus?: string | null;
  source: string;
  customFields: Record<string, string> | null;
  rawFieldData: Array<{ name: string; values: string[] }>;
  status: LeadStatusValue;
  erpLeadId: string | null;
  erpStatus?: string | null;
  erpLeadStage?: string | null;
  erpAnalysisParam?: string | null;
  erpSyncStatus: SyncStatusValue;
  erpInDlq: boolean;
  erpLastError: string | null;
  capiSyncStatus: SyncStatusValue;
  capiInDlq: boolean;
  capiLastError: string | null;
  capiEventsSent: number;
  metaCreatedTime: string | null;
  createdAt: string;
}

interface LeadDetail extends LeadRecord {
  events: Array<{
    id: string;
    eventType: string;
    source: string;
    payload: unknown;
    errorMessage: string | null;
    createdAt: string;
  }>;
}

interface LeadsApiResponse {
  leads: LeadRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  platformBreakdown?: Array<{
    platform: string;
    label: string;
    total: number;
  }>;
  projectBreakdown?: Array<{
    projectName: string;
    total: number;
  }>;
  campaignBreakdown: Array<{
    campaignId: string;
    campaignName: string;
    projectName?: string;
    total: number;
  }>;
  formBreakdown?: Array<{
    formId: string;
    formName: string;
    campaignId: string;
    campaignName: string;
    projectName: string;
    total: number;
  }>;
  websiteWarning?: string | null;
}

function getPlatformPillClass(platform?: string | null): string {
  const p = (platform ?? "").toUpperCase();
  if (p === "SEO") return "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]";
  if (p === "GOOGLE_ADS") return "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]";
  if (p === "META_WEBSITE") return "border-indigo-200 bg-indigo-50 text-indigo-700";
  return "border-sky-200 bg-sky-50 text-sky-700";
}

export function LeadDashboardView() {
  const [data, setData] = useState<LeadsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [campaignFilter, setCampaignFilter] = useState("");
  const [formFilter, setFormFilter] = useState("");
  const [erpFilter, setErpFilter] = useState("");
  const [capiFilter, setCapiFilter] = useState("");
  const [datePreset, setDatePreset] = useState<
    "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D" | "CUSTOM"
  >("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedLead, setSelectedLead] = useState<LeadDetail | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get("search");
      const plat = params.get("platform");
      const proj = params.get("projectName");
      const cid = params.get("campaignId");
      const fid = params.get("formId");
      const erp = params.get("erpSyncStatus");
      const capi = params.get("capiSyncStatus");
      if (q) setSearch(q);
      if (plat !== null) {
        setPlatformFilter(plat);
        window.localStorage.setItem("leadflow:platform", plat);
      } else {
        const savedPlat = window.localStorage.getItem("leadflow:platform") ?? "";
        if (savedPlat) setPlatformFilter(savedPlat);
      }
      if (proj) setProjectFilter(proj);
      if (cid) setCampaignFilter(cid);
      if (fid) setFormFilter(fid);
      if (erp) setErpFilter(erp);
      if (capi) setCapiFilter(capi);
    } catch {
      // Ignore storage errors
    }

    const onPlatformChange = (ev: Event) => {
      const custom = ev as CustomEvent<{ platform?: string }>;
      setPage(1);
      setPlatformFilter(custom.detail?.platform ?? "");
      setProjectFilter("");
      setCampaignFilter("");
      setFormFilter("");
    };
    window.addEventListener("leadflow:platform", onPlatformChange);
    return () => window.removeEventListener("leadflow:platform", onPlatformChange);
  }, []);

  const updatePlatformChoice = (nextPlat: string) => {
    setPage(1);
    setPlatformFilter(nextPlat);
    setProjectFilter("");
    setCampaignFilter("");
    setFormFilter("");
    try {
      window.localStorage.setItem("leadflow:platform", nextPlat);
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(
      new CustomEvent("leadflow:platform", { detail: { platform: nextPlat } })
    );
  };

  const showToast = (text: string, type: "ok" | "err" = "ok") => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4000);
  };

  const applyDatePreset = (
    preset: "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D" | "CUSTOM"
  ) => {
    setPage(1);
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

  const loadLeads = useCallback(
    async (forceRefresh = false) => {
      const params = new URLSearchParams({
        page: String(page),
        limit: "20",
      });
      if (search) params.set("search", search);
      if (platformFilter) params.set("platform", platformFilter);
      if (statusFilter) params.set("status", statusFilter);
      if (projectFilter) params.set("projectName", projectFilter);
      if (campaignFilter) params.set("campaignId", campaignFilter);
      if (formFilter) params.set("formId", formFilter);
      if (startDate) params.set("startDate", new Date(`${startDate}T00:00:00`).toISOString());
      if (endDate) params.set("endDate", new Date(`${endDate}T23:59:59.999`).toISOString());
      if (erpFilter) params.set("erpSyncStatus", erpFilter);
      if (capiFilter) params.set("capiSyncStatus", capiFilter);

      const cacheKey = `leads:${params.toString()}`;
      if (!forceRefresh) {
        const cached = readClientCache<LeadsApiResponse>(cacheKey, 90_000);
        if (cached) {
          setData(cached);
          setLoading(false);
        }
      }

      setRefreshing(true);
      try {
        if (forceRefresh) params.set("refresh", "1");
        const res = await fetch(`/api/leads?${params.toString()}`);
        if (res.ok) {
          const json = (await res.json()) as LeadsApiResponse;
          writeClientCache(cacheKey, json);
          setData(json);
          window.dispatchEvent(new CustomEvent("leadflow:updated"));
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      page,
      search,
      platformFilter,
      statusFilter,
      projectFilter,
      campaignFilter,
      formFilter,
      startDate,
      endDate,
      erpFilter,
      capiFilter,
    ]
  );

  useEffect(() => {
    void loadLeads(false);
  }, [loadLeads]);

  const openLeadDetail = async (leadId: string) => {
    const res = await fetch(`/api/leads/${leadId}`);
    if (res.ok) {
      const json = (await res.json()) as { lead: LeadDetail };
      setSelectedLead(json.lead);
    }
  };

  const handleUpdateStatus = async (leadId: string, status: LeadStatusValue) => {
    if (busyId) return;
    setBusyId(leadId);
    try {
      const res = await fetch(`/api/leads/${leadId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const json = (await res.json()) as {
        capiDelivered?: boolean;
        capiQueued?: boolean;
        capiError?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Status update failed");
      const displayStatus = formatLeadStatusLabel(status);
      showToast(
        json.capiDelivered
          ? `Lead marked ${displayStatus} and synced to Meta CAPI.`
          : json.capiQueued
            ? `Lead marked ${displayStatus} and queued for Meta CAPI.`
            : json.capiError
              ? `Lead marked ${displayStatus}, CAPI failed: ${json.capiError}`
              : `Lead marked ${displayStatus}.`,
        json.capiError ? "err" : "ok"
      );
      clearClientCache("leads:");
      clearClientCache("reports:");
      await loadLeads(true);
      if (selectedLead?.id === leadId) {
        await openLeadDetail(leadId);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update lead", "err");
    } finally {
      setBusyId(null);
    }
  };

  const handleResync = async (lead: LeadRecord, force = false) => {
    if (busyId) return;
    const target: "ERP" | "CAPI" | "BOTH" =
      force
        ? "BOTH"
        : lead.erpSyncStatus !== "SYNCED" &&
          (lead.capiSyncStatus === "FAILED" || lead.capiInDlq)
          ? "BOTH"
          : lead.capiSyncStatus === "FAILED" || lead.capiInDlq
            ? "CAPI"
            : "ERP";

    setBusyId(lead.id);
    try {
      const res = await fetch(`/api/leads/${lead.id}/resync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, force }),
      });
      const json = (await res.json()) as {
        queued?: string[];
        errors?: string[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Re-sync failed");
      const errNote = json.errors?.length ? ` (${json.errors.join("; ")})` : "";
      showToast(
        `Retry (${target}): ${(json.queued ?? []).join(", ") || "completed"}${errNote}`,
        json.errors?.length ? "err" : "ok"
      );
      clearClientCache("leads:");
      clearClientCache("reports:");
      await loadLeads(true);
      if (selectedLead?.id === lead.id) {
        await openLeadDetail(lead.id);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Re-sync failed", "err");
    } finally {
      setBusyId(null);
    }
  };

  const filteredCampaignOptions = (data?.campaignBreakdown ?? []).filter(
    (c) => !projectFilter || c.projectName === projectFilter
  );

  const filteredFormOptions = (() => {
    const rawForms = (data?.formBreakdown ?? []).filter((f) => {
      if (campaignFilter && f.campaignId !== campaignFilter) return false;
      if (projectFilter && f.projectName !== projectFilter) return false;
      return true;
    });
    const deduped = new Map<string, { formId: string; formName: string; total: number }>();
    for (const f of rawForms) {
      const prev = deduped.get(f.formId);
      if (prev) {
        prev.total += f.total;
      } else {
        deduped.set(f.formId, { formId: f.formId, formName: f.formName, total: f.total });
      }
    }
    return Array.from(deduped.values()).sort((a, b) => b.total - a.total);
  })();

  const resetAllFilters = () => {
    setSearch("");
    updatePlatformChoice("");
    setStatusFilter("");
    setProjectFilter("");
    setCampaignFilter("");
    setFormFilter("");
    setErpFilter("");
    setCapiFilter("");
    applyDatePreset("ALL");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lead Dashboard"
        subtitle="Searchable lead-level directory with qualification actions, ERP/CAPI delivery status, and audit drawer."
        actions={
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadLeads(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        }
      />

      {toast && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${toast.type === "err"
              ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
              : "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
            }`}
        >
          {toast.text}
        </div>
      )}

      {data?.websiteWarning && (
        <div className="rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] px-4 py-2.5 text-xs font-medium text-[#7A4409]">
          Website MySQL note: {data.websiteWarning} (showing Meta CRM leads cleanly).
        </div>
      )}

      <SectionCard>
        {/* Prominent Platform Switcher Toggle Bar */}
        <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-[#E5E0D5] pb-3">
          <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-[#666A6E]">
            Platform:
          </span>
          {[
            {
              platform: "",
              label: "All Platforms",
              total: (data?.platformBreakdown ?? []).reduce((acc, p) => acc + p.total, 0),
            },
            ...(data?.platformBreakdown ?? []),
          ].map((pl) => {
            const active = platformFilter === pl.platform;
            return (
              <button
                key={pl.platform || "ALL"}
                type="button"
                onClick={() => updatePlatformChoice(pl.platform)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "border-[#D97D16] bg-[#FFF5E8] text-[#B8660C] shadow-xs"
                    : "border-[#E5E0D5] bg-white text-[#666A6E] hover:bg-[#FAF8F3] hover:text-[#2E3133]"
                }`}
              >
                <span>{pl.label}</span>
                {pl.total > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                      active ? "bg-[#D97D16] text-white" : "bg-[#F4EFE4] text-[#666A6E]"
                    }`}
                  >
                    {pl.total}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[230px] flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#666A6E]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search name, email, phone, leadgen ID, campaign..."
              className="w-full rounded-lg border border-[#E5E0D5] bg-white py-2 pl-9 pr-3 text-sm text-[#2E3133] placeholder-[#666A6E] focus:border-[#D97D16] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by platform"
            value={platformFilter}
            onChange={(e) => updatePlatformChoice(e.target.value)}
            className="rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3 py-2 text-xs font-bold text-[#7A4409]"
          >
            <option value="">All Platforms</option>
            {(data?.platformBreakdown ?? []).map((pl) => (
              <option key={pl.platform} value={pl.platform}>
                {pl.label} ({pl.total})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(e) => {
              const nextProj = e.target.value;
              setPage(1);
              setProjectFilter(nextProj);
              setCampaignFilter("");
              setFormFilter("");
            }}
            className="max-w-[200px] rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
          >
            <option value="">All Projects</option>
            {(data?.projectBreakdown ?? []).map((p) => (
              <option key={p.projectName} value={p.projectName}>
                {p.projectName} ({p.total})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by campaign"
            value={campaignFilter}
            onChange={(e) => {
              const nextCamp = e.target.value;
              setPage(1);
              setCampaignFilter(nextCamp);
              setFormFilter("");
            }}
            className="max-w-[215px] rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
          >
            <option value="">
              {projectFilter ? `Campaigns in Project (${filteredCampaignOptions.length})` : "All Campaigns"}
            </option>
            {filteredCampaignOptions.map((c) => (
              <option key={c.campaignId} value={c.campaignId}>
                {c.campaignName} ({c.total})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by form"
            value={formFilter}
            onChange={(e) => {
              setPage(1);
              setFormFilter(e.target.value);
            }}
            className="max-w-[225px] rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
          >
            <option value="">
              {campaignFilter
                ? `Forms in Campaign (${filteredFormOptions.length})`
                : projectFilter
                  ? `Forms in Project (${filteredFormOptions.length})`
                  : "All Forms"}
            </option>
            {filteredFormOptions.map((f) => (
              <option key={f.formId} value={f.formId}>
                {f.formName} ({f.total})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
          >
            <option value="">All Statuses</option>
            <option value="RAW">IN PROCESS</option>
            <option value="QUALIFIED">QUALIFIED</option>
            <option value="CONVERTED">CONVERTED</option>
            <option value="DISQUALIFIED">DISQUALIFIED</option>
          </select>

          <select
            aria-label="Filter by ERP status"
            value={erpFilter}
            onChange={(e) => {
              setPage(1);
              setErpFilter(e.target.value);
            }}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
          >
            <option value="">ERP: All</option>
            <option value="PENDING">ERP: PENDING</option>
            <option value="SYNCED">ERP: SYNCED</option>
            <option value="SKIPPED">ERP: SKIPPED</option>
            <option value="FAILED">ERP: FAILED</option>
          </select>

          <select
            aria-label="Filter by CAPI status"
            value={capiFilter}
            onChange={(e) => {
              setPage(1);
              setCapiFilter(e.target.value);
            }}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
          >
            <option value="">CAPI: All</option>
            <option value="PENDING">CAPI: PENDING</option>
            <option value="SYNCED">CAPI: SYNCED</option>
            <option value="FAILED">CAPI: FAILED</option>
          </select>

          <select
            aria-label="Date preset"
            value={datePreset}
            onChange={(e) =>
              applyDatePreset(
                e.target.value as "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D" | "CUSTOM"
              )
            }
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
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
                setPage(1);
                setDatePreset("CUSTOM");
                setStartDate(e.target.value);
              }}
              aria-label="From date"
              className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133]"
            />
            <span className="text-xs text-[#666A6E]">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setPage(1);
                setDatePreset("CUSTOM");
                setEndDate(e.target.value);
              }}
              aria-label="To date"
              className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133]"
            />
          </div>
        </div>

        {loading && !data ? (
          <TableSkeleton rows={8} cols={7} />
        ) : (data?.leads ?? []).length === 0 ? (
          <EmptyState
            title="No leads match the current filters"
            description="Try clearing search or date/status filters to view captured leads."
            actionLabel="Reset filters"
            onAction={resetAllFilters}
          />
        ) : (
          <HorizontalScrollTable
            watchKey={data?.leads.length ?? 0}
            rightHint="More columns on right (ERP Sync, CAPI Sync & Actions)"
          >
            <table className="w-full min-w-[1160px] text-left text-[13px]">
              <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                <tr>
                  <th className="px-3 py-3">Date / Time</th>
                  <th className="px-3 py-3">Name &amp; ID</th>
                  <th className="px-3 py-3">Contact</th>
                  <th className="px-3 py-3">Campaign / Source</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">ERP Sync</th>
                  <th className="px-3 py-3">CAPI Sync</th>
                  <th className="px-3 py-3 text-right">Actions</th>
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
                      <button
                        type="button"
                        onClick={() => void openLeadDetail(lead.id)}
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
                      </button>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#2E3133]">
                      <div className="font-mono">{lead.phone ?? lead.phone10Digit ?? "—"}</div>
                      <div className="text-[#666A6E]">{lead.email ?? "—"}</div>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#2E3133]">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${getPlatformPillClass(
                            lead.platform
                          )}`}
                        >
                          {lead.platformLabel ??
                            (lead.platform ? lead.platform.toUpperCase() : "META")}
                        </span>
                        <div className="max-w-[180px] truncate font-semibold text-[#2E3133]">
                          {lead.campaignName ?? lead.formId ?? "—"}
                        </div>
                      </div>
                      {(lead.mappedProjectName || lead.mappedFormName) && (
                        <div className="mt-0.5 max-w-[240px] truncate text-[11px] font-medium text-[#B8660C]">
                          {[lead.mappedProjectName, lead.mappedFormName].filter(Boolean).join(" • ")}
                        </div>
                      )}
                      <div className="text-[#666A6E]">
                        {lead.city ?? lead.source}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <LeadStatusBadge status={lead.status} />
                      {(lead.erpAnalysisParam || lead.erpStatus) && (
                        <div className="mt-1 max-w-[170px] truncate text-[11px] font-medium text-[#666A6E]" title={lead.erpStatus ?? lead.erpAnalysisParam ?? undefined}>
                          {lead.erpAnalysisParam ?? lead.erpStatus}
                        </div>
                      )}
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
                    <td className="px-3 py-3 text-right">
                      {lead.recordOrigin === "WEBSITE_MYSQL" ? (
                        <button
                          type="button"
                          onClick={() => void openLeadDetail(lead.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1 text-xs font-semibold text-[#666A6E] hover:bg-[#FAF8F3] hover:text-[#2E3133]"
                        >
                          View Details
                        </button>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          {lead.status === "RAW" && (
                            <button
                              type="button"
                              disabled={busyId === lead.id}
                              onClick={() => void handleUpdateStatus(lead.id, "QUALIFIED")}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#D97D16] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
                            >
                              <Sparkles className="h-3 w-3" />
                              Qualify
                            </button>
                          )}
                          {lead.status === "QUALIFIED" && (
                            <button
                              type="button"
                              disabled={busyId === lead.id}
                              onClick={() => void handleUpdateStatus(lead.id, "CONVERTED")}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#059669] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
                            >
                              Convert
                            </button>
                          )}
                          {(lead.erpSyncStatus === "FAILED" ||
                            lead.capiSyncStatus === "FAILED" ||
                            lead.erpInDlq ||
                            lead.capiInDlq) && (
                              <button
                                type="button"
                                disabled={busyId === lead.id}
                                onClick={() => void handleResync(lead, false)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-2.5 py-1 text-xs font-semibold text-[#B8660C] hover:bg-[#FDE6C4] disabled:opacity-50"
                              >
                                <RefreshCw className="h-3 w-3" />
                                Retry
                              </button>
                            )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </HorizontalScrollTable>
        )}

        {data && data.pagination.totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between border-t border-[#E5E0D5] pt-4 text-xs text-[#666A6E]">
            <span>
              Page {data.pagination.page} of {data.pagination.totalPages} ({data.pagination.total}{" "}
              leads)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={page >= data.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </SectionCard>

      {/* Lead Detail Drawer */}
      {selectedLead && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#2E3133]/40 backdrop-blur-xs">
          <div className="h-full w-full max-w-xl overflow-y-auto border-l border-[#E5E0D5] bg-[#F9F8F6] p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b border-[#E5E0D5] pb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#FFF5E8] text-sm font-bold text-[#B8660C]">
                  {getInitials(selectedLead.name)}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-bold text-[#2E3133]">
                      {selectedLead.name ?? "Lead Details"}
                    </h3>
                    <LeadStatusBadge status={selectedLead.status} />
                  </div>
                  <p className="font-mono text-xs text-[#666A6E]">ID: {selectedLead.leadgenId}</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close drawer"
                onClick={() => setSelectedLead(null)}
                className="rounded-lg p-1.5 text-[#666A6E] hover:bg-white hover:text-[#2E3133]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-5 text-sm">
              {selectedLead.recordOrigin === "WEBSITE_MYSQL" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5E0D5] bg-white px-4 py-3 text-xs text-[#666A6E]">
                  <span>
                    Read-only Website MySQL lead (<strong className="text-[#2E3133]">{selectedLead.platformLabel ?? selectedLead.platform}</strong>) — existing PHP table untouched.
                  </span>
                  {selectedLead.pageUrl && /^https?:\/\//i.test(selectedLead.pageUrl) && (
                    <a
                      href={selectedLead.pageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-[#D97D16] hover:underline"
                    >
                      Open Landing Page ↗
                    </a>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyId === selectedLead.id}
                    onClick={() => void handleUpdateStatus(selectedLead.id, "QUALIFIED")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Mark Qualified
                  </button>
                  <button
                    type="button"
                    disabled={busyId === selectedLead.id}
                    onClick={() => void handleUpdateStatus(selectedLead.id, "CONVERTED")}
                    className="rounded-lg bg-[#059669] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
                  >
                    Mark Converted
                  </button>
                  <button
                    type="button"
                    disabled={busyId === selectedLead.id}
                    onClick={() => void handleUpdateStatus(selectedLead.id, "DISQUALIFIED")}
                    className="rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
                  >
                    Disqualify
                  </button>
                  {(selectedLead.erpSyncStatus !== "SYNCED" ||
                    selectedLead.capiSyncStatus === "FAILED" ||
                    selectedLead.erpInDlq ||
                    selectedLead.capiInDlq) && (
                      <button
                        type="button"
                        disabled={busyId === selectedLead.id}
                        onClick={() => void handleResync(selectedLead, false)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3.5 py-2 text-xs font-semibold text-[#B8660C] hover:bg-[#FDE6C4] disabled:opacity-50"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Retry Failed Sync
                      </button>
                    )}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 space-y-2 text-xs text-[#2E3133]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#D97D16]">
                    Contact Profile
                  </div>
                  <div className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 text-[#666A6E]" />
                    <span className="font-mono font-medium">
                      {selectedLead.phone ?? selectedLead.phone10Digit ?? "—"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Mail className="h-3.5 w-3.5 text-[#666A6E]" />
                    <span className="truncate">{selectedLead.email ?? "—"}</span>
                  </div>
                  <div>
                    <span className="text-[#666A6E]">City:</span>{" "}
                    <span className="font-medium">{selectedLead.city ?? "—"}</span>
                  </div>
                </div>

                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 space-y-2 text-xs text-[#2E3133]">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#D97D16]">
                    Attribution &amp; Sync
                  </div>
                  <div className="truncate">
                    <span className="text-[#666A6E]">Campaign:</span>{" "}
                    <span className="font-semibold">{selectedLead.campaignName ?? "—"}</span>
                  </div>
                  <div>
                    <span className="text-[#666A6E]">Platform:</span>{" "}
                    <span className="font-semibold uppercase">
                      {selectedLead.platform ?? "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#666A6E]">ERP Lead ID:</span>{" "}
                    <span className="font-mono">{selectedLead.erpLeadId ?? "—"}</span>
                  </div>
                </div>
              </div>

              {(selectedLead.erpLastError || selectedLead.capiLastError) && (
                <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3.5 text-xs text-[#E11D48] space-y-1">
                  {selectedLead.erpLastError && (
                    <div>
                      <strong>ERP Error:</strong> {selectedLead.erpLastError}
                    </div>
                  )}
                  {selectedLead.capiLastError && (
                    <div>
                      <strong>CAPI Error:</strong> {selectedLead.capiLastError}
                    </div>
                  )}
                </div>
              )}

              {selectedLead.customFields && Object.keys(selectedLead.customFields).length > 0 && (
                <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
                  <div className="mb-2.5 text-xs font-semibold text-[#2E3133]">
                    Customer Form Responses
                  </div>
                  <div className="space-y-2">
                    {Object.entries(selectedLead.customFields).map(([k, v]) => (
                      <div
                        key={k}
                        className="rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-2 text-xs"
                      >
                        <div className="text-[11px] text-[#666A6E]">
                          {k.replace(/^_+|_+$/g, "").replace(/_/g, " ")}
                        </div>
                        <div className="mt-0.5 font-semibold text-[#2E3133]">
                          {String(v).replace(/_/g, " ")}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-2.5 text-xs font-semibold text-[#2E3133]">
                  Audit Timeline ({selectedLead.events.length})
                </div>
                <div className="relative space-y-2.5 pl-4 before:absolute before:bottom-2 before:left-1.5 before:top-2 before:w-px before:bg-[#E5E0D5]">
                  {selectedLead.events.map((ev) => (
                    <div
                      key={ev.id}
                      className="relative rounded-xl border border-[#E5E0D5] bg-white p-3 text-xs"
                    >
                      <span className="absolute -left-[14px] top-3.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#D97D16]" />
                      <div className="flex items-center justify-between font-semibold text-[#2E3133]">
                        <span>
                          {ev.eventType}{" "}
                          <span className="font-normal text-[#666A6E]">({ev.source})</span>
                        </span>
                        <span className="text-[11px] font-normal text-[#666A6E]">
                          {new Date(ev.createdAt).toLocaleString("en-IN")}
                        </span>
                      </div>
                      {ev.errorMessage && (
                        <div className="mt-1 text-[#E11D48]">{ev.errorMessage}</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
