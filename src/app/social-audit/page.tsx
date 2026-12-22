"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Award,
  BarChart3,
  Clock,
  Download,
  ExternalLink,
  Filter,
  Flame,
  Heart,
  Link2,
  MessageCircle,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Users,
} from "lucide-react";
import {
  EmptyState,
  PageHeader,
  SectionCard,
  SkeletonBlock,
} from "@/components/leadflow/ui";
import { HorizontalScrollTable } from "@/components/leadflow/HorizontalScrollTable";
import { CircleChart, getPaletteColor } from "@/components/CircleChart";

type SocialTabId = "posts" | "formats" | "timing";

interface AccountSnapshot {
  id: string;
  platform: "FACEBOOK" | "INSTAGRAM";
  accountId: string;
  accountName: string | null;
  username: string | null;
  followersCount: number;
  followingCount: number;
  mediaCount: number;
  pageReach28d: number;
  pageImpressions28d: number;
  pageEngagements28d: number;
  profileViews28d: number;
  websiteClicks28d: number;
  syncedAt: string;
}

interface SocialPostRow {
  id: string;
  platform: "FACEBOOK" | "INSTAGRAM";
  accountId: string;
  accountName: string | null;
  postId: string;
  mediaType: string;
  caption: string | null;
  permalinkUrl: string | null;
  thumbnailUrl: string | null;
  publishedAt: string;
  likesCount: number;
  commentsCount: number;
  sharesCount: number;
  savesCount: number;
  reach: number;
  impressions: number;
  playsCount: number;
  engagements: number;
  engagementRatePct: number;
}

interface SocialReportResponse {
  missingSocialScopes: string[];
  accounts: AccountSnapshot[];
  summary: {
    totalPosts: number;
    fbPostsCount: number;
    igPostsCount: number;
    totalReach: number;
    totalImpressions: number;
    totalLikes: number;
    totalComments: number;
    totalShares: number;
    totalSaves: number;
    totalEngagements: number;
    avgEngRate: number;
    bestFormat: string | null;
    bestDay: string | null;
    bestHour: string | null;
  };
  formatBreakdown: Array<{
    mediaType: string;
    count: number;
    avgReach: number;
    avgEngagements: number;
    avgEngagementRatePct: number;
  }>;
  byWeekday: Array<{
    weekday: string;
    posts: number;
    totalEng: number;
    totalReach: number;
    avgEng: number;
  }>;
  byHour: Array<{
    hour: number;
    label: string;
    posts: number;
    totalEng: number;
    avgEng: number;
  }>;
  posts: SocialPostRow[];
  optimizationInsights: Array<{
    title: string;
    detail: string;
    type: "win" | "tip" | "warn";
  }>;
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

export default function SocialAuditPage() {
  const [data, setData] = useState<SocialReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [activeTab, setActiveTab] = useState<SocialTabId>("posts");
  const [platformFilter, setPlatformFilter] = useState<"ALL" | "FACEBOOK" | "INSTAGRAM">("ALL");
  const [mediaTypeFilter, setMediaTypeFilter] = useState("");
  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadReport = useCallback(async () => {
    setRefreshing(true);
    try {
      const params = new URLSearchParams({ platform: platformFilter });
      if (mediaTypeFilter) params.set("mediaType", mediaTypeFilter);
      if (search) params.set("search", search);
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);

      const res = await fetch(`/api/reports/social?${params.toString()}`);
      if (!res.ok) throw new Error(`Failed to fetch social audit (${res.status})`);
      setData((await res.json()) as SocialReportResponse);
      window.dispatchEvent(new CustomEvent("leadflow:updated"));
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to load social audit",
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [platformFilter, mediaTypeFilter, search, startDate, endDate]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("connected") === "1") {
      setNotice({
        type: "ok",
        text: "Social Audit permissions connected! Click Sync FB & IG Audit to pull posts & insights.",
      });
    } else if (params.get("error")) {
      setNotice({
        type: "err",
        text: params.get("error") ?? "Meta OAuth failed",
      });
    }
  }, []);

  const handleSyncSocial = async () => {
    if (syncing) return;
    setSyncing(true);
    setNotice(null);
    try {
      const res = await fetch("/api/social/sync", { method: "POST" });
      const json = (await res.json()) as {
        summary?: {
          pagesChecked: number;
          igAccountsSynced: number;
          fbPostsSynced: number;
          igPostsSynced: number;
          warnings: string[];
        };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error ?? "Social sync failed");
      const s = json.summary;
      if (s?.warnings?.length) {
        setNotice({
          type: "err",
          text: `Synced FB: ${s.fbPostsSynced}, IG: ${s.igPostsSynced}. Warnings: ${s.warnings.join(" | ")}`,
        });
      } else {
        setNotice({
          type: "ok",
          text: `Synced ${s?.fbPostsSynced ?? 0} Facebook posts & ${s?.igPostsSynced ?? 0} Instagram posts across ${s?.pagesChecked ?? 0} Page(s).`,
        });
      }
      await loadReport();
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "Social sync failed",
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleExportCsv = () => {
    if (!data) return;
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(
      `social-media-audit-${stamp}.csv`,
      [
        "Platform",
        "Account",
        "Type",
        "Published At",
        "Caption",
        "Reach",
        "Impressions",
        "Plays",
        "Likes",
        "Comments",
        "Shares",
        "Saves",
        "Total Engagements",
        "Eng Rate %",
        "URL",
      ],
      data.posts.map((p) => [
        p.platform,
        p.accountName ?? p.accountId,
        p.mediaType,
        new Date(p.publishedAt).toISOString(),
        (p.caption ?? "").replace(/\s+/g, " ").slice(0, 200),
        p.reach,
        p.impressions,
        p.playsCount,
        p.likesCount,
        p.commentsCount,
        p.sharesCount,
        p.savesCount,
        p.engagements,
        `${p.engagementRatePct}%`,
        p.permalinkUrl ?? "",
      ])
    );
  };

  const summary = data?.summary;
  const missingScopes = data?.missingSocialScopes ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Social Media Audit (Facebook & Instagram)"
        subtitle="Audit published posts, Reels/Image/Carousel performance, organic reach, engagement rate, and page optimization."
        actions={
          <>
            <a
              href="/api/meta/oauth/login?mode=social"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3.5 py-2 text-xs font-semibold text-[#B8660C] hover:bg-[#FDE6C4]"
            >
              <Link2 className="h-3.5 w-3.5 text-[#D97D16]" />
              {missingScopes.length > 0 ? "Authorize FB & IG Audit" : "Re-authorize FB & IG"}
            </a>

            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleSyncSocial()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing Posts..." : "Sync FB & IG Audit"}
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
              onClick={() => void loadReport()}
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

      {missingScopes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] p-4">
          <div>
            <h2 className="text-sm font-semibold text-[#2E3133]">
              Authorize Social Audit Permissions on Meta
            </h2>
            <p className="mt-0.5 text-xs text-[#666A6E]">
              Your token needs <code className="font-mono text-[#B8660C]">{missingScopes.join(", ")}</code> to pull Facebook Page posts and Instagram Business Reels/Insights.
            </p>
          </div>
          <a
            href="/api/meta/oauth/login?mode=social"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C]"
          >
            <Link2 className="h-3.5 w-3.5" />
            Authorize FB &amp; IG Audit
          </a>
        </div>
      )}

      {/* Account Snapshot Cards */}
      {(data?.accounts ?? []).length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {data?.accounts.map((acc) => (
            <SectionCard key={acc.id} className="!p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                      acc.platform === "INSTAGRAM"
                        ? "bg-[#FFF5E8] text-[#B8660C]"
                        : "bg-sky-50 text-sky-700"
                    }`}
                  >
                    {acc.platform}
                  </span>
                  <h2 className="mt-1.5 text-base font-bold text-[#2E3133]">
                    {acc.accountName ?? acc.accountId}
                    {acc.username ? ` (@${acc.username})` : ""}
                  </h2>
                </div>
                <div className="text-right">
                  <div className="text-xl font-bold text-[#2E3133] tabular-nums">
                    {acc.followersCount.toLocaleString("en-IN")}
                  </div>
                  <div className="text-[11px] text-[#666A6E]">Followers</div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[#E5E0D5] pt-3 text-xs">
                <div>
                  <div className="text-[#666A6E]">28d Reach</div>
                  <div className="font-bold text-[#2E3133] tabular-nums">
                    {acc.pageReach28d.toLocaleString("en-IN")}
                  </div>
                </div>
                <div>
                  <div className="text-[#666A6E]">
                    {acc.platform === "INSTAGRAM" ? "Profile Views" : "28d Engagements"}
                  </div>
                  <div className="font-bold text-[#D97D16] tabular-nums">
                    {(acc.platform === "INSTAGRAM"
                      ? acc.profileViews28d
                      : acc.pageEngagements28d
                    ).toLocaleString("en-IN")}
                  </div>
                </div>
                <div>
                  <div className="text-[#666A6E]">
                    {acc.platform === "INSTAGRAM" ? "Website Clicks" : "Total Posts"}
                  </div>
                  <div className="font-bold text-[#059669] tabular-nums">
                    {(acc.platform === "INSTAGRAM"
                      ? acc.websiteClicks28d
                      : acc.mediaCount
                    ).toLocaleString("en-IN")}
                  </div>
                </div>
              </div>
            </SectionCard>
          ))}
        </div>
      )}

      {/* KPI Row */}
      {loading && !summary ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
          <SkeletonBlock className="h-28" />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="gp-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
              <span>Posts Published (Audited)</span>
              <BarChart3 className="h-4 w-4 text-[#D97D16]" />
            </div>
            <div className="mt-2 text-2xl font-bold text-[#2E3133] tabular-nums">
              {summary?.totalPosts ?? 0}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              FB: <strong>{summary?.fbPostsCount ?? 0}</strong> • IG: <strong>{summary?.igPostsCount ?? 0}</strong>
            </div>
          </div>

          <div className="gp-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
              <span>Total Organic Reach</span>
              <Users className="h-4 w-4 text-[#059669]" />
            </div>
            <div className="mt-2 text-2xl font-bold text-[#059669] tabular-nums">
              {(summary?.totalReach ?? 0).toLocaleString("en-IN")}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              Impressions: {(summary?.totalImpressions ?? 0).toLocaleString("en-IN")}
            </div>
          </div>

          <div className="gp-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
              <span>Total Engagements</span>
              <Flame className="h-4 w-4 text-[#D97D16]" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-[#D97D16] tabular-nums">
                {(summary?.totalEngagements ?? 0).toLocaleString("en-IN")}
              </span>
              <span className="rounded-full bg-[#FFF5E8] px-2 py-0.5 text-xs font-semibold text-[#B8660C]">
                {summary?.avgEngRate ?? 0}% avg rate
              </span>
            </div>
            <div className="mt-1 text-[11px] text-[#666A6E]">
              {summary?.totalLikes ?? 0} likes • {summary?.totalComments ?? 0} cmts • {summary?.totalShares ?? 0} shares • {summary?.totalSaves ?? 0} saves
            </div>
          </div>

          <div className="gp-card p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
              <span>Top Format &amp; Best Window</span>
              <Award className="h-4 w-4 text-[#059669]" />
            </div>
            <div className="mt-2 text-xl font-bold text-[#2E3133]">
              {summary?.bestFormat ?? "—"}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              Best time:{" "}
              <strong className="text-[#2E3133]">
                {summary?.bestDay ?? "—"} {summary?.bestHour ?? ""}
              </strong>
            </div>
          </div>
        </div>
      )}

      {/* Optimization Insights */}
      {(data?.optimizationInsights ?? []).length > 0 && (
        <div className="grid gap-3 md:grid-cols-3">
          {data?.optimizationInsights.map((ins, i) => (
            <div
              key={i}
              className={`rounded-xl border p-4 text-xs ${
                ins.type === "win"
                  ? "border-[#A7F3D0] bg-[#ECFDF5]"
                  : ins.type === "warn"
                    ? "border-[#FECDD3] bg-[#FFF1F2]"
                    : "border-[#F0CFA3] bg-[#FFF5E8]"
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-[#2E3133]">
                <Sparkles className="h-3.5 w-3.5 text-[#D97D16]" />
                {ins.title}
              </div>
              <p className="mt-1 text-[#666A6E]">{ins.detail}</p>
            </div>
          ))}
        </div>
      )}

      {/* Visual Charts */}
      {(summary?.totalPosts ?? 0) > 0 && (
        <div className="grid gap-4 lg:grid-cols-3">
          <CircleChart
            title="Posts by Platform"
            subtitle="Facebook vs Instagram publishing mix"
            centerLabel="Posts"
            slices={[
              { label: "Facebook", value: summary?.fbPostsCount ?? 0, color: "#2563EB" },
              { label: "Instagram", value: summary?.igPostsCount ?? 0, color: "#D97D16" },
            ]}
          />
          <CircleChart
            title="Posts by Format"
            subtitle="Reels vs Images vs Carousels vs Videos"
            centerLabel="Formats"
            slices={(data?.formatBreakdown ?? []).map((f, i) => ({
              label: f.mediaType,
              value: f.count,
              color: getPaletteColor(i),
            }))}
          />
          <CircleChart
            title="Avg Engagements by Format"
            subtitle="Which content type drives engagement"
            centerLabel="Avg Eng"
            slices={(data?.formatBreakdown ?? []).map((f, i) => ({
              label: f.mediaType,
              value: f.avgEngagements,
              color: getPaletteColor(i),
            }))}
          />
        </div>
      )}

      {/* Filters */}
      <SectionCard className="!p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#666A6E]">
            <Filter className="h-3.5 w-3.5 text-[#D97D16]" />
            Filter Posts:
          </div>

          <select
            aria-label="Platform filter"
            value={platformFilter}
            onChange={(e) =>
              setPlatformFilter(e.target.value as "ALL" | "FACEBOOK" | "INSTAGRAM")
            }
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-semibold text-[#2E3133]"
          >
            <option value="ALL">All Platforms (FB + IG)</option>
            <option value="FACEBOOK">Facebook Only</option>
            <option value="INSTAGRAM">Instagram Only</option>
          </select>

          <select
            aria-label="Media type filter"
            value={mediaTypeFilter}
            onChange={(e) => setMediaTypeFilter(e.target.value)}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 text-xs font-semibold text-[#2E3133]"
          >
            <option value="">All Formats</option>
            <option value="REEL">REEL</option>
            <option value="IMAGE">IMAGE</option>
            <option value="CAROUSEL">CAROUSEL</option>
            <option value="VIDEO">VIDEO</option>
            <option value="TEXT">TEXT</option>
          </select>

          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="From date"
            className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133]"
          />
          <span className="text-xs text-[#666A6E]">to</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="To date"
            className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133]"
          />

          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#666A6E]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search caption or account..."
              className="w-full rounded-lg border border-[#E5E0D5] bg-white py-1.5 pl-8 pr-3 text-xs text-[#2E3133]"
            />
          </div>
        </div>
      </SectionCard>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E0D5] pb-3">
        {[
          { id: "posts" as const, label: `1. Post Leaderboard (${data?.posts.length ?? 0})`, icon: Flame },
          { id: "formats" as const, label: "2. Format Performance", icon: BarChart3 },
          { id: "timing" as const, label: "3. Best Posting Day & Time", icon: Clock },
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

      {/* Tab 1: Posts Leaderboard */}
      {activeTab === "posts" && (
        <SectionCard title="Facebook & Instagram Post Performance">
          {(data?.posts ?? []).length === 0 ? (
            <EmptyState
              title="No social posts synced yet"
              description="First click Authorize FB & IG Audit above, then click Sync FB & IG Audit to pull posts and insights."
            />
          ) : (
            <HorizontalScrollTable watchKey={data?.posts.length ?? 0}>
              <table className="w-full min-w-[1220px] text-left text-xs">
                <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase text-[#666A6E]">
                  <tr>
                    <th className="px-3 py-3">Published</th>
                    <th className="px-3 py-3">Platform / Format</th>
                    <th className="px-3 py-3">Post Caption</th>
                    <th className="px-3 py-3 text-right">Reach / Plays</th>
                    <th className="px-3 py-3 text-right">Likes</th>
                    <th className="px-3 py-3 text-right">Comments</th>
                    <th className="px-3 py-3 text-right">Shares</th>
                    <th className="px-3 py-3 text-right">Saves</th>
                    <th className="px-3 py-3 text-right">Eng Rate %</th>
                    <th className="px-3 py-3 text-right">Link</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5]">
                  {data?.posts.map((p) => (
                    <tr key={p.id} className="hover:bg-[#FAF8F3]">
                      <td className="whitespace-nowrap px-3 py-3 text-[#666A6E]">
                        {new Date(p.publishedAt).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-[#2E3133]">{p.platform}</div>
                        <span className="inline-flex rounded bg-[#FFF5E8] px-1.5 py-0.5 text-[10px] font-semibold text-[#B8660C]">
                          {p.mediaType}
                        </span>
                      </td>
                      <td className="max-w-[320px] px-3 py-3">
                        <div className="line-clamp-2 text-[#2E3133]">
                          {p.caption ?? "(No caption)"}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <div className="font-bold text-[#2E3133]">
                          {p.reach.toLocaleString("en-IN")}
                        </div>
                        {p.playsCount > 0 && (
                          <div className="text-[11px] text-[#666A6E]">
                            {p.playsCount.toLocaleString("en-IN")} plays
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-medium tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Heart className="h-3 w-3 text-[#E11D48]" />
                          {p.likesCount}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-medium tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <MessageCircle className="h-3 w-3 text-[#666A6E]" />
                          {p.commentsCount}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-medium tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Share2 className="h-3 w-3 text-[#D97D16]" />
                          {p.sharesCount}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right font-medium tabular-nums">
                        {p.savesCount}
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-[#059669] tabular-nums">
                        {p.engagementRatePct}%
                      </td>
                      <td className="px-3 py-3 text-right">
                        {p.permalinkUrl ? (
                          <a
                            href={p.permalinkUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-[#E5E0D5] bg-white px-2 py-1 font-semibold text-[#2E3133] hover:border-[#D97D16] hover:text-[#D97D16]"
                          >
                            View
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          "—"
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

      {/* Tab 2: Format Comparison */}
      {activeTab === "formats" && (
        <SectionCard title="Content Format Efficiency (Reels vs Image vs Carousel vs Video)">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] uppercase text-[#666A6E]">
                <tr>
                  <th className="px-3 py-3">Format</th>
                  <th className="px-3 py-3 text-right">Total Posts</th>
                  <th className="px-3 py-3 text-right">Avg Reach / Post</th>
                  <th className="px-3 py-3 text-right">Avg Engagements / Post</th>
                  <th className="px-3 py-3 text-right">Avg Engagement Rate %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E0D5]">
                {(data?.formatBreakdown ?? []).map((f) => (
                  <tr key={f.mediaType} className="hover:bg-[#FAF8F3]">
                    <td className="px-3 py-3 font-bold text-[#2E3133]">{f.mediaType}</td>
                    <td className="px-3 py-3 text-right">{f.count}</td>
                    <td className="px-3 py-3 text-right font-semibold">{f.avgReach.toLocaleString("en-IN")}</td>
                    <td className="px-3 py-3 text-right font-bold text-[#D97D16]">{f.avgEngagements}</td>
                    <td className="px-3 py-3 text-right font-bold text-[#059669]">{f.avgEngagementRatePct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}

      {/* Tab 3: Best Posting Day & Time */}
      {activeTab === "timing" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <SectionCard title="Engagement by Day of Week (IST)">
            <div className="space-y-2.5 text-xs">
              {(data?.byWeekday ?? []).map((d) => (
                <div key={d.weekday} className="flex items-center justify-between rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-2">
                  <span className="font-semibold text-[#2E3133]">{d.weekday}</span>
                  <span className="text-[#666A6E]">{d.posts} posts</span>
                  <span className="font-bold text-[#D97D16]">Avg {d.avgEng} engagements</span>
                </div>
              ))}
            </div>
          </SectionCard>
          <SectionCard title="Engagement by Hour of Day (IST)">
            <div className="space-y-2 text-xs">
              {(data?.byHour ?? []).length === 0 ? (
                <div className="text-[#666A6E]">Sync posts to see hourly posting performance.</div>
              ) : (
                data?.byHour.map((h) => (
                  <div key={h.hour} className="flex items-center justify-between rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-2">
                    <span className="font-mono font-semibold text-[#2E3133]">{h.label}</span>
                    <span className="text-[#666A6E]">{h.posts} posts</span>
                    <span className="font-bold text-[#059669]">Avg {h.avgEng} engagements</span>
                  </div>
                ))
              )}
            </div>
          </SectionCard>
        </div>
      )}
    </div>
  );
}
