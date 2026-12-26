"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  CheckCircle2,
  Mail,
  Phone,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  EmptyState,
  formatLeadStageLabel,
  LEAD_STAGE_LIST,
  LeadStageValue,
  LeadStatusBadge,
  LeadStatusValue,
  PageHeader,
  SectionCard,
  stageToMacroStatus,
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
  leadStage?: string | null;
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
  crossPitch?: {
    fromProject: string | null;
    targetProject: string;
    erpSource: string;
    erpSourceName: string;
    erpSourceDescription: string;
    erpStatus: SyncStatusValue;
    erpLeadId: string | null;
    erpError: string | null;
    crossPitchedAt: string | null;
  } | null;
}

interface CrossPitchMappingOption {
  id: string;
  targetProject: string;
  erpSource: string;
  erpSourceName: string;
  erpSourceDescription: string;
  isActive: boolean;
}

interface CrossPitchedListRow {
  id: string;
  leadKey: string;
  leadgenId: string;
  recordOrigin: string;
  leadName: string;
  phone: string | null;
  email: string | null;
  campaignName: string | null;
  fromProject: string | null;
  targetProject: string;
  erpSource: string;
  erpSourceName: string;
  erpSourceDescription: string;
  erpStatus: SyncStatusValue;
  erpLeadId: string | null;
  erpError: string | null;
  crossPitchedAt: string | null;
  updatedAt: string;
}

interface CrossPitchedListResponse {
  summary: {
    totalRecords: number;
    totalSynced: number;
    totalFailed: number;
    byTargetProject: Array<{ targetProject: string; count: number }>;
  };
  records: CrossPitchedListRow[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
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
  if (p.startsWith("PROVIDER:")) return "border-violet-200 bg-violet-50 text-violet-700";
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
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [cpModalOpen, setCpModalOpen] = useState(false);
  const [cpTargetIds, setCpTargetIds] = useState<string[]>([]);
  const [cpTargetProject, setCpTargetProject] = useState("");
  const [cpMappings, setCpMappings] = useState<CrossPitchMappingOption[]>([]);
  const [cpProjects, setCpProjects] = useState<string[]>([]);
  const [cpSubmitting, setCpSubmitting] = useState(false);

  const [activeDashTab, setActiveDashTab] = useState<"leads" | "cross-pitched">("leads");
  const [cpListData, setCpListData] = useState<CrossPitchedListResponse | null>(null);
  const [cpListLoading, setCpListLoading] = useState(false);
  const [cpListSearch, setCpListSearch] = useState("");
  const [cpListTargetFilter, setCpListTargetFilter] = useState("");
  const [cpListStatusFilter, setCpListStatusFilter] = useState("");
  const [cpListPage, setCpListPage] = useState(1);
  const [filtersHydrated, setFiltersHydrated] = useState(false);
  const loadSeqRef = useRef(0);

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
    } finally {
      setFiltersHydrated(true);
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
      const seq = ++loadSeqRef.current;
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
        if (cached && seq === loadSeqRef.current) {
          setData(cached);
          setLoading(false);
        }
      }

      setRefreshing(true);
      try {
        if (forceRefresh) params.set("refresh", "1");
        const res = await fetch(`/api/leads?${params.toString()}`);
        if (res.ok && seq === loadSeqRef.current) {
          const json = (await res.json()) as LeadsApiResponse;
          writeClientCache(cacheKey, json);
          setData(json);
          window.dispatchEvent(new CustomEvent("leadflow:updated"));
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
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
    if (!filtersHydrated) return;
    void loadLeads(false);
  }, [filtersHydrated, loadLeads]);

  const loadCrossPitchOptions = useCallback(async () => {
    try {
      const res = await fetch("/api/cross-pitch-mappings");
      if (!res.ok) return;
      const json = (await res.json()) as {
        mappings?: CrossPitchMappingOption[];
        projects?: Array<{ id: string; name: string }>;
      };
      setCpMappings(json.mappings ?? []);
      const projSet = new Set<string>(
        (json.projects ?? []).map((p) => p.name).filter(Boolean)
      );
      for (const m of json.mappings ?? []) {
        if (m.targetProject) projSet.add(m.targetProject);
      }
      setCpProjects(Array.from(projSet).sort((a, b) => a.localeCompare(b)));
    } catch {
      // Ignore background fetch failure
    }
  }, []);

  useEffect(() => {
    void loadCrossPitchOptions();
  }, [loadCrossPitchOptions]);

  const loadCrossPitchedList = useCallback(
    async (forceRefresh = false) => {
      const params = new URLSearchParams({
        page: String(cpListPage),
        limit: "25",
      });
      if (cpListSearch.trim()) params.set("search", cpListSearch.trim());
      if (cpListTargetFilter) params.set("targetProject", cpListTargetFilter);
      if (cpListStatusFilter) params.set("erpStatus", cpListStatusFilter);

      const cacheKey = `cross-pitch-list:${params.toString()}`;
      if (!forceRefresh) {
        const cached = readClientCache<CrossPitchedListResponse>(cacheKey, 90_000);
        if (cached) {
          setCpListData(cached);
          setCpListLoading(false);
        } else if (!cpListData) {
          setCpListLoading(true);
        }
      }
      setRefreshing(true);
      try {
        const res = await fetch(`/api/leads/cross-pitch?${params.toString()}`);
        if (res.ok) {
          const json = (await res.json()) as CrossPitchedListResponse;
          writeClientCache(cacheKey, json);
          setCpListData(json);
        }
      } finally {
        setCpListLoading(false);
        setRefreshing(false);
      }
    },
    [cpListPage, cpListSearch, cpListTargetFilter, cpListStatusFilter, cpListData]
  );

  useEffect(() => {
    void loadCrossPitchedList(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cpListPage, cpListSearch, cpListTargetFilter, cpListStatusFilter]);

  const handleRetryCrossPitchRecord = async (rec: CrossPitchedListRow) => {
    if (busyId) return;
    setBusyId(rec.leadKey);
    try {
      const res = await fetch("/api/leads/cross-pitch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadIds: [rec.leadKey],
          targetProject: rec.targetProject,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        results?: Array<{ status: string; message: string }>;
      };
      if (!res.ok) throw new Error(json.error ?? "Retry failed");
      const first = json.results?.[0];
      showToast(
        first?.message ?? "Cross-Pitch retried",
        first?.status === "PUSHED" ? "ok" : "err"
      );
      clearClientCache("leads:");
      clearClientCache("cross-pitch-list:");
      clearClientCache("cross-pitch-mappings");
      await Promise.all([loadLeads(true), loadCrossPitchedList(true)]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Retry failed", "err");
    } finally {
      setBusyId(null);
    }
  };

  const openCrossPitchModal = (leadsToPitch: LeadRecord[]) => {
    if (leadsToPitch.length === 0) return;
    if (leadsToPitch.length === 1) {
      const single = leadsToPitch[0];
      if (single.crossPitch?.crossPitchedAt && single.crossPitch.erpStatus === "SYNCED") {
        showToast(
          `Already one-time cross-pitched: yeh lead pehle hi "${single.crossPitch.targetProject}" me bheji ja chuki hai.`,
          "err"
        );
        return;
      }
    }
    void loadCrossPitchOptions();
    setCpTargetIds(leadsToPitch.map((l) => l.id));
    setCpTargetProject("");
    setCpModalOpen(true);
  };

  const toggleSelectLead = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const visibleLeadIds = (data?.leads ?? []).map((l) => l.id);
  const allVisibleSelected =
    visibleLeadIds.length > 0 && visibleLeadIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleLeadIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleLeadIds])));
    }
  };

  const handleConfirmCrossPitch = async () => {
    if (cpTargetIds.length === 0 || !cpTargetProject.trim() || cpSubmitting) return;
    setCpSubmitting(true);
    try {
      const res = await fetch("/api/leads/cross-pitch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadIds: cpTargetIds,
          targetProject: cpTargetProject.trim(),
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        summary?: {
          total: number;
          pushed: number;
          skippedAlreadyCrossPitched: number;
          skippedSameProject: number;
          failed: number;
        };
        results?: Array<{ status: string; message: string }>;
      };
      if (!res.ok) {
        throw new Error(json.error ?? "Cross-Pitch failed");
      }

      const s = json.summary;
      if (s && s.total === 1 && s.skippedAlreadyCrossPitched === 1) {
        showToast(
          json.results?.[0]?.message ?? "Already one-time cross-pitched.",
          "err"
        );
      } else if (s && s.total === 1 && s.skippedSameProject === 1) {
        showToast(
          json.results?.[0]?.message ?? "Lead already belongs to this project.",
          "err"
        );
      } else if (s) {
        const parts: string[] = [];
        if (s.pushed > 0) parts.push(`${s.pushed} cross-pitched to ${cpTargetProject}`);
        if (s.skippedAlreadyCrossPitched > 0) {
          parts.push(`${s.skippedAlreadyCrossPitched} skipped (already one-time cross-pitched)`);
        }
        if (s.skippedSameProject > 0) {
          parts.push(`${s.skippedSameProject} skipped (same project)`);
        }
        if (s.failed > 0) parts.push(`${s.failed} failed`);
        showToast(parts.join(" • ") || "Cross-Pitch processed", s.pushed > 0 ? "ok" : "err");
      }

      setCpModalOpen(false);
      setSelectedIds([]);
      clearClientCache("leads:");
      clearClientCache("cross-pitch-list:");
      clearClientCache("cross-pitch-mappings");
      clearClientCache("reports:");
      await Promise.all([loadLeads(true), loadCrossPitchedList(true)]);
      if (selectedLead && cpTargetIds.includes(selectedLead.id)) {
        await openLeadDetail(selectedLead.id);
      }
    } catch (err) {
      showNoticeModalError(err instanceof Error ? err.message : "Cross-Pitch failed");
    } finally {
      setCpSubmitting(false);
    }
  };

  const showNoticeModalError = (msg: string) => {
    showToast(msg, "err");
  };

  const openLeadDetail = async (leadId: string) => {
    const res = await fetch(`/api/leads/${leadId}`);
    if (res.ok) {
      const json = (await res.json()) as { lead: LeadDetail };
      setSelectedLead(json.lead);
    }
  };

  const handleUpdateStatus = async (leadId: string, nextStage: LeadStageValue) => {
    if (busyId) return;
    setBusyId(leadId);
    try {
      const res = await fetch(`/api/leads/${leadId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: stageToMacroStatus(nextStage),
          leadStage: nextStage,
        }),
      });
      const json = (await res.json()) as {
        capiDelivered?: boolean;
        capiQueued?: boolean;
        capiError?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Status update failed");
      const displayStatus = formatLeadStageLabel(nextStage);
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
            onClick={() =>
              void (activeDashTab === "cross-pitched"
                ? loadCrossPitchedList(true)
                : loadLeads(true))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        }
      />

      {/* Dashboard Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E0D5] pb-3">
        <button
          type="button"
          onClick={() => setActiveDashTab("leads")}
          className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors ${
            activeDashTab === "leads"
              ? "border-[#2E3133] bg-[#FFF5E8] text-[#B8660C] shadow-xs"
              : "border-[#E5E0D5] bg-white text-[#666A6E] hover:bg-[#FAF8F3] hover:text-[#2E3133]"
          }`}
        >
          <span>All Leads</span>
          {data?.pagination.total !== undefined && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold tabular-nums ${
                activeDashTab === "leads"
                  ? "bg-[#D97D16] text-white"
                  : "bg-[#F4EFE4] text-[#666A6E]"
              }`}
            >
              {data.pagination.total}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveDashTab("cross-pitched");
            void loadCrossPitchedList(false);
          }}
          className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors ${
            activeDashTab === "cross-pitched"
              ? "border-[#2E3133] bg-[#FFF5E8] text-[#B8660C] shadow-xs"
              : "border-[#E5E0D5] bg-white text-[#666A6E] hover:bg-[#FAF8F3] hover:text-[#2E3133]"
          }`}
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
          <span>Cross-Pitched</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold tabular-nums ${
              activeDashTab === "cross-pitched"
                ? "bg-[#D97D16] text-white"
                : "bg-[#ECFDF5] text-[#059669]"
            }`}
          >
            {cpListData?.summary.totalSynced ?? 0}
          </span>
        </button>
      </div>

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

      {activeDashTab === "cross-pitched" ? (
        <div className="space-y-5">
          {/* Summary KPI Row */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#059669]">
                Total Cross-Pitched (Synced)
              </div>
              <div className="mt-2 text-3xl font-bold text-[#059669] tabular-nums">
                {cpListData?.summary.totalSynced ?? 0}
              </div>
              <div className="mt-1 text-xs text-[#065F46]">
                One-time locked &amp; delivered to StrategicERP
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                Target Projects Active
              </div>
              <div className="mt-2 text-3xl font-bold text-[#D97D16] tabular-nums">
                {cpListData?.summary.byTargetProject.length ?? 0}
              </div>
              <div className="mt-1 truncate text-xs text-[#666A6E]">
                {(cpListData?.summary.byTargetProject ?? [])
                  .slice(0, 3)
                  .map(
                    (b) =>
                      `${b.targetProject.replace(/^Guru Punvaanii\s+/i, "")}: ${b.count}`
                  )
                  .join(" • ") || "No cross-pitches yet"}
              </div>
            </div>

            <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#E11D48]">
                Failed / Retryable
              </div>
              <div className="mt-2 text-3xl font-bold text-[#E11D48] tabular-nums">
                {cpListData?.summary.totalFailed ?? 0}
              </div>
              <div className="mt-1 text-xs text-[#E11D48]">
                Retry allowed until ERP returns Success
              </div>
            </div>
          </div>

          <SectionCard>
            {/* Target Project Pills */}
            {(cpListData?.summary.byTargetProject ?? []).length > 0 && (
              <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-[#E5E0D5] pb-3">
                <span className="mr-1 text-[11px] font-bold uppercase tracking-wider text-[#666A6E]">
                  Target Project:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCpListPage(1);
                    setCpListTargetFilter("");
                  }}
                  className={`rounded-lg border px-3 py-1 text-xs font-semibold ${
                    cpListTargetFilter === ""
                      ? "border-[#D97D16] bg-[#FFF5E8] text-[#B8660C]"
                      : "border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
                  }`}
                >
                  All ({cpListData?.summary.totalSynced ?? 0})
                </button>
                {(cpListData?.summary.byTargetProject ?? []).map((item) => {
                  const active = cpListTargetFilter === item.targetProject;
                  return (
                    <button
                      key={item.targetProject}
                      type="button"
                      onClick={() => {
                        setCpListPage(1);
                        setCpListTargetFilter(active ? "" : item.targetProject);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold ${
                        active
                          ? "border-[#D97D16] bg-[#FFF5E8] text-[#B8660C]"
                          : "border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
                      }`}
                    >
                      <span>{item.targetProject}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                          active
                            ? "bg-[#D97D16] text-white"
                            : "bg-[#F4EFE4] text-[#2E3133]"
                        }`}
                      >
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Filters */}
            <div className="mb-4 flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[220px] flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#666A6E]" />
                <input
                  type="text"
                  value={cpListSearch}
                  onChange={(e) => {
                    setCpListPage(1);
                    setCpListSearch(e.target.value);
                  }}
                  placeholder="Search lead name, phone, ID, source name, ERP ref..."
                  className="w-full rounded-lg border border-[#E5E0D5] bg-white py-2 pl-9 pr-3 text-sm text-[#2E3133] placeholder-[#666A6E] focus:border-[#D97D16] focus:outline-none"
                />
              </div>

              <select
                aria-label="Filter cross-pitched status"
                value={cpListStatusFilter}
                onChange={(e) => {
                  setCpListPage(1);
                  setCpListStatusFilter(e.target.value);
                }}
                className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
              >
                <option value="">All ERP Statuses</option>
                <option value="SYNCED">SYNCED (1-Time Locked)</option>
                <option value="FAILED">FAILED (Retryable)</option>
              </select>
            </div>

            {cpListLoading && !cpListData ? (
              <TableSkeleton rows={6} cols={6} />
            ) : (cpListData?.records ?? []).length === 0 ? (
              <EmptyState
                title="No cross-pitched leads found"
                description="Go to All Leads tab, select a lead or multiple leads via checkbox, and click Cross-Pitch."
                actionLabel="Back to All Leads"
                onAction={() => setActiveDashTab("leads")}
              />
            ) : (
              <HorizontalScrollTable watchKey={cpListData?.records.length ?? 0}>
                <table className="w-full min-w-[860px] text-left text-[13px]">
                  <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase tracking-wide text-[#666A6E]">
                    <tr>
                      <th className="px-3 py-2.5">Cross-Pitched On</th>
                      <th className="px-3 py-2.5">Lead</th>
                      <th className="px-3 py-2.5">Phone</th>
                      <th className="px-3 py-2.5">From → Target Project</th>
                      <th className="px-3 py-2.5">ERP Source &amp; Name</th>
                      <th className="px-3 py-2.5">ERP Status</th>
                      <th className="px-3 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E0D5]">
                    {(cpListData?.records ?? []).map((rec) => {
                      const dt = new Date(rec.crossPitchedAt ?? rec.updatedAt);
                      return (
                        <tr key={rec.id} className="hover:bg-[#FAF8F3]">
                          <td className="whitespace-nowrap px-3 py-2.5 text-xs text-[#2E3133]">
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
                          </td>

                          <td className="w-[190px] max-w-[190px] overflow-hidden px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => void openLeadDetail(rec.leadKey)}
                              className="group flex w-full max-w-full min-w-0 items-start gap-2 text-left"
                            >
                              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FFF5E8] text-[10px] font-bold text-[#B8660C] transition-colors group-hover:bg-[#D97D16] group-hover:text-white">
                                {getInitials(rec.leadName)}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="break-words font-semibold leading-snug text-[#2E3133] group-hover:text-[#D97D16]">
                                  {rec.leadName}
                                </div>
                                <div className="mt-0.5 break-all font-mono text-[10px] leading-tight text-[#666A6E]">
                                  {rec.leadgenId}
                                </div>
                              </div>
                            </button>
                          </td>

                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs font-medium text-[#2E3133]">
                            {rec.phone ?? "—"}
                          </td>

                          <td className="px-3 py-2.5 text-xs">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-[#F4EFE4] px-2 py-0.5 font-medium text-[#666A6E]">
                                {rec.fromProject ?? "Unmapped"}
                              </span>
                              <span className="text-[#D97D16] font-bold">→</span>
                              <span className="rounded border border-[#F0CFA3] bg-[#FFF5E8] px-2 py-0.5 font-bold text-[#B8660C]">
                                {rec.targetProject}
                              </span>
                            </div>
                          </td>

                          <td className="px-3 py-2.5 text-xs">
                            <div className="font-semibold text-[#2E3133]">{rec.erpSource}</div>
                            <div className="font-mono text-[11px] text-[#666A6E]">
                              {rec.erpSourceName}
                            </div>
                          </td>

                          <td className="px-3 py-2.5">
                            <SyncStatusBadge
                              status={rec.erpStatus}
                              error={rec.erpError}
                            />
                            {rec.erpLeadId && (
                              <div className="mt-1 font-mono text-[10px] text-[#059669]">
                                Ref: {rec.erpLeadId}
                              </div>
                            )}
                          </td>

                          <td className="px-3 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {rec.erpStatus === "FAILED" && (
                                <button
                                  type="button"
                                  disabled={busyId === rec.leadKey}
                                  onClick={() => void handleRetryCrossPitchRecord(rec)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#D97D16] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  Retry
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void openLeadDetail(rec.leadKey)}
                                className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#2E3133] hover:bg-[#FAF8F3]"
                              >
                                Details
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </HorizontalScrollTable>
            )}

            {cpListData && cpListData.pagination.totalPages > 1 && (
              <div className="mt-4 flex items-center justify-between border-t border-[#E5E0D5] pt-4 text-xs text-[#666A6E]">
                <span>
                  Page {cpListData.pagination.page} of {cpListData.pagination.totalPages} (
                  {cpListData.pagination.total} records)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={cpListPage <= 1}
                    onClick={() => setCpListPage((p) => p - 1)}
                    className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={cpListPage >= cpListData.pagination.totalPages}
                    onClick={() => setCpListPage((p) => p + 1)}
                    className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </SectionCard>
        </div>
      ) : (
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
            ...(data?.platformBreakdown ?? []).filter(
              (pl) => pl.total > 0 || platformFilter === pl.platform
            ),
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

        <div className="mb-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#666A6E]" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setPage(1);
                  setSearch(e.target.value);
                }}
                placeholder="Search name, email, phone, lead ID, campaign..."
                className="w-full rounded-lg border border-[#E5E0D5] bg-white py-2 pl-9 pr-3 text-sm text-[#2E3133] placeholder-[#666A6E] focus:border-[#D97D16] focus:outline-none"
              />
            </div>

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
              className="max-w-[190px] rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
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
              className="max-w-[195px] rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
            >
              <option value="">
                {projectFilter
                  ? `Campaigns (${filteredCampaignOptions.length})`
                  : "All Campaigns"}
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
              className="max-w-[195px] rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
            >
              <option value="">
                {campaignFilter || projectFilter
                  ? `Forms (${filteredFormOptions.length})`
                  : "All Forms"}
              </option>
              {filteredFormOptions.map((f) => (
                <option key={f.formId} value={f.formId}>
                  {f.formName} ({f.total})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value);
              }}
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-semibold text-[#2E3133]"
            >
              <option value="">All Statuses</option>
              {LEAD_STAGE_LIST.map((st) => (
                <option key={st.value} value={st.value}>
                  {st.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by ERP status"
              value={erpFilter}
              onChange={(e) => {
                setPage(1);
                setErpFilter(e.target.value);
              }}
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-semibold text-[#2E3133]"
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
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-semibold text-[#2E3133]"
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
              className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-semibold text-[#2E3133]"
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

            {(search ||
              platformFilter ||
              projectFilter ||
              campaignFilter ||
              formFilter ||
              statusFilter ||
              erpFilter ||
              capiFilter ||
              datePreset !== "ALL") && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-2.5 py-1.5 text-xs font-semibold text-[#666A6E] hover:text-[#2E3133]"
              >
                <X className="h-3.5 w-3.5" />
                Reset
              </button>
            )}
          </div>
        </div>

        {selectedIds.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[#7A4409]">
              <ArrowLeftRight className="h-4 w-4 text-[#D97D16]" />
              <span>{selectedIds.length} lead(s) selected for Cross-Pitch</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const picked = (data?.leads ?? []).filter((l) => selectedIds.includes(l.id));
                  if (picked.length === 0) {
                    setCpTargetIds(selectedIds);
                    setCpTargetProject("");
                    setCpModalOpen(true);
                    return;
                  }
                  openCrossPitchModal(picked);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3 py-1.5 font-semibold text-white hover:bg-[#B8660C]"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                Cross-Pitch Selected ({selectedIds.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 font-semibold text-[#666A6E] hover:text-[#2E3133]"
              >
                Clear
              </button>
            </div>
          </div>
        )}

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
            rightHint="Scroll right if needed on narrow screens"
          >
            <table className="w-full min-w-[890px] text-left text-[13px]">
              <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase tracking-wide text-[#666A6E]">
                <tr>
                  <th className="w-8 px-2.5 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Select all visible leads"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      className="h-4 w-4 rounded border-[#D4CBB8] accent-[#D97D16]"
                    />
                  </th>
                  <th className="px-2.5 py-2.5">Date</th>
                  <th className="px-2.5 py-2.5">Lead</th>
                  <th className="px-2.5 py-2.5">Phone</th>
                  <th className="px-2.5 py-2.5">Campaign / Project</th>
                  <th className="px-2.5 py-2.5">Status</th>
                  <th className="px-2.5 py-2.5">ERP / CAPI Sync</th>
                  <th className="px-2.5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E0D5]">
                {data?.leads.map((lead) => (
                  <tr
                    key={lead.id}
                    className={`hover:bg-[#FAF8F3] ${
                      selectedIds.includes(lead.id) ? "bg-[#FFF9F0]" : ""
                    }`}
                  >
                    <td className="px-2.5 py-2.5 align-middle">
                      <input
                        type="checkbox"
                        aria-label={`Select ${lead.name ?? lead.leadgenId}`}
                        checked={selectedIds.includes(lead.id)}
                        onChange={() => toggleSelectLead(lead.id)}
                        className="h-4 w-4 rounded border-[#D4CBB8] accent-[#D97D16]"
                      />
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-xs text-[#2E3133]">
                      {(() => {
                        const dt = new Date(lead.metaCreatedTime ?? lead.createdAt);
                        return (
                          <>
                            <div className="font-medium">
                              {dt.toLocaleDateString("en-IN", {
                                day: "2-digit",
                                month: "short",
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
                    <td className="w-[190px] max-w-[190px] overflow-hidden px-2.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => void openLeadDetail(lead.id)}
                        className="group flex w-full max-w-full min-w-0 items-start gap-2 text-left"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#FFF5E8] text-[10px] font-bold text-[#B8660C] transition-colors group-hover:bg-[#D97D16] group-hover:text-white">
                          {getInitials(lead.name)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="break-words text-[13px] font-semibold leading-snug text-[#2E3133] group-hover:text-[#D97D16]">
                            {lead.name ?? "Unnamed Lead"}
                          </div>
                          <div
                            className="mt-0.5 break-all font-mono text-[10px] leading-tight text-[#666A6E]"
                            title={lead.leadgenId}
                          >
                            {lead.leadgenId}
                          </div>
                        </div>
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-xs text-[#2E3133]">
                      <div className="font-mono font-medium">
                        {lead.phone ?? lead.phone10Digit ?? "—"}
                      </div>
                    </td>
                    <td className="max-w-[205px] overflow-hidden px-2.5 py-2.5 text-xs text-[#2E3133]">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`inline-flex shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${getPlatformPillClass(
                            lead.platform
                          )}`}
                        >
                          {lead.platform?.startsWith("PROVIDER:")
                            ? lead.platform
                                .slice(9)
                                .replace(/_/g, " ")
                                .toUpperCase()
                            : lead.platform?.toLowerCase() === "ig"
                              ? "IG"
                              : lead.platform?.toLowerCase() === "fb"
                                ? "FB"
                                : lead.platform === "SEO"
                                  ? "SEO"
                                  : lead.platform === "GOOGLE_ADS"
                                    ? "G-Ads"
                                    : lead.platform === "META_WEBSITE"
                                      ? "Meta Web"
                                      : "META"}
                        </span>
                        <span
                          className="truncate font-semibold text-[#2E3133]"
                          title={lead.campaignName ?? lead.formId ?? undefined}
                        >
                          {lead.campaignName ?? lead.formId ?? "—"}
                        </span>
                      </div>
                      {(lead.mappedProjectName || lead.mappedFormName) && (
                        <div
                          className="mt-0.5 truncate text-[11px] font-medium text-[#B8660C]"
                          title={[lead.mappedProjectName, lead.mappedFormName]
                            .filter(Boolean)
                            .join(" • ")}
                        >
                          {lead.mappedProjectName ?? lead.mappedFormName}
                        </div>
                      )}
                    </td>
                    <td className="px-2.5 py-2.5">
                      <LeadStatusBadge
                        status={lead.status}
                        leadStage={lead.leadStage}
                        erpStatus={lead.erpStatus}
                        erpLeadStage={lead.erpLeadStage}
                        erpAnalysisParam={lead.erpAnalysisParam}
                      />
                      {(lead.erpLeadStage || lead.erpStatus) && (
                        <div
                          className="mt-1 max-w-[135px] truncate text-[11px] font-medium text-[#2E3133]"
                          title={`ERP Status: ${lead.erpLeadStage ?? lead.erpStatus}`}
                        >
                          ERP: {lead.erpLeadStage ?? lead.erpStatus}
                        </div>
                      )}
                      {lead.erpAnalysisParam && (
                        <div
                          className="max-w-[135px] truncate text-[10px] text-[#666A6E]"
                          title={`AP: ${lead.erpAnalysisParam}`}
                        >
                          AP: {lead.erpAnalysisParam}
                        </div>
                      )}
                    </td>
                    <td className="px-2.5 py-2.5">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-1.5">
                          <span className="w-8 shrink-0 text-[10px] font-bold uppercase text-[#666A6E]">
                            ERP
                          </span>
                          <SyncStatusBadge
                            status={lead.erpSyncStatus}
                            inDlq={lead.erpInDlq}
                            error={lead.erpLastError}
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="w-8 shrink-0 text-[10px] font-bold uppercase text-[#666A6E]">
                            CAPI
                          </span>
                          <SyncStatusBadge
                            status={lead.capiSyncStatus}
                            inDlq={lead.capiInDlq}
                            error={lead.capiLastError}
                          />
                        </div>
                        {lead.crossPitch?.crossPitchedAt &&
                          lead.crossPitch.erpStatus === "SYNCED" && (
                            <div
                              className="inline-flex w-fit items-center gap-1 rounded-full border border-[#F0CFA3] bg-[#FFF5E8] px-2 py-0.5 text-[10px] font-bold text-[#B8660C]"
                              title={`Cross-Pitched to ${lead.crossPitch.targetProject}`}
                            >
                              <ArrowLeftRight className="h-2.5 w-2.5" />
                              CP → {lead.crossPitch.targetProject.replace(/^Guru Punvaanii\s+/i, "")}
                            </div>
                          )}
                      </div>
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1">
                        {lead.crossPitch?.crossPitchedAt &&
                        lead.crossPitch.erpStatus === "SYNCED" ? (
                          <button
                            type="button"
                            onClick={() => openCrossPitchModal([lead])}
                            className="inline-flex whitespace-nowrap items-center gap-1 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-1 text-[11px] font-semibold text-[#059669]"
                            title="Already one-time cross-pitched"
                          >
                            <ArrowLeftRight className="h-3 w-3" />
                            Cross-Pitched
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openCrossPitchModal([lead])}
                            className="inline-flex whitespace-nowrap items-center gap-1 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-2 py-1 text-[11px] font-semibold text-[#B8660C] hover:bg-[#FDE6C4]"
                          >
                            <ArrowLeftRight className="h-3 w-3" />
                            Cross-Pitch
                          </button>
                        )}
                        {lead.recordOrigin === "WEBSITE_MYSQL" ? (
                          <button
                            type="button"
                            onClick={() => void openLeadDetail(lead.id)}
                            className="inline-flex whitespace-nowrap items-center gap-1 rounded-lg border border-[#E5E0D5] bg-white px-2 py-1 text-[11px] font-semibold text-[#666A6E] hover:bg-[#FAF8F3] hover:text-[#2E3133]"
                          >
                            Details
                          </button>
                        ) : (
                          <>
                            {lead.status === "RAW" && (
                              <button
                                type="button"
                                disabled={busyId === lead.id}
                                onClick={() => void handleUpdateStatus(lead.id, "PROJECT_QUALIFIED")}
                                className="inline-flex whitespace-nowrap items-center gap-1 rounded-lg bg-[#D97D16] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
                              >
                                <Sparkles className="h-3 w-3" />
                                Qualify
                              </button>
                            )}
                            {lead.status === "QUALIFIED" && (
                              <button
                                type="button"
                                onClick={() => void openLeadDetail(lead.id)}
                                title="Lead is qualified — click to view details"
                                className="inline-flex whitespace-nowrap items-center gap-1 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-1 text-[11px] font-semibold text-[#059669] hover:bg-[#D1FAE5]"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                Qualified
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
                                className="inline-flex whitespace-nowrap items-center gap-1 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-2 py-1 text-[11px] font-semibold text-[#B8660C] hover:bg-[#FDE6C4] disabled:opacity-50"
                              >
                                <RefreshCw className="h-3 w-3" />
                                Retry
                              </button>
                            )}
                          </>
                        )}
                      </div>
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
      )}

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
                    <LeadStatusBadge
                      status={selectedLead.status}
                      leadStage={selectedLead.leadStage}
                      erpStatus={selectedLead.erpStatus}
                      erpLeadStage={selectedLead.erpLeadStage}
                      erpAnalysisParam={selectedLead.erpAnalysisParam}
                    />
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
                    onClick={() => void handleUpdateStatus(selectedLead.id, "PROJECT_QUALIFIED")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Project Qualified
                  </button>
                  <button
                    type="button"
                    disabled={busyId === selectedLead.id}
                    onClick={() => void handleUpdateStatus(selectedLead.id, "META_QUALIFIED")}
                    className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50"
                  >
                    Meta Qualified
                  </button>
                  <button
                    type="button"
                    disabled={busyId === selectedLead.id}
                    onClick={() => void handleUpdateStatus(selectedLead.id, "SITE_VISITED")}
                    className="rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-100 disabled:opacity-50"
                  >
                    Site Visited
                  </button>
                  <button
                    type="button"
                    disabled={busyId === selectedLead.id}
                    onClick={() => void handleUpdateStatus(selectedLead.id, "BOOKED")}
                    className="rounded-lg bg-[#059669] px-3 py-2 text-xs font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
                  >
                    Booked
                  </button>
                  <button
                    type="button"
                    disabled={busyId === selectedLead.id}
                    onClick={() => void handleUpdateStatus(selectedLead.id, "NOT_INTERESTED")}
                    className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#666A6E] hover:bg-[#F9F8F6] disabled:opacity-50"
                  >
                    Not Interested
                  </button>
                  <button
                    type="button"
                    disabled={busyId === selectedLead.id}
                    onClick={() => void handleUpdateStatus(selectedLead.id, "JUNK")}
                    className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-xs font-semibold text-[#E11D48] hover:bg-[#FFE4E6] disabled:opacity-50"
                  >
                    Junk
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

              {selectedLead.crossPitch && (
                <div className="rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] p-4 text-xs text-[#2E3133]">
                  <div className="flex items-center justify-between">
                    <span className="font-bold uppercase tracking-wider text-[#B8660C]">
                      Cross-Pitch Status (Dashboard Only)
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        selectedLead.crossPitch.erpStatus === "SYNCED"
                          ? "bg-[#ECFDF5] text-[#059669]"
                          : "bg-[#FFF1F2] text-[#E11D48]"
                      }`}
                    >
                      {selectedLead.crossPitch.erpStatus}
                    </span>
                  </div>
                  <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                    <div>
                      <span className="text-[#666A6E]">From Project:</span>{" "}
                      <span className="font-semibold">
                        {selectedLead.crossPitch.fromProject ?? "—"}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#666A6E]">Sent To Project:</span>{" "}
                      <span className="font-semibold text-[#B8660C]">
                        {selectedLead.crossPitch.targetProject}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#666A6E]">ERP Source:</span>{" "}
                      <span className="font-semibold">{selectedLead.crossPitch.erpSource}</span>
                    </div>
                    <div>
                      <span className="text-[#666A6E]">Source Name:</span>{" "}
                      <span className="font-mono">{selectedLead.crossPitch.erpSourceName}</span>
                    </div>
                  </div>
                  {selectedLead.crossPitch.erpError && (
                    <div className="mt-2 text-[#E11D48]">
                      Error: {selectedLead.crossPitch.erpError}
                    </div>
                  )}
                </div>
              )}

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
      {/* Cross-Pitch Modal */}
      {cpModalOpen && (() => {
        const selectedMapping = cpMappings.find(
          (m) => m.targetProject.toLowerCase() === cpTargetProject.trim().toLowerCase()
        );
        const modalLeads = (data?.leads ?? []).filter((l) => cpTargetIds.includes(l.id));
        const alreadyPitchedCount = modalLeads.filter(
          (l) => l.crossPitch?.crossPitchedAt && l.crossPitch.erpStatus === "SYNCED"
        ).length;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#2E3133]/40 p-4 backdrop-blur-xs">
            <div className="w-full max-w-lg rounded-2xl border border-[#E5E0D5] bg-white p-6 shadow-2xl">
              <div className="flex items-start justify-between border-b border-[#E5E0D5] pb-3">
                <div>
                  <h3 className="text-base font-bold text-[#2E3133]">
                    Cross-Pitch to Another Project
                  </h3>
                  <p className="mt-0.5 text-xs text-[#666A6E]">
                    {cpTargetIds.length} lead(s) selected • One-time ERP push using Target Project
                    Cross-Pitch Mapping
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCpModalOpen(false)}
                  className="rounded-lg p-1 text-[#666A6E] hover:bg-[#FAF8F3] hover:text-[#2E3133]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#2E3133]">
                    Select Target Project <span className="text-[#E11D48]">*</span>
                  </label>
                  <select
                    value={cpTargetProject}
                    onChange={(e) => setCpTargetProject(e.target.value)}
                    className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-sm text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
                  >
                    <option value="">Choose Target Project...</option>
                    {cpProjects.map((proj) => {
                      const hasMapping = cpMappings.some(
                        (m) =>
                          m.isActive &&
                          m.targetProject.toLowerCase() === proj.toLowerCase()
                      );
                      return (
                        <option key={proj} value={proj}>
                          {proj}
                          {hasMapping ? " ✓ (Mapping Ready)" : " (No Mapping Set)"}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {cpTargetProject && !selectedMapping && (
                  <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3 text-xs text-[#E11D48]">
                    <div>
                      <strong>No Cross-Pitch Mapping found</strong> for &ldquo;{cpTargetProject}
                      &rdquo;.
                    </div>
                    <Link
                      href="/form-mapping?tab=cross-pitch"
                      className="mt-1 inline-block font-semibold underline"
                    >
                      Open Cross-Pitch Mapping tab to configure →
                    </Link>
                  </div>
                )}

                {selectedMapping && !selectedMapping.isActive && (
                  <div className="rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] p-3 text-xs text-[#B8660C]">
                    Mapping for &ldquo;{selectedMapping.targetProject}&rdquo; is currently Paused.
                    Activate it in Cross-Pitch Mapping first.
                  </div>
                )}

                {selectedMapping && selectedMapping.isActive && (
                  <div className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-3.5 text-xs space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#B8660C]">
                      StrategicERP Mapping Preview
                    </div>
                    <div>
                      <span className="text-[#666A6E]">Target Project (15730):</span>{" "}
                      <span className="font-semibold text-[#2E3133]">
                        {selectedMapping.targetProject}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#666A6E]">ERP Source (31228):</span>{" "}
                      <span className="font-semibold text-[#2E3133]">
                        {selectedMapping.erpSource}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#666A6E]">ERP Source Name (31229):</span>{" "}
                      <span className="font-mono font-semibold text-[#2E3133]">
                        {selectedMapping.erpSourceName}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#666A6E]">ERP Source Desc (31230):</span>{" "}
                      <span className="font-mono text-[#2E3133]">
                        {selectedMapping.erpSourceDescription || "—"}
                      </span>
                    </div>
                    <div className="pt-1 text-[11px] text-[#666A6E]">
                      Original project details stay only in LeadFlow dashboard — ERP receives clean
                      customer info without prior project tags.
                    </div>
                  </div>
                )}

                {alreadyPitchedCount > 0 && (
                  <div className="rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] px-3 py-2 text-xs font-medium text-[#B8660C]">
                    {alreadyPitchedCount} selected lead(s) already one-time cross-pitched — woh
                    automatically skip ho jayengi.
                  </div>
                )}
              </div>

              <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#E5E0D5] pt-4">
                <button
                  type="button"
                  onClick={() => setCpModalOpen(false)}
                  className="rounded-lg border border-[#E5E0D5] bg-white px-4 py-2 text-xs font-semibold text-[#666A6E] hover:bg-[#FAF8F3]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    cpSubmitting || !selectedMapping || !selectedMapping.isActive
                  }
                  onClick={() => void handleConfirmCrossPitch()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  {cpSubmitting ? "Pushing to ERP..." : "Confirm Cross-Pitch to ERP"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
