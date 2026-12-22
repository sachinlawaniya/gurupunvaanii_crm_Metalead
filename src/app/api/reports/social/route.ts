import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSessionConnectionId } from "@/lib/session";

const SOCIAL_SCOPES = [
  "read_insights",
  "pages_read_user_content",
  "instagram_basic",
  "instagram_manage_insights",
];

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function getIstDayAndHour(date: Date): { weekday: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const map = new Map(parts.map((p) => [p.type, p.value]));
  const rawHour = Number(map.get("hour") ?? "0");
  return {
    weekday: map.get("weekday") ?? "Mon",
    hour: rawHour === 24 ? 0 : rawHour,
  };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const platformFilter = (searchParams.get("platform") ?? "ALL").toUpperCase();
    const mediaTypeFilter = (searchParams.get("mediaType") ?? "").toUpperCase();
    const search = searchParams.get("search")?.trim() ?? "";
    const startDate = searchParams.get("startDate")?.trim() ?? "";
    const endDate = searchParams.get("endDate")?.trim() ?? "";

    const sessionConnectionId = await getSessionConnectionId();
    const conn = await prisma.metaConnection.findFirst({
      where: {
        isActive: true,
        ...(sessionConnectionId ? { id: sessionConnectionId } : {}),
      },
      orderBy: { updatedAt: "desc" },
      select: { scopes: true },
    });

    const grantedScopes = conn?.scopes ?? [];
    const missingSocialScopes = SOCIAL_SCOPES.filter((s) => !grantedScopes.includes(s));

    const where: Prisma.SocialPostInsightWhereInput = {};
    if (platformFilter === "FACEBOOK" || platformFilter === "INSTAGRAM") {
      where.platform = platformFilter;
    }
    if (mediaTypeFilter) {
      where.mediaType = mediaTypeFilter;
    }
    if (startDate || endDate) {
      const range: Prisma.DateTimeFilter = {};
      if (startDate) range.gte = new Date(`${startDate}T00:00:00+05:30`);
      if (endDate) range.lte = new Date(`${endDate}T23:59:59.999+05:30`);
      where.publishedAt = range;
    }
    if (search) {
      where.OR = [
        { caption: { contains: search, mode: "insensitive" } },
        { accountName: { contains: search, mode: "insensitive" } },
        { postId: { contains: search } },
      ];
    }

    const [accounts, posts] = await Promise.all([
      prisma.socialAccountSnapshot.findMany({
        orderBy: [{ platform: "asc" }, { followersCount: "desc" }],
      }),
      prisma.socialPostInsight.findMany({
        where,
        orderBy: { publishedAt: "desc" },
        take: 150,
      }),
    ]);

    const fbPostsCount = posts.filter((p) => p.platform === "FACEBOOK").length;
    const igPostsCount = posts.filter((p) => p.platform === "INSTAGRAM").length;
    const totalReach = posts.reduce((s, p) => s + p.reach, 0);
    const totalImpressions = posts.reduce((s, p) => s + p.impressions, 0);
    const totalLikes = posts.reduce((s, p) => s + p.likesCount, 0);
    const totalComments = posts.reduce((s, p) => s + p.commentsCount, 0);
    const totalShares = posts.reduce((s, p) => s + p.sharesCount, 0);
    const totalSaves = posts.reduce((s, p) => s + p.savesCount, 0);
    const totalEngagements = posts.reduce((s, p) => s + p.engagements, 0);
    const avgEngRate =
      posts.length > 0
        ? Math.round(
            (posts.reduce((s, p) => s + p.engagementRatePct, 0) / posts.length) * 100
          ) / 100
        : 0;

    // Format breakdown
    const fmtMap = new Map<
      string,
      {
        mediaType: string;
        count: number;
        totalReach: number;
        totalEngagements: number;
        engRateSum: number;
      }
    >();
    for (const p of posts) {
      const cur = fmtMap.get(p.mediaType) ?? {
        mediaType: p.mediaType,
        count: 0,
        totalReach: 0,
        totalEngagements: 0,
        engRateSum: 0,
      };
      cur.count += 1;
      cur.totalReach += p.reach;
      cur.totalEngagements += p.engagements;
      cur.engRateSum += p.engagementRatePct;
      fmtMap.set(p.mediaType, cur);
    }

    const formatBreakdown = Array.from(fmtMap.values())
      .map((f) => ({
        mediaType: f.mediaType,
        count: f.count,
        avgReach: f.count > 0 ? Math.round(f.totalReach / f.count) : 0,
        avgEngagements: f.count > 0 ? Math.round(f.totalEngagements / f.count) : 0,
        avgEngagementRatePct:
          f.count > 0 ? Math.round((f.engRateSum / f.count) * 100) / 100 : 0,
      }))
      .sort((a, b) => b.avgEngagements - a.avgEngagements);

    // Best posting day & hour (IST)
    const dayMap = new Map<string, { weekday: string; posts: number; totalEng: number; totalReach: number }>();
    for (const d of WEEKDAYS) {
      dayMap.set(d, { weekday: d, posts: 0, totalEng: 0, totalReach: 0 });
    }
    const hourMap = new Map<number, { hour: number; label: string; posts: number; totalEng: number }>();
    for (let h = 0; h < 24; h++) {
      hourMap.set(h, {
        hour: h,
        label: `${String(h).padStart(2, "0")}:00`,
        posts: 0,
        totalEng: 0,
      });
    }

    for (const p of posts) {
      const { weekday, hour } = getIstDayAndHour(p.publishedAt);
      const dEntry = dayMap.get(weekday);
      if (dEntry) {
        dEntry.posts += 1;
        dEntry.totalEng += p.engagements;
        dEntry.totalReach += p.reach;
      }
      const hEntry = hourMap.get(hour);
      if (hEntry) {
        hEntry.posts += 1;
        hEntry.totalEng += p.engagements;
      }
    }

    const byWeekday = Array.from(dayMap.values()).map((d) => ({
      ...d,
      avgEng: d.posts > 0 ? Math.round(d.totalEng / d.posts) : 0,
    }));
    const byHour = Array.from(hourMap.values())
      .filter((h) => h.posts > 0)
      .map((h) => ({
        ...h,
        avgEng: Math.round(h.totalEng / h.posts),
      }));

    const bestDay = [...byWeekday].sort((a, b) => b.avgEng - a.avgEng)[0] ?? null;
    const bestHour = [...byHour].sort((a, b) => b.avgEng - a.avgEng)[0] ?? null;
    const bestFormat = formatBreakdown[0] ?? null;

    // Optimization insights
    const insights: Array<{ title: string; detail: string; type: "win" | "tip" | "warn" }> = [];
    if (missingSocialScopes.length > 0) {
      insights.push({
        title: "Social Audit Permissions Not Yet Authorized",
        detail: `Click "Authorize FB & IG Audit" to grant ${missingSocialScopes.join(", ")} on your Meta account.`,
        type: "warn",
      });
    }
    if (!accounts.some((a) => a.platform === "INSTAGRAM") && missingSocialScopes.length === 0) {
      insights.push({
        title: "Instagram Business Account Not Detected",
        detail: "Ensure your Instagram Business account is linked to the Guru Punvaanii Facebook Page in Meta Business Settings.",
        type: "warn",
      });
    }
    if (bestFormat && posts.length >= 3) {
      insights.push({
        title: `Top Performing Format: ${bestFormat.mediaType}`,
        detail: `${bestFormat.mediaType} averages ${bestFormat.avgEngagements} engagements and ${bestFormat.avgReach.toLocaleString("en-IN")} reach per post across ${bestFormat.count} posts.`,
        type: "win",
      });
    }
    if (bestDay && bestDay.posts > 0) {
      insights.push({
        title: `Best Posting Window: ${bestDay.weekday}${bestHour ? ` around ${bestHour.label} IST` : ""}`,
        detail: `Posts on ${bestDay.weekday} average ${bestDay.avgEng} engagements — schedule key project launches in this window.`,
        type: "tip",
      });
    }
    if (posts.length > 0 && posts.length < 12) {
      insights.push({
        title: "Increase Posting Cadence",
        detail: `Only ${posts.length} posts detected in the synced window. Aim for 3-5 Reels/posts per week across FB & IG to sustain organic reach.`,
        type: "tip",
      });
    }

    const sortedByEng = [...posts].sort((a, b) => b.engagements - a.engagements);

    return NextResponse.json({
      missingSocialScopes,
      accounts,
      summary: {
        totalPosts: posts.length,
        fbPostsCount,
        igPostsCount,
        totalReach,
        totalImpressions,
        totalLikes,
        totalComments,
        totalShares,
        totalSaves,
        totalEngagements,
        avgEngRate,
        bestFormat: bestFormat?.mediaType ?? null,
        bestDay: bestDay && bestDay.posts > 0 ? bestDay.weekday : null,
        bestHour: bestHour ? bestHour.label : null,
      },
      formatBreakdown,
      byWeekday,
      byHour,
      topPosts: sortedByEng.slice(0, 5),
      posts,
      optimizationInsights: insights,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load social audit";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
