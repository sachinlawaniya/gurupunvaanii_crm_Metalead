"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  MapPin,
  PauseCircle,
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
  const [optFilter, setOptFilter] = useState<
    "ALL" | "NEEDS_OPTIMIZATION" | "HEALTHY" | "PAUSED_OR_IDLE"
  >("ALL");
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<AuditTabId>("campaigns");
  const [expandedCampIds, setExpandedCampIds] = useState<Record<string, boolean>>({});

  const loadAudit = useCallback(
    async (forceRefresh = false) => {
      const cacheKey = `meta-audit:${days}:${statusFilter}:${adAccountId || "all"}`;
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
      clearClientCache("meta-audit:");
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
  }, [data, optFilter, q]);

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

  const toggleExpand = (campId: string) => {
    setExpandedCampIds((prev) => ({ ...prev, [campId]: !prev[campId] }));
  };

  const summary = data?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Meta Ads, Targeting & Optimization Hub"
        subtitle="Live Meta Ads overview: active campaigns, age & geo-area targeting, platform lead share, creatives used, and optimization actions."
        actions={
          <>
            <button
              type="button"
              disabled={syncingInsights}
              onClick={() => void handleSyncSpendInsights()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {syncingInsights ? "Syncing Meta Spend..." : "Sync Live Spend & Creatives"}
            </button>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadAudit(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </>
        }
      />

      {notice && (
        <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-semibold text-[#059669]">
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-xs font-semibold text-[#E11D48]">
          {error}
        </div>
      )}

      {data && data.accountErrors.length > 0 && (
        <div className="rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] px-4 py-2.5 text-xs text-[#7A4409]">
          Partial Ad Account notes: {data.accountErrors.join(" • ")}
        </div>
      )}

      {/* Filter Bar */}
      <SectionCard>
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
            onChange={(e) => setStatusFilter(e.target.value as "ALL" | "ACTIVE" | "PAUSED")}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
          >
            <option value="ALL">Status: All Campaigns</option>
            <option value="ACTIVE">Active Running Only</option>
            <option value="PAUSED">Paused Only</option>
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
                e.target.value as "ALL" | "NEEDS_OPTIMIZATION" | "HEALTHY" | "PAUSED_OR_IDLE"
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
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
                <span>Running Campaigns</span>
                <Radio className="h-4 w-4 text-[#059669]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-[#059669] tabular-nums">
                {summary.activeCampaigns}
              </div>
              <div className="mt-1 text-[11px] text-[#666A6E]">
                Paused: {summary.pausedCampaigns} • Total: {summary.totalCampaigns} ({summary.totalAccounts} Accounts)
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
                <span>Spend ({days}d)</span>
                <TrendingUp className="h-4 w-4 text-[#D97D16]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-[#2E3133] tabular-nums">
                {formatInr(summary.totalSpend)}
              </div>
              <div className="mt-1 text-[11px] text-[#666A6E]">
                Avg CPL: {formatInr(summary.avgAccountCpl)} • Meta Leads: {summary.totalMetaLeads}
              </div>
            </div>

            <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-[#E11D48]">
                <span>Needs Optimization</span>
                <AlertTriangle className="h-4 w-4 text-[#E11D48]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-[#E11D48] tabular-nums">
                {summary.needsOptimizationCount}
              </div>
              <div className="mt-1 text-[11px] text-[#E11D48]">
                High CPL, Fatigue, 0 Leads, or Low Quality
              </div>
            </div>

            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-[#059669]">
                <span>Performing Well</span>
                <CheckCircle2 className="h-4 w-4 text-[#059669]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-[#059669] tabular-nums">
                {summary.healthyCount}
              </div>
              <div className="mt-1 text-[11px] text-[#059669]">
                No immediate optimization required
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
                <span>AdSets &amp; Creatives</span>
                <ImageIcon className="h-4 w-4 text-[#D97D16]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-[#2E3133] tabular-nums">
                {summary.activeCreatives} / {summary.totalCreatives}
              </div>
              <div className="mt-1 text-[11px] text-[#666A6E]">
                Active Ads • Active AdSets: {summary.activeAdSets}/{summary.totalAdSets}
              </div>
            </div>
          </div>

          {/* Visual Intelligence Strip: Age + Area/Location + Platform Breakdown */}
          <div className="grid gap-5 lg:grid-cols-3">
            {/* Targeted Age Groups */}
            <SectionCard
              title="Target Age Brackets"
              subtitle="Ages configured across AdSets"
              right={<Users className="h-4 w-4 text-[#D97D16]" />}
            >
              {data.ageBreakdown.length === 0 ? (
                <p className="text-xs text-[#666A6E]">No AdSet age data returned.</p>
              ) : (
                <div className="space-y-2.5">
                  {data.ageBreakdown.map((ag) => (
                    <div
                      key={ag.ageRange}
                      className="flex items-center justify-between rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-2 text-xs"
                    >
                      <span className="font-bold text-[#2E3133]">Age {ag.ageRange} yrs</span>
                      <span className="rounded-full border border-[#F0CFA3] bg-[#FFF5E8] px-2.5 py-0.5 text-[11px] font-semibold text-[#B8660C]">
                        {ag.activeAdSets} Active • {ag.totalAdSets} AdSets
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            {/* Targeted Areas & Locations */}
            <SectionCard
              title="Targeted Areas & Locations"
              subtitle="Geo places, cities & radius pins in use"
              right={<MapPin className="h-4 w-4 text-[#059669]" />}
            >
              {data.areaBreakdown.length === 0 ? (
                <p className="text-xs text-[#666A6E]">No area/location rules found.</p>
              ) : (
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {data.areaBreakdown.slice(0, 15).map((area) => (
                    <div
                      key={`${area.kind}-${area.detail}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#2E3133]">{area.detail}</div>
                        <div className="text-[10px] text-[#666A6E]">{area.kind}</div>
                      </div>
                      <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-[#059669] border border-[#A7F3D0]">
                        {area.campaignCount} camp • {area.activeAdSets} active
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            {/* Leads by Platform (Meta Placements + CRM Channels) */}
            <SectionCard
              title="Leads by Platform"
              subtitle="Meta placements & Website channels"
              right={<Layers className="h-4 w-4 text-[#D97D16]" />}
            >
              <div className="space-y-2">
                {data.crmPlatformSummary.map((p) => (
                  <div
                    key={p.label}
                    className="flex items-center justify-between rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-1.5 text-xs"
                  >
                    <span className="font-semibold text-[#2E3133]">{p.label}</span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="font-bold text-[#2E3133] tabular-nums">{p.leads} leads</span>
                      <span className="rounded bg-[#ECFDF5] px-1.5 py-0.5 font-semibold text-[#059669] tabular-nums">
                        {p.qualified} Qual
                      </span>
                    </div>
                  </div>
                ))}
                {data.placementBreakdown.length > 0 && (
                  <div className="mt-2 border-t border-[#E5E0D5] pt-2">
                    <div className="mb-1 text-[10px] font-bold uppercase text-[#666A6E]">
                      Meta Ad Placement Delivery ({days}d)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {data.placementBreakdown.map((pl) => (
                        <span
                          key={pl.platform}
                          className="rounded-md border border-[#E5E0D5] bg-white px-2 py-1 text-[11px] font-semibold text-[#2E3133]"
                        >
                          {pl.platform.toUpperCase()}: {formatInr(pl.spend)} • {pl.metaLeads} leads
                        </span>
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
              emptyText="Click 'Sync Live Spend & Creatives' above to populate placement spend"
              slices={data.placementBreakdown.map((p, idx) => ({
                label: p.platform.toUpperCase(),
                value: Math.round(p.spend),
                color: getPaletteColor(idx),
              }))}
            />
          </div>

          {/* Tab Bar */}
          <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E0D5] pb-3">
            {[
              {
                id: "campaigns" as const,
                label: `1. Campaigns & Optimization (${filteredCampaigns.length})`,
                icon: Target,
              },
              {
                id: "targeting" as const,
                label: `2. Age, Area & Platform Targeting (${allAdSetsFiltered.length} AdSets)`,
                icon: MapPin,
              },
              {
                id: "creatives" as const,
                label: `3. Creatives Used (${filteredCreatives.length} Ads)`,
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
                      ? "border border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                      : "border border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* TAB 1: Campaigns & Optimization Decisions */}
          {activeTab === "campaigns" && (
            <SectionCard
              title="Campaigns, Targeting Summary & Optimization Recommendations"
              subtitle="Click any campaign row arrow to expand its AdSets, Locations, Age, Platforms, and Creatives."
            >
              {filteredCampaigns.length === 0 ? (
                <EmptyState
                  title="No matching Meta campaigns"
                  description="Try clearing filters or switching Ad Account / Status."
                />
              ) : (
                <div className="space-y-3">
                  {filteredCampaigns.map((c) => {
                    const expanded = Boolean(expandedCampIds[c.id]);
                    const optBadgeCls =
                      c.optimization.status === "NEEDS_OPTIMIZATION"
                        ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
                        : c.optimization.status === "HEALTHY"
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                          : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]";

                    return (
                      <div
                        key={c.id}
                        className="rounded-xl border border-[#E5E0D5] bg-white overflow-hidden"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-4 p-4 hover:bg-[#FAF8F3]">
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => toggleExpand(c.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-[#E5E0D5] bg-white px-2 py-1 text-xs font-bold text-[#2E3133] hover:bg-[#FFF5E8]"
                              >
                                {expanded ? (
                                  <ChevronDown className="h-3.5 w-3.5 text-[#D97D16]" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5 text-[#666A6E]" />
                                )}
                                Details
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
                              <span className="rounded-md bg-[#F4EFE4] px-2 py-0.5 text-[10.5px] font-semibold text-[#666A6E]">
                                {c.adAccountName}
                              </span>
                              <span className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${optBadgeCls}`}>
                                {c.optimization.label}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-bold text-[#2E3133]">{c.name}</h3>
                              <span className="text-[11px] font-mono text-[#666A6E]">
                                {c.objective.replace(/^OUTCOME_/, "")}
                                {c.dailyBudget ? ` • Budget ${formatInr(c.dailyBudget)}/day` : ""}
                              </span>
                            </div>

                            {/* Quick Targeting & Creative Pills */}
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="rounded border border-[#E5E0D5] bg-[#FAF8F3] px-2 py-0.5 font-medium text-[#2E3133]">
                                Age: {c.ageRanges.join(", ") || "—"}
                              </span>
                              <span className="rounded border border-[#E5E0D5] bg-[#FAF8F3] px-2 py-0.5 font-medium text-[#2E3133]">
                                Platforms: {c.publisherPlatforms.map((p) => p.toUpperCase()).join(", ") || "Auto"}
                              </span>
                              {c.areas.slice(0, 3).map((a) => (
                                <span
                                  key={a.detail}
                                  className="inline-flex items-center gap-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-medium text-[#065F46]"
                                >
                                  <MapPin className="h-3 w-3" />
                                  {a.detail}
                                </span>
                              ))}
                              {c.areas.length > 3 && (
                                <span className="text-[#666A6E]">+{c.areas.length - 3} more areas</span>
                              )}
                            </div>

                            {/* Optimization Reason + Action */}
                            <div className="pt-1 text-xs">
                              <span className="font-semibold text-[#2E3133]">Verdict: </span>
                              <span className="text-[#666A6E]">
                                {c.optimization.reasons.join(" • ")}
                              </span>
                              <span className="ml-2 font-semibold text-[#B8660C]">
                                → Action: {c.optimization.suggestedAction}
                              </span>
                            </div>
                          </div>

                          {/* Right Metrics Grid */}
                          <div className="grid grid-cols-3 gap-3 text-right sm:grid-cols-6 shrink-0">
                            <div>
                              <div className="text-[10px] uppercase text-[#666A6E]">Spend</div>
                              <div className="text-xs font-bold text-[#2E3133] tabular-nums">
                                {formatInr(c.spend)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] uppercase text-[#666A6E]">CPL</div>
                              <div className="text-xs font-bold text-[#B8660C] tabular-nums">
                                {formatInr(c.optimization.cpl)}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] uppercase text-[#666A6E]">CTR / Freq</div>
                              <div className="text-xs font-semibold text-[#2E3133] tabular-nums">
                                {c.optimization.ctr}% / {c.frequency.toFixed(1)}x
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] uppercase text-[#666A6E]">Meta / CRM</div>
                              <div className="text-xs font-bold text-[#2E3133] tabular-nums">
                                {c.metaLeads} / {c.crmLeads}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] uppercase text-[#059669]">Qualified</div>
                              <div className="text-xs font-bold text-[#059669] tabular-nums">
                                {c.qualifiedTotal}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] uppercase text-[#E11D48]">Not Qual</div>
                              <div className="text-xs font-bold text-[#E11D48] tabular-nums">
                                {c.disqualified}
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Expanded Detail: AdSets Targeting + Creatives Used */}
                        {expanded && (
                          <div className="border-t border-[#E5E0D5] bg-[#FAF8F3] p-4 space-y-4">
                            <div className="grid gap-4 lg:grid-cols-2">
                              {/* AdSets Targeting */}
                              <div className="space-y-2">
                                <div className="text-xs font-bold uppercase tracking-wider text-[#666A6E]">
                                  AdSets &amp; Targeting ({c.adSets.length})
                                </div>
                                {c.adSets.map((s) => (
                                  <div
                                    key={s.id}
                                    className="rounded-lg border border-[#E5E0D5] bg-white p-3 text-xs space-y-1.5"
                                  >
                                    <div className="flex items-center justify-between">
                                      <span className="font-bold text-[#2E3133]">{s.name}</span>
                                      <span className="rounded bg-[#F9F8F6] px-2 py-0.5 text-[10px] font-semibold text-[#666A6E]">
                                        {s.effectiveStatus} • {s.optimizationGoal}
                                      </span>
                                    </div>
                                    <div className="text-[#666A6E]">
                                      <strong>Age:</strong> {s.targeting.ageLabel} yrs •{" "}
                                      <strong>Gender:</strong> {s.targeting.genderLabel}
                                      {s.targeting.advantageAudience ? " • Advantage+ Audience ON" : ""}
                                    </div>
                                    <div className="text-[#666A6E]">
                                      <strong>Platforms:</strong>{" "}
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
                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <div className="text-xs font-bold uppercase tracking-wider text-[#666A6E]">
                                    Creatives Used ({c.creatives.length})
                                  </div>
                                  <Link
                                    href={`/lead-dashboard?campaignId=${encodeURIComponent(c.id)}`}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D97D16] hover:underline"
                                  >
                                    Open Leads <ExternalLink className="h-3 w-3" />
                                  </Link>
                                </div>
                                {c.creatives.map((ad) => (
                                  <div
                                    key={ad.adId}
                                    className="flex gap-3 rounded-lg border border-[#E5E0D5] bg-white p-3 text-xs"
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
                                      <div className="flex flex-wrap gap-3 text-[11px] font-semibold text-[#2E3133]">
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
                <table className="w-full min-w-[1120px] text-left text-xs">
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
                        <td className="px-3 py-2.5 whitespace-nowrap font-bold text-[#B8660C]">
                          {s.targeting.ageLabel} yrs
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-[#2E3133]">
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
                            {s.targeting.publisherPlatforms.map((p) => p.toUpperCase()).join(", ")}
                          </div>
                          {s.targeting.placements.length > 0 && (
                            <div className="max-w-[220px] truncate text-[11px] text-[#666A6E]">
                              {s.targeting.placements.join(", ")}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 max-w-[220px] text-[#666A6E]">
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
                  {filteredCreatives.map((ad) => (
                    <div
                      key={ad.adId}
                      className="flex flex-col justify-between rounded-xl border border-[#E5E0D5] bg-white p-4 shadow-xs"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start gap-3">
                          {ad.thumbnailUrl ? (
                            // eslint-disable-next-line @next/next/img-element
                            <img
                              src={ad.thumbnailUrl}
                              alt={ad.adName}
                              className="h-20 w-20 shrink-0 rounded-lg border border-[#E5E0D5] object-cover"
                            />
                          ) : (
                            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] text-[#666A6E]">
                              <ImageIcon className="h-6 w-6" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                  ad.effectiveStatus === "ACTIVE"
                                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                                    : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]"
                                }`}
                              >
                                {ad.effectiveStatus}
                              </span>
                              {ad.ctaType && (
                                <span className="rounded bg-[#FFF5E8] px-2 py-0.5 text-[10px] font-bold text-[#B8660C]">
                                  {ad.ctaType.replace(/_/g, " ")}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 truncate text-xs font-bold text-[#2E3133]">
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
                          <p className="line-clamp-3 rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] p-2.5 text-[11.5px] text-[#2E3133]">
                            {ad.body}
                          </p>
                        )}
                      </div>

                      <div className="mt-4 grid grid-cols-4 gap-2 border-t border-[#E5E0D5] pt-3 text-center text-[11px]">
                        <div>
                          <div className="text-[#666A6E]">Spend</div>
                          <div className="font-bold text-[#2E3133] tabular-nums">
                            {formatInr(ad.spend)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#666A6E]">Leads</div>
                          <div className="font-bold text-[#059669] tabular-nums">
                            {ad.metaLeads}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#666A6E]">CPL</div>
                          <div className="font-bold text-[#B8660C] tabular-nums">
                            {formatInr(ad.cpl)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#666A6E]">CTR</div>
                          <div className="font-bold text-[#2E3133] tabular-nums">{ad.ctr}%</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          )}
        </>
      ) : null}
    </div>
  );
}
