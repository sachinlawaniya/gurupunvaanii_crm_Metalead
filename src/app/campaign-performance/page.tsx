"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpDown, RefreshCw, Search } from "lucide-react";
import {
  EmptyState,
  PageHeader,
  SectionCard,
  TableSkeleton,
  formatRate,
} from "@/components/leadflow/ui";
import { HorizontalScrollTable } from "@/components/leadflow/HorizontalScrollTable";
import { readClientCache, writeClientCache } from "@/lib/client-cache";

interface CampaignRow {
  campaignId: string;
  campaignName: string;
  total: number;
  raw: number;
  qualified: number;
  converted: number;
  capiSynced: number;
}

type DatePreset = "ALL" | "TODAY" | "YESTERDAY" | "7D" | "30D";
type SortField = "total" | "qualRate" | "converted";

function buildPresetDates(preset: DatePreset): { startDate: string; endDate: string } {
  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };
  const now = new Date();
  if (preset === "TODAY") {
    const t = fmt(now);
    return { startDate: t, endDate: t };
  }
  if (preset === "YESTERDAY") {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const s = fmt(y);
    return { startDate: s, endDate: s };
  }
  if (preset === "7D") {
    const p = new Date(now);
    p.setDate(p.getDate() - 6);
    return { startDate: fmt(p), endDate: fmt(now) };
  }
  if (preset === "30D") {
    const p = new Date(now);
    p.setDate(p.getDate() - 29);
    return { startDate: fmt(p), endDate: fmt(now) };
  }
  return { startDate: "", endDate: "" };
}

export default function CampaignPerformancePage() {
  const [rows, setRows] = useState<CampaignRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [qualFilter, setQualFilter] = useState<"ALL" | "QUALIFIED">("ALL");
  const [datePreset, setDatePreset] = useState<DatePreset>("ALL");
  const [sortBy, setSortBy] = useState<SortField>("total");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const loadCampaigns = useCallback(async (forceRefresh = false) => {
    const cacheKey = `campaign-perf:${datePreset}`;
    const cached = !forceRefresh ? readClientCache<CampaignRow[]>(cacheKey, 90_000) : null;
    if (cached) {
      setRows(cached);
      setLoading(false);
    }
    setRefreshing(true);
    try {
      const { startDate, endDate } = buildPresetDates(datePreset);
      const params = new URLSearchParams({ page: "1", limit: "1" });
      if (startDate) params.set("startDate", new Date(`${startDate}T00:00:00`).toISOString());
      if (endDate) params.set("endDate", new Date(`${endDate}T23:59:59.999`).toISOString());
      if (forceRefresh) params.set("refresh", "1");

      const res = await fetch(`/api/leads?${params.toString()}`);
      if (res.ok) {
        const json = (await res.json()) as { campaignBreakdown?: CampaignRow[] };
        const nextRows = json.campaignBreakdown ?? [];
        setRows(nextRows);
        writeClientCache(cacheKey, nextRows);
        window.dispatchEvent(new CustomEvent("leadflow:updated"));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [datePreset]);

  useEffect(() => {
    void loadCampaigns(false);
  }, [loadCampaigns]);

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (qualFilter === "QUALIFIED" && r.qualified <= 0) return false;
      if (q && !r.campaignName.toLowerCase().includes(q) && !r.campaignId.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      let aVal = 0;
      let bVal = 0;
      if (sortBy === "total") {
        aVal = a.total;
        bVal = b.total;
      } else if (sortBy === "converted") {
        aVal = a.converted;
        bVal = b.converted;
      } else {
        aVal = a.total > 0 ? a.qualified / a.total : -1;
        bVal = b.total > 0 ? b.qualified / b.total : -1;
      }
      return sortDir === "desc" ? bVal - aVal : aVal - bVal;
    });
    return sorted;
  }, [rows, search, qualFilter, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = filteredAndSorted.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (field: SortField) => {
    setPage(1);
    if (sortBy === field) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(field);
      setSortDir("desc");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Campaign Performance"
        subtitle="Full-width campaign funnel breakdown, qualification rates, and drill-down to Lead Dashboard."
        actions={
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadCampaigns(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        }
      />

      <SectionCard>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-[240px] flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#666A6E]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search campaign name or ID..."
              className="w-full rounded-lg border border-[#E5E0D5] bg-white py-2 pl-9 pr-3 text-sm text-[#2E3133] placeholder-[#666A6E] focus:border-[#D97D16] focus:outline-none"
            />
          </div>

          <select
            aria-label="Campaign qualification filter"
            value={qualFilter}
            onChange={(e) => {
              setPage(1);
              setQualFilter(e.target.value as "ALL" | "QUALIFIED");
            }}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
          >
            <option value="ALL">All campaigns</option>
            <option value="QUALIFIED">Qualified &gt; 0</option>
          </select>

          <select
            aria-label="Campaign date window"
            value={datePreset}
            onChange={(e) => {
              setPage(1);
              setDatePreset(e.target.value as DatePreset);
            }}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
          >
            <option value="ALL">All time</option>
            <option value="TODAY">Today</option>
            <option value="YESTERDAY">Yesterday</option>
            <option value="7D">Last 7 days</option>
            <option value="30D">Last 30 days</option>
          </select>
        </div>

        {loading ? (
          <TableSkeleton rows={8} cols={7} />
        ) : pagedRows.length === 0 ? (
          <EmptyState
            title="No campaigns match these filters"
            description="Adjust your search term, qualification filter, or date window."
            actionLabel="Reset filters"
            onAction={() => {
              setSearch("");
              setQualFilter("ALL");
              setDatePreset("ALL");
              setPage(1);
            }}
          />
        ) : (
          <HorizontalScrollTable
            watchKey={pagedRows.length}
            rightHint="More columns on right (Qual. rate, CAPI Synced & Pipeline)"
          >
            <table className="w-full min-w-[1040px] text-left text-[13px]">
              <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                <tr>
                  <th className="px-4 py-3">Campaign</th>
                  <th className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort("total")}
                      className="inline-flex items-center gap-1 hover:text-[#2E3133]"
                    >
                      Leads
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 text-right">Raw</th>
                  <th className="px-4 py-3 text-right">Qualified</th>
                  <th className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort("converted")}
                      className="inline-flex items-center gap-1 hover:text-[#2E3133]"
                    >
                      Converted
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="min-w-[180px] px-4 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort("qualRate")}
                      className="inline-flex items-center gap-1 hover:text-[#2E3133]"
                    >
                      Qual. rate
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="px-4 py-3 text-right">CAPI Synced</th>
                  <th className="px-4 py-3 text-right">Pipeline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E0D5]">
                {pagedRows.map((c) => {
                  const qualBarPct =
                    c.total > 0 ? Math.min(100, (c.qualified / c.total) * 100) : 0;
                  return (
                    <tr key={c.campaignId} className="hover:bg-[#FAF8F3]">
                      <td className="px-4 py-3 font-semibold text-[#2E3133]">
                        <div>{c.campaignName}</div>
                        <div className="font-mono text-[11px] font-normal text-[#666A6E]">
                          {c.campaignId}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-[#2E3133] tabular-nums">
                        {c.total}
                      </td>
                      <td className="px-4 py-3 text-right text-[#666A6E] tabular-nums">
                        {c.raw}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-[#D97D16] tabular-nums">
                        {c.qualified}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-[#059669] tabular-nums">
                        {c.converted}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#F9F8F6]">
                            <div
                              className="h-full rounded-full bg-[#D97D16]"
                              style={{ width: `${qualBarPct}%` }}
                            />
                          </div>
                          <span className="w-12 text-right font-mono text-xs font-semibold text-[#2E3133] tabular-nums">
                            {formatRate(c.qualified, c.total)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right text-[#666A6E] tabular-nums">
                        {c.capiSynced}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/lead-dashboard?campaignId=${encodeURIComponent(c.campaignId)}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1 text-xs font-semibold text-[#2E3133] hover:border-[#D97D16] hover:bg-[#FFF5E8] hover:text-[#B8660C]"
                        >
                          View leads
                          <ArrowRight className="h-3 w-3" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </HorizontalScrollTable>
        )}

        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between border-t border-[#E5E0D5] pt-4 text-xs text-[#666A6E]">
            <span>
              Page {safePage} of {totalPages} ({filteredAndSorted.length} campaigns)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
