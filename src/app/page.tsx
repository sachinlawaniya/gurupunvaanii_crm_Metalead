"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  Sparkles,
  X,
  AlertCircle,
  TrendingUp,
  Link2,
} from "lucide-react";

type LeadStatus = "RAW" | "QUALIFIED" | "DISQUALIFIED" | "CONVERTED";
type SyncStatus = "PENDING" | "SYNCED" | "FAILED" | "SKIPPED";

interface LeadRecord {
  id: string;
  leadgenId: string;
  pageId: string | null;
  formId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adName: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  phone10Digit: string | null;
  city: string | null;
  source: string;
  customFields: Record<string, string> | null;
  rawFieldData: Array<{ name: string; values: string[] }>;
  status: LeadStatus;
  erpLeadId: string | null;
  erpSyncStatus: SyncStatus;
  erpInDlq: boolean;
  erpLastError: string | null;
  capiSyncStatus: SyncStatus;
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
    capiSynced: number;
    capiFailed: number;
    dlqCount: number;
  };
  campaignBreakdown: Array<{
    campaignId: string;
    campaignName: string;
    total: number;
    raw: number;
    qualified: number;
    converted: number;
    capiSynced: number;
  }>;
}

function SyncBadge({
  status,
  inDlq,
  error,
}: {
  status: SyncStatus;
  inDlq: boolean;
  error?: string | null;
}) {
  const colors: Record<SyncStatus, string> = {
    PENDING: "border-[#F0CFA3] bg-[#FFF6E9] text-[#B8660C]",
    SYNCED: "border-[#A7F3D0] bg-[#ECFDF5] text-[#2E3133]",
    FAILED: "border-rose-200 bg-rose-50 text-rose-700",
    SKIPPED: "border-[#DCD6CA] bg-[#F4F1EA] text-[#666A6E]",
  };
  return (
    <span
      title={error ?? undefined}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${colors[status]}`}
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

function LeadStatusBadge({ status }: { status: LeadStatus }) {
  const styles: Record<LeadStatus, string> = {
    RAW: "bg-[#F4EFE4] text-[#5C5549] border-[#DFD5C0]",
    QUALIFIED: "bg-[#FFF6E9] text-[#B8660C] border-[#F0CFA3]",
    DISQUALIFIED: "bg-stone-100 text-stone-500 border-stone-200",
    CONVERTED: "bg-[#ECFDF5] text-[#2E3133] border-[#A7F3D0]",
  };
  return (
    <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-semibold ${styles[status]}`}>
      {status}
    </span>
  );
}

export default function DashboardPage() {
  const [data, setData] = useState<LeadsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [campaignFilter, setCampaignFilter] = useState("");
  const [datePreset, setDatePreset] = useState<
    "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D" | "CUSTOM"
  >("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [erpFilter, setErpFilter] = useState("");
  const [capiFilter, setCapiFilter] = useState("");
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedLead, setSelectedLead] = useState<LeadDetail | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [metaConnected, setMetaConnected] = useState<boolean | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [syncingMeta, setSyncingMeta] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/meta/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((h: { metaConnected?: boolean } | null) => {
        if (h) setMetaConnected(Boolean(h.metaConnected));
      })
      .catch(() => {});
  }, []);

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
      const today = fmt(now);
      setStartDate(today);
      setEndDate(today);
    } else if (preset === "YESTERDAY") {
      const yest = new Date(now);
      yest.setDate(yest.getDate() - 1);
      const s = fmt(yest);
      setStartDate(s);
      setEndDate(s);
    } else if (preset === "7D") {
      const past = new Date(now);
      past.setDate(past.getDate() - 6);
      setStartDate(fmt(past));
      setEndDate(fmt(now));
    } else if (preset === "30D") {
      const past = new Date(now);
      past.setDate(past.getDate() - 29);
      setStartDate(fmt(past));
      setEndDate(fmt(now));
    }
  };

  const loadLeads = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      const yesterdayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0);
      const yesterdayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59, 999);

      const params = new URLSearchParams({
        page: String(page),
        limit: "20",
        todayStart: todayStart.toISOString(),
        todayEnd: todayEnd.toISOString(),
        yesterdayStart: yesterdayStart.toISOString(),
        yesterdayEnd: yesterdayEnd.toISOString(),
      });
      if (search) params.set("search", search);
      if (statusFilter) params.set("status", statusFilter);
      if (campaignFilter) params.set("campaignId", campaignFilter);
      if (startDate) {
        params.set("startDate", new Date(`${startDate}T00:00:00`).toISOString());
      }
      if (endDate) {
        params.set("endDate", new Date(`${endDate}T23:59:59.999`).toISOString());
      }
      if (erpFilter) params.set("erpSyncStatus", erpFilter);
      if (capiFilter) params.set("capiSyncStatus", capiFilter);

      const res = await fetch(`/api/leads?${params.toString()}`);
      if (res.ok) {
        const json = (await res.json()) as LeadsApiResponse;
        setData(json);
        setLastUpdated(
          new Date().toLocaleTimeString("en-IN", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        );
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, search, statusFilter, campaignFilter, startDate, endDate, erpFilter, capiFilter]);

  useEffect(() => {
    void loadLeads(false);
  }, [loadLeads]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadLeads(true);
      }
    }, 30_000);

    // Every 2 minutes while tab is active, pull new leads from Meta ACTIVE ads automatically
    const metaSyncTimer = setInterval(() => {
      if (document.visibilityState === "visible" && metaConnected) {
        void fetch("/api/leads/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force: false }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((res: { summary?: { directSaved?: number; missingQueued?: number } } | null) => {
            if (
              res?.summary &&
              ((res.summary.directSaved ?? 0) > 0 || (res.summary.missingQueued ?? 0) > 0)
            ) {
              void loadLeads(true);
            }
          })
          .catch(() => {});
      }
    }, 120_000);

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void loadLeads(true);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      clearInterval(metaSyncTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [autoRefresh, loadLeads, metaConnected]);

  const handleSyncMetaNow = async () => {
    setSyncingMeta(true);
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
      if (!res.ok) throw new Error(json.error ?? "Sync failed");
      const added = (json.summary?.directSaved ?? 0) + (json.summary?.missingQueued ?? 0);
      showToast(
        added > 0
          ? `Synced ${added} new lead(s) from Meta!`
          : `Checked ${json.summary?.leadsChecked ?? 0} recent Meta leads — already up to date.`
      );
      await loadLeads(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Meta sync failed");
    } finally {
      setSyncingMeta(false);
    }
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const handleUpdateStatus = async (leadId: string, status: LeadStatus) => {
    setBusyId(leadId);
    try {
      const res = await fetch(`/api/leads/${leadId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const json = (await res.json()) as {
        capiQueued?: boolean;
        capiDelivered?: boolean;
        capiError?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Status update failed");
      showToast(
        json.capiDelivered
          ? `Lead marked ${status} and synced to Meta CAPI!`
          : json.capiQueued
            ? `Lead marked ${status} and queued for Meta CAPI CRM sync.`
            : json.capiError
              ? `Lead marked ${status}, but CAPI failed: ${json.capiError}`
              : `Lead marked ${status}.`
      );
      await loadLeads();
      if (selectedLead?.id === leadId) {
        await openLeadDetail(leadId);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update lead");
    } finally {
      setBusyId(null);
    }
  };

  const handleResync = async (leadId: string, target: "ERP" | "CAPI" | "BOTH") => {
    setBusyId(leadId);
    try {
      const res = await fetch(`/api/leads/${leadId}/resync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      const json = (await res.json()) as {
        queued?: string[];
        errors?: string[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Re-sync failed");
      const errNote = json.errors?.length ? ` (${json.errors.join("; ")})` : "";
      showToast(`Re-sync result: ${(json.queued ?? []).join(", ") || "none"}${errNote}`);
      await loadLeads();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Re-sync failed");
    } finally {
      setBusyId(null);
    }
  };

  const openLeadDetail = async (leadId: string) => {
    const res = await fetch(`/api/leads/${leadId}`);
    if (res.ok) {
      const json = (await res.json()) as { lead: LeadDetail };
      setSelectedLead(json.lead);
    }
  };

  const funnel = data?.funnel ?? {
    total: 0,
    today: 0,
    yesterday: 0,
    raw: 0,
    qualified: 0,
    disqualified: 0,
    converted: 0,
    erpSynced: 0,
    erpFailed: 0,
    capiSynced: 0,
    capiFailed: 0,
    dlqCount: 0,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#2E3133]">
            Lead Funnel &amp; Parallel Sync Operations
          </h1>
          <p className="text-sm text-[#666A6E]">
            Real-time Meta Lead Ads ingestion running alongside your existing ERP with automated CAPI feedback.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {lastUpdated && (
            <span className="text-xs text-[#6B7075]">Updated {lastUpdated}</span>
          )}
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
              autoRefresh
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#2E3133]"
                : "border-[#DCD6CA] bg-white text-[#666A6E]"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                autoRefresh ? "animate-pulse bg-[#2E3133]" : "bg-[#B8AFA0]"
              }`}
            />
            Live: {autoRefresh ? "ON (30s)" : "OFF"}
          </button>
          <button
            type="button"
            disabled={syncingMeta}
            onClick={() => void handleSyncMetaNow()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#B8660C] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingMeta ? "animate-spin" : ""}`} />
            {syncingMeta ? "Syncing Meta..." : "Sync Meta Leads"}
          </button>
          <button
            onClick={() => void loadLeads()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#DCD6CA] bg-white px-3.5 py-2 text-sm font-medium text-[#2E3133] hover:bg-[#F3F0E8]"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {metaConnected === false && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] p-5">
          <div>
            <h2 className="text-base font-semibold text-[#2E3133]">
              Connect Your Facebook Account to Auto-Assign Pages &amp; Lead Forms
            </h2>
            <p className="mt-1 text-xs text-[#666A6E]">
              Log in with Facebook to grant leadgen &amp; ads scopes — you&apos;ll be taken straight to the auto-assign &amp; mapping page.
            </p>
          </div>
          <a
            href="/api/meta/oauth/login"
            className="inline-flex items-center gap-2 rounded-lg bg-[#D97D16] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#B8660C]"
          >
            <Link2 className="h-4 w-4" />
            Login with Facebook
          </a>
        </div>
      )}

      {toast && (
        <div className="rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-4 py-2.5 text-sm font-medium text-[#B8660C]">
          {toast}
        </div>
      )}

      {/* Funnel KPI Grid */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-[#666A6E]">Total Leads</div>
          <div className="mt-1 text-2xl font-bold text-[#2E3133]">{funnel.total}</div>
          <div className="mt-1 text-xs text-[#787D82]">Raw: {funnel.raw}</div>
        </div>
        <button
          type="button"
          onClick={() => applyDatePreset(datePreset === "TODAY" ? "ALL" : "TODAY")}
          title="Click to filter Today's leads"
          className={`rounded-xl border p-4 text-left shadow-xs transition-colors ${
            datePreset === "TODAY"
              ? "border-[#D97D16] bg-[#FFF5E8]"
              : "border-[#E5E0D5] bg-white hover:bg-[#FAF8F3]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#B8660C]">Today</span>
            {datePreset === "TODAY" && (
              <span className="rounded border border-[#F0CFA3] bg-[#FFF6E9] px-1.5 py-0.5 text-[10px] font-semibold text-[#B8660C]">
                Filtered
              </span>
            )}
          </div>
          <div className="mt-1 text-2xl font-bold text-[#D97D16]">{funnel.today}</div>
          <div className="mt-1 text-xs text-[#787D82]">
            {new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
          </div>
        </button>
        <button
          type="button"
          onClick={() => applyDatePreset(datePreset === "YESTERDAY" ? "ALL" : "YESTERDAY")}
          title="Click to filter Yesterday's leads"
          className={`rounded-xl border p-4 text-left shadow-xs transition-colors ${
            datePreset === "YESTERDAY"
              ? "border-[#D97D16] bg-[#FFF5E8]"
              : "border-[#E5E0D5] bg-white hover:bg-[#FAF8F3]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#666A6E]">Yesterday</span>
            {datePreset === "YESTERDAY" && (
              <span className="rounded border border-[#F0CFA3] bg-[#FFF6E9] px-1.5 py-0.5 text-[10px] font-semibold text-[#B8660C]">
                Filtered
              </span>
            )}
          </div>
          <div className="mt-1 text-2xl font-bold text-[#2E3133]">{funnel.yesterday}</div>
          <div className="mt-1 text-xs text-[#787D82]">
            {new Date(Date.now() - 86_400_000).toLocaleDateString("en-IN", {
              day: "2-digit",
              month: "short",
            })}
          </div>
        </button>
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-[#B8660C]">Qualified</div>
          <div className="mt-1 text-2xl font-bold text-[#D97D16]">{funnel.qualified}</div>
          <div className="mt-1 text-xs text-[#787D82]">
            {funnel.total > 0 ? `${Math.round(((funnel.qualified + funnel.converted) / funnel.total) * 100)}% qual rate` : "0%"}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-[#2E3133]">Converted</div>
          <div className="mt-1 text-2xl font-bold text-[#2E3133]">{funnel.converted}</div>
          <div className="mt-1 text-xs text-[#787D82]">Disqualified: {funnel.disqualified}</div>
        </div>
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-[#666A6E]">ERP Synced</div>
          <div className="mt-1 text-2xl font-bold text-[#2E3133]">{funnel.erpSynced}</div>
          <div className="mt-1 text-xs text-rose-600">Failed: {funnel.erpFailed}</div>
        </div>
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-[#666A6E]">Meta CAPI Sent</div>
          <div className="mt-1 text-2xl font-bold text-[#2E3133]">{funnel.capiSynced}</div>
          <div className="mt-1 text-xs text-rose-600">Failed: {funnel.capiFailed}</div>
        </div>
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs">
          <div className="text-xs font-medium text-[#B8660C]">DLQ Queue</div>
          <div className="mt-1 text-2xl font-bold text-[#D97D16]">{funnel.dlqCount}</div>
          <div className="mt-1 text-xs text-[#787D82]">Needs manual retry</div>
        </div>
      </div>

      {/* Campaign Breakdown */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
        <div className="mb-3 flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-[#D97D16]" />
          <h2 className="text-sm font-semibold text-[#2E3133]">Campaign-Wise Funnel Breakdown</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-xs uppercase text-[#666A6E]">
              <tr>
                <th className="px-3 py-2.5">Campaign</th>
                <th className="px-4 py-2.5">Total</th>
                <th className="px-4 py-2.5">Raw</th>
                <th className="px-4 py-2.5">Qualified</th>
                <th className="px-4 py-2.5">Converted</th>
                <th className="px-4 py-2.5">CAPI Synced</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAE6DC]">
              {(data?.campaignBreakdown ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-xs text-[#787D82]">
                    No campaign lead data yet.
                  </td>
                </tr>
              ) : (
                data?.campaignBreakdown.map((c) => {
                  const selected = campaignFilter === c.campaignId;
                  return (
                    <tr
                      key={c.campaignId}
                      onClick={() => {
                        setPage(1);
                        setCampaignFilter((prev) =>
                          prev === c.campaignId ? "" : c.campaignId
                        );
                      }}
                      title="Click to filter leads by this campaign"
                      className={`cursor-pointer transition-colors ${
                        selected ? "bg-[#FFF5E8]" : "hover:bg-[#FAF8F3]"
                      }`}
                    >
                      <td className="px-3 py-2.5 font-medium text-[#2E3133]">
                        {c.campaignName}
                        {selected && (
                          <span className="ml-2 rounded border border-[#F0CFA3] bg-[#FFF6E9] px-1.5 py-0.5 text-[10px] font-semibold text-[#B8660C]">
                            Filtered
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[#3A3D3F]">{c.total}</td>
                      <td className="px-4 py-2.5 text-[#666A6E]">{c.raw}</td>
                      <td className="px-4 py-2.5 font-medium text-[#D97D16]">{c.qualified}</td>
                      <td className="px-4 py-2.5 font-medium text-[#2E3133]">{c.converted}</td>
                      <td className="px-4 py-2.5 text-[#3A3D3F]">{c.capiSynced}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Filters + Leads Table */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#787D82]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search name, email, phone, leadgen_id, campaign..."
              className="w-full rounded-lg border border-[#DCD6CA] bg-[#FFFFFF] py-2 pl-9 pr-3 text-sm text-[#2E3133] placeholder-[#948B7B] focus:border-[#D97D16] focus:outline-none"
            />
          </div>

          <select
            value={campaignFilter}
            onChange={(e) => {
              setPage(1);
              setCampaignFilter(e.target.value);
            }}
            className="max-w-[220px] rounded-lg border border-[#DCD6CA] bg-[#FFFFFF] px-3 py-2 text-sm text-[#2E3133]"
          >
            <option value="">All Campaigns</option>
            {(data?.campaignBreakdown ?? []).map((c) => (
              <option key={c.campaignId} value={c.campaignId}>
                {c.campaignName} ({c.total})
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="rounded-lg border border-[#DCD6CA] bg-[#FFFFFF] px-3 py-2 text-sm text-[#2E3133]"
          >
            <option value="">All Statuses</option>
            <option value="RAW">RAW</option>
            <option value="QUALIFIED">QUALIFIED</option>
            <option value="CONVERTED">CONVERTED</option>
            <option value="DISQUALIFIED">DISQUALIFIED</option>
          </select>

          <select
            value={erpFilter}
            onChange={(e) => {
              setPage(1);
              setErpFilter(e.target.value);
            }}
            className="rounded-lg border border-[#DCD6CA] bg-[#FFFFFF] px-3 py-2 text-sm text-[#2E3133]"
          >
            <option value="">ERP: All</option>
            <option value="PENDING">ERP: PENDING</option>
            <option value="SYNCED">ERP: SYNCED</option>
            <option value="SKIPPED">ERP: SKIPPED</option>
            <option value="FAILED">ERP: FAILED</option>
          </select>

          <select
            value={capiFilter}
            onChange={(e) => {
              setPage(1);
              setCapiFilter(e.target.value);
            }}
            className="rounded-lg border border-[#DCD6CA] bg-[#FFFFFF] px-3 py-2 text-sm text-[#2E3133]"
          >
            <option value="">CAPI: All</option>
            <option value="PENDING">CAPI: PENDING</option>
            <option value="SYNCED">CAPI: SYNCED</option>
            <option value="FAILED">CAPI: FAILED</option>
          </select>

          <select
            value={datePreset}
            onChange={(e) =>
              applyDatePreset(
                e.target.value as "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D" | "CUSTOM"
              )
            }
            className="rounded-lg border border-[#DCD6CA] bg-[#FFFFFF] px-3 py-2 text-sm text-[#2E3133]"
          >
            <option value="ALL">All Dates</option>
            <option value="TODAY">Today</option>
            <option value="YESTERDAY">Yesterday</option>
            <option value="7D">Last 7 Days</option>
            <option value="30D">Last 30 Days</option>
            <option value="CUSTOM">Custom Range</option>
          </select>

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setPage(1);
                setDatePreset("CUSTOM");
                setStartDate(e.target.value);
              }}
              aria-label="From date"
              className="rounded-lg border border-[#DCD6CA] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#2E3133]"
            />
            <span className="text-xs text-[#787D82]">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setPage(1);
                setDatePreset("CUSTOM");
                setEndDate(e.target.value);
              }}
              aria-label="To date"
              className="rounded-lg border border-[#DCD6CA] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#2E3133]"
            />
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => applyDatePreset("ALL")}
                className="rounded-lg border border-[#DCD6CA] bg-[#F9F8F6] px-2.5 py-1.5 text-xs text-[#4B4F53] hover:bg-[#EFECE4]"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#E5E0D5] bg-[#F9F8F6] text-xs uppercase text-[#666A6E]">
              <tr>
                <th className="px-3 py-2.5">Date / Time</th>
                <th className="px-3 py-2.5">Name &amp; ID</th>
                <th className="px-3 py-2.5">Contact</th>
                <th className="px-3 py-2.5">Campaign / City</th>
                <th className="px-3 py-2.5">Funnel</th>
                <th className="px-3 py-2.5">ERP Sync</th>
                <th className="px-3 py-2.5">CAPI Sync</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAE6DC]">
              {(data?.leads ?? []).length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-sm text-[#787D82]">
                    {loading ? "Loading leads..." : "No leads match the current filters."}
                  </td>
                </tr>
              ) : (
                data?.leads.map((lead) => (
                  <tr key={lead.id} className="hover:bg-[#FAF8F3]">
                    <td className="px-3 py-3 text-xs text-[#2E3133] whitespace-nowrap">
                      {(() => {
                        const dt = new Date(lead.metaCreatedTime ?? lead.createdAt);
                        return (
                          <>
                            <div>
                              {dt.toLocaleDateString("en-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              })}
                            </div>
                            <div className="text-[11px] text-[#6B7075]">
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
                        onClick={() => void openLeadDetail(lead.id)}
                        className="text-left font-semibold text-[#2E3133] hover:text-[#D97D16]"
                      >
                        {lead.name ?? "Unnamed Lead"}
                      </button>
                      <div className="font-mono text-[11px] text-[#787D82]">
                        {lead.leadgenId}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#2E3133]">
                      <div>{lead.phone ?? lead.phone10Digit ?? "—"}</div>
                      <div className="text-[#666A6E]">{lead.email ?? "—"}</div>
                    </td>
                    <td className="px-3 py-3 text-xs text-[#2E3133]">
                      <div className="max-w-[180px] truncate font-medium">
                        {lead.campaignName ?? lead.formId ?? "—"}
                      </div>
                      <div className="text-[#6B7075]">{lead.city ?? lead.source}</div>
                    </td>
                    <td className="px-3 py-3">
                      <LeadStatusBadge status={lead.status} />
                    </td>
                    <td className="px-3 py-3">
                      <SyncBadge
                        status={lead.erpSyncStatus}
                        inDlq={lead.erpInDlq}
                        error={lead.erpLastError}
                      />
                    </td>
                    <td className="px-3 py-3">
                      <SyncBadge
                        status={lead.capiSyncStatus}
                        inDlq={lead.capiInDlq}
                        error={lead.capiLastError}
                      />
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {lead.status === "RAW" && (
                          <button
                            disabled={busyId === lead.id}
                            onClick={() => void handleUpdateStatus(lead.id, "QUALIFIED")}
                            className="inline-flex items-center gap-1 rounded-md bg-[#D97D16] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#B8660C] disabled:opacity-50"
                          >
                            <Sparkles className="h-3 w-3" />
                            Mark Qualified
                          </button>
                        )}
                        {lead.status === "QUALIFIED" && (
                          <button
                            disabled={busyId === lead.id}
                            onClick={() => void handleUpdateStatus(lead.id, "CONVERTED")}
                            className="inline-flex items-center gap-1 rounded-md bg-[#2E3133] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#1E2022] disabled:opacity-50"
                          >
                            Convert
                          </button>
                        )}
                        {(lead.erpSyncStatus === "FAILED" ||
                          lead.capiSyncStatus === "FAILED" ||
                          lead.erpInDlq ||
                          lead.capiInDlq) && (
                          <button
                            disabled={busyId === lead.id}
                            onClick={() => void handleResync(lead.id, "BOTH")}
                            className="inline-flex items-center gap-1 rounded-md border border-[#F0CFA3] bg-[#FFF6E9] px-2.5 py-1 text-xs font-medium text-[#B8660C] hover:bg-[#FDE6C4] disabled:opacity-50"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Re-Sync
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {data && data.pagination.totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between text-xs text-[#666A6E]">
            <span>
              Page {data.pagination.page} of {data.pagination.totalPages} ({data.pagination.total} leads)
            </span>
            <div className="flex gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded border border-[#DCD6CA] bg-white px-2.5 py-1 hover:bg-[#F9F8F6] disabled:opacity-40"
              >
                Prev
              </button>
              <button
                disabled={page >= data.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded border border-[#DCD6CA] bg-white px-2.5 py-1 hover:bg-[#F9F8F6] disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Lead Detail Drawer */}
      {selectedLead && (
        <div className="fixed inset-0 z-50 flex justify-end bg-[#2E3133]/40 backdrop-blur-xs">
          <div className="h-full w-full max-w-xl overflow-y-auto border-l border-[#E5E0D5] bg-[#F9F8F6] p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b border-[#E5E0D5] pb-4">
              <div>
                <h3 className="text-lg font-semibold text-[#2E3133]">
                  {selectedLead.name ?? "Lead Details"}
                </h3>
                <p className="font-mono text-xs text-[#6B7075]">{selectedLead.leadgenId}</p>
              </div>
              <button
                onClick={() => setSelectedLead(null)}
                className="rounded-lg p-1 text-[#666A6E] hover:bg-[#EAE6DC] hover:text-[#2E3133]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-5 text-sm">
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => void handleUpdateStatus(selectedLead.id, "QUALIFIED")}
                  className="rounded-lg bg-[#D97D16] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#B8660C]"
                >
                  Mark Qualified
                </button>
                <button
                  onClick={() => void handleUpdateStatus(selectedLead.id, "CONVERTED")}
                  className="rounded-lg bg-[#2E3133] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E2022]"
                >
                  Mark Converted
                </button>
                <button
                  onClick={() => void handleUpdateStatus(selectedLead.id, "DISQUALIFIED")}
                  className="rounded-lg border border-[#DCD6CA] bg-white px-3 py-1.5 text-xs font-medium text-[#4B4F53] hover:bg-[#EFECE4]"
                >
                  Disqualify
                </button>
                <button
                  onClick={() => void handleResync(selectedLead.id, "BOTH")}
                  className="rounded-lg border border-[#F0CFA3] bg-[#FFF6E9] px-3 py-1.5 text-xs font-medium text-[#B8660C] hover:bg-[#FDE6C4]"
                >
                  Force Re-Sync
                </button>
              </div>

              <div className="rounded-lg border border-[#E5E0D5] bg-white p-4 space-y-2 text-xs text-[#2E3133]">
                <div className="font-semibold text-[#2E3133]">Normalized Schema</div>
                <div>
                  Lead Submitted:{" "}
                  {new Date(
                    selectedLead.metaCreatedTime ?? selectedLead.createdAt
                  ).toLocaleString("en-IN")}
                </div>
                <div>
                  Ingested At: {new Date(selectedLead.createdAt).toLocaleString("en-IN")}
                </div>
                <div>Email: {selectedLead.email ?? "—"}</div>
                <div>Phone (E.164): {selectedLead.phone ?? "—"}</div>
                <div>Phone (10-digit): {selectedLead.phone10Digit ?? "—"}</div>
                <div>City: {selectedLead.city ?? "—"}</div>
                <div>ERP Lead ID: {selectedLead.erpLeadId ?? "—"}</div>
                {selectedLead.erpLastError && (
                  <div className="text-rose-600">ERP Error: {selectedLead.erpLastError}</div>
                )}
                {selectedLead.capiLastError && (
                  <div className="text-rose-600">CAPI Error: {selectedLead.capiLastError}</div>
                )}
              </div>

              <div className="rounded-lg border border-[#E5E0D5] bg-white p-4">
                <div className="mb-2 text-xs font-semibold text-[#2E3133]">
                  Raw Meta field_data
                </div>
                <pre className="overflow-x-auto rounded bg-[#F9F8F6] p-3 text-[11px] text-[#3A3D3F]">
                  {JSON.stringify(selectedLead.rawFieldData, null, 2)}
                </pre>
              </div>

              <div>
                <div className="mb-2 text-xs font-semibold text-[#2E3133]">
                  Audit Timeline (lead_events)
                </div>
                <div className="space-y-2">
                  {selectedLead.events.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-[#E5E0D5] bg-white p-3 text-xs"
                    >
                      <div className="flex items-center justify-between font-medium text-[#2E3133]">
                        <span>
                          {ev.eventType} <span className="text-[#6B7075]">({ev.source})</span>
                        </span>
                        <span className="text-[11px] text-[#6B7075]">
                          {new Date(ev.createdAt).toLocaleString()}
                        </span>
                      </div>
                      {ev.errorMessage && (
                        <div className="mt-1 text-rose-600">{ev.errorMessage}</div>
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
