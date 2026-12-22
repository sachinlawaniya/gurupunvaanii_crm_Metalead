import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSessionConnectionId } from "@/lib/session";

function inferProjectName(
  mappedProject: string | null | undefined,
  campaignName?: string | null,
  formName?: string | null
): string {
  if (mappedProject?.trim()) return mappedProject.trim();
  const hay = `${campaignName ?? ""} ${formName ?? ""}`.toUpperCase();
  if (hay.includes("EKA")) return "Guru Punvaanii EKA";
  if (hay.includes("EUREKA")) return "Guru Punvaanii Eureka";
  if (hay.includes("ELEGANCE")) return "Guru Punvaanii Elegance";
  if (hay.includes("ERNIKA")) return "Guru Punvaanii Ernika";
  if (hay.includes("EXOTICA")) return "Guru Punvaanii Exotica";
  if (hay.includes("ELANZA")) return "Guru Punvaanii Elanza";
  return "Other / Unmapped Project";
}

function getIstDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function safeRate(num: number, den: number): number | null {
  return den > 0 ? round2(num / den) : null;
}

function safePct(num: number, den: number): number {
  return den > 0 ? Math.round((num / den) * 1000) / 10 : 0;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startYmd = searchParams.get("startDate")?.trim().slice(0, 10) ?? "";
    const endYmd = searchParams.get("endDate")?.trim().slice(0, 10) ?? "";
    const projectFilter = searchParams.get("projectName")?.trim() ?? "";
    const adAccountFilter = searchParams.get("adAccountId")?.trim() ?? "";
    const includeGst = searchParams.get("includeGst") === "true";
    const pauseThreshold = Math.max(500, Number(searchParams.get("pauseThreshold") ?? "5000"));
    const gstMultiplier = includeGst ? 1.18 : 1;

    const sessionConnectionId = await getSessionConnectionId();

    const dateWhere: Prisma.StringFilter | undefined =
      startYmd || endYmd
        ? {
            ...(startYmd ? { gte: startYmd } : {}),
            ...(endYmd ? { lte: endYmd } : {}),
          }
        : undefined;

    const insightWhere: Prisma.MetaAdInsightWhereInput = {
      ...(dateWhere ? { dateStart: dateWhere } : {}),
      ...(adAccountFilter ? { adAccountId: adAccountFilter } : {}),
    };

    const leadDateFilter: Prisma.DateTimeFilter = {};
    if (startYmd) leadDateFilter.gte = new Date(`${startYmd}T00:00:00+05:30`);
    if (endYmd) leadDateFilter.lte = new Date(`${endYmd}T23:59:59.999+05:30`);

    const leadWhere: Prisma.LeadWhereInput = {
      ...(sessionConnectionId ? { connectionId: sessionConnectionId } : {}),
      ...(startYmd || endYmd
        ? {
            OR: [
              { metaCreatedTime: leadDateFilter },
              { metaCreatedTime: null, createdAt: leadDateFilter },
            ],
          }
        : {}),
    };

    const [insights, leads, formMappings] = await Promise.all([
      prisma.metaAdInsight.findMany({
        where: insightWhere,
        orderBy: [{ dateStart: "desc" }],
      }),
      prisma.lead.findMany({
        where: leadWhere,
        select: {
          id: true,
          campaignId: true,
          campaignName: true,
          adId: true,
          adName: true,
          formId: true,
          platform: true,
          status: true,
          erpStatus: true,
          conversionValue: true,
          metaCreatedTime: true,
          createdAt: true,
        },
      }),
      prisma.metaFormMapping.findMany({
        select: { formId: true, projectName: true, formName: true },
      }),
    ]);

    const formMap = new Map(formMappings.map((m) => [m.formId, m]));

    // Build campaign -> inferred project map from captured leads first
    const campaignProjectMap = new Map<string, string>();
    for (const l of leads) {
      if (!l.campaignId) continue;
      const mapped = l.formId ? formMap.get(l.formId) : undefined;
      const proj = inferProjectName(mapped?.projectName, l.campaignName, mapped?.formName);
      if (proj !== "Other / Unmapped Project" || !campaignProjectMap.has(l.campaignId)) {
        campaignProjectMap.set(l.campaignId, proj);
      }
    }

    const adAccountMap = new Map<string, string>();
    let lastSyncedAt: string | null = null;
    for (const row of insights) {
      if (!adAccountMap.has(row.adAccountId)) {
        adAccountMap.set(row.adAccountId, row.adAccountName ?? row.adAccountId);
      }
      const iso = row.syncedAt.toISOString();
      if (!lastSyncedAt || iso > lastSyncedAt) lastSyncedAt = iso;
    }

    const getCampaignProject = (campaignId?: string | null, campaignName?: string | null) => {
      if (campaignId && campaignProjectMap.has(campaignId)) {
        return campaignProjectMap.get(campaignId)!;
      }
      return inferProjectName(null, campaignName, null);
    };

    // 1. Campaign Aggregation
    const campAgg = new Map<
      string,
      {
        campaignId: string;
        campaignName: string;
        adAccountId: string;
        adAccountName: string;
        projectName: string;
        effectiveStatus: string;
        objective: string;
        dailyBudget: number | null;
        lifetimeBudget: number | null;
        budgetRemaining: number | null;
        spend: number;
        impressions: number;
        reach: number;
        clicks: number;
        metaLeads: number;
        crmLeads: number;
        qualified: number;
        converted: number;
        disqualified: number;
        raw: number;
        revenueInr: number;
      }
    >();

    for (const row of insights) {
      if (row.level !== "CAMPAIGN" || !row.campaignId) continue;
      const projectName = getCampaignProject(row.campaignId, row.campaignName);
      if (projectFilter && projectName !== projectFilter) continue;

      const cur = campAgg.get(row.campaignId) ?? {
        campaignId: row.campaignId,
        campaignName: row.campaignName ?? row.campaignId,
        adAccountId: row.adAccountId,
        adAccountName: row.adAccountName ?? row.adAccountId,
        projectName,
        effectiveStatus: row.campaignStatus ?? "UNKNOWN",
        objective: row.campaignObjective ?? "",
        dailyBudget: row.campaignDailyBudget ?? null,
        lifetimeBudget: row.campaignLifetimeBudget ?? null,
        budgetRemaining: row.campaignBudgetRemaining ?? null,
        spend: 0,
        impressions: 0,
        reach: 0,
        clicks: 0,
        metaLeads: 0,
        crmLeads: 0,
        qualified: 0,
        converted: 0,
        disqualified: 0,
        raw: 0,
        revenueInr: 0,
      };
      cur.spend += row.spend * gstMultiplier;
      cur.impressions += row.impressions;
      cur.reach += row.reach;
      cur.clicks += row.clicks;
      cur.metaLeads += row.metaLeads;
      if (row.campaignDailyBudget !== null) cur.dailyBudget = row.campaignDailyBudget;
      if (row.campaignLifetimeBudget !== null) cur.lifetimeBudget = row.campaignLifetimeBudget;
      if (row.campaignBudgetRemaining !== null) cur.budgetRemaining = row.campaignBudgetRemaining;
      campAgg.set(row.campaignId, cur);
    }

    // Join CRM Leads to Campaigns, Ads, Projects, Platforms, and Daily series
    const adLeadCounts = new Map<
      string,
      { crmLeads: number; qualified: number; converted: number; disqualified: number }
    >();
    const platformLeadCounts = new Map<
      string,
      { crmLeads: number; qualified: number; converted: number }
    >();
    const dailyLeadCounts = new Map<
      string,
      { crmLeads: number; qualified: number; converted: number }
    >();
    const projectLeadExtras = new Map<string, { crmLeads: number; qualified: number; converted: number; revenueInr: number }>();

    for (const l of leads) {
      const mapped = l.formId ? formMap.get(l.formId) : undefined;
      const proj = inferProjectName(mapped?.projectName, l.campaignName, mapped?.formName);
      if (projectFilter && proj !== projectFilter) continue;

      const isQual = l.status === "QUALIFIED";
      const isConv = l.status === "CONVERTED";
      const isDisq = l.status === "DISQUALIFIED";
      const isRaw = l.status === "RAW";

      // Campaign join
      if (l.campaignId) {
        const cEntry = campAgg.get(l.campaignId);
        if (cEntry) {
          cEntry.crmLeads += 1;
          if (isQual) cEntry.qualified += 1;
          if (isConv) {
            cEntry.converted += 1;
            cEntry.revenueInr += l.conversionValue ?? 0;
          }
          if (isDisq) cEntry.disqualified += 1;
          if (isRaw) cEntry.raw += 1;
        }
      }

      // Ad join
      if (l.adId) {
        const aEntry = adLeadCounts.get(l.adId) ?? {
          crmLeads: 0,
          qualified: 0,
          converted: 0,
          disqualified: 0,
        };
        aEntry.crmLeads += 1;
        if (isQual) aEntry.qualified += 1;
        if (isConv) aEntry.converted += 1;
        if (isDisq) aEntry.disqualified += 1;
        adLeadCounts.set(l.adId, aEntry);
      }

      // Platform join (fb -> facebook, ig -> instagram)
      const platKey =
        l.platform?.toLowerCase() === "ig"
          ? "instagram"
          : l.platform?.toLowerCase() === "fb"
            ? "facebook"
            : "unknown";
      const pEntry = platformLeadCounts.get(platKey) ?? {
        crmLeads: 0,
        qualified: 0,
        converted: 0,
      };
      pEntry.crmLeads += 1;
      if (isQual) pEntry.qualified += 1;
      if (isConv) pEntry.converted += 1;
      platformLeadCounts.set(platKey, pEntry);

      // Daily join
      const dateKey = getIstDateKey(l.metaCreatedTime ?? l.createdAt);
      const dEntry = dailyLeadCounts.get(dateKey) ?? {
        crmLeads: 0,
        qualified: 0,
        converted: 0,
      };
      dEntry.crmLeads += 1;
      if (isQual) dEntry.qualified += 1;
      if (isConv) dEntry.converted += 1;
      dailyLeadCounts.set(dateKey, dEntry);

      // Project lead rollup
      const prEntry = projectLeadExtras.get(proj) ?? {
        crmLeads: 0,
        qualified: 0,
        converted: 0,
        revenueInr: 0,
      };
      prEntry.crmLeads += 1;
      if (isQual) prEntry.qualified += 1;
      if (isConv) {
        prEntry.converted += 1;
        prEntry.revenueInr += l.conversionValue ?? 0;
      }
      projectLeadExtras.set(proj, prEntry);
    }

    const totalSpend = Array.from(campAgg.values()).reduce((s, c) => s + c.spend, 0);

    const campaignRows = Array.from(campAgg.values())
      .map((c) => {
        const effectiveLeads = c.crmLeads > 0 ? c.crmLeads : c.metaLeads;
        const qualPlusConv = c.qualified + c.converted;
        const cpl = safeRate(c.spend, effectiveLeads);
        const cpql = safeRate(c.spend, qualPlusConv);
        const costPerBooking = safeRate(c.spend, c.converted);
        const qualRatePct = safePct(qualPlusConv, effectiveLeads);
        const ctrPct = safePct(c.clicks, c.impressions);
        const cpc = safeRate(c.spend, c.clicks);
        const cpm = c.impressions > 0 ? round2((c.spend / c.impressions) * 1000) : null;
        const wastedSpend =
          effectiveLeads > 0
            ? round2(c.spend * (c.disqualified / effectiveLeads))
            : 0;

        let recommendation:
          | "SCALE_UP"
          | "QUALITY_TRAP"
          | "PAUSE_WASTE"
          | "CREATIVE_CHECK"
          | "MONITOR" = "MONITOR";

        if (c.spend >= pauseThreshold && qualPlusConv === 0) {
          recommendation = "PAUSE_WASTE";
        } else if (effectiveLeads >= 5 && qualRatePct >= 40) {
          recommendation = "SCALE_UP";
        } else if (effectiveLeads >= 5 && qualRatePct < 20 && c.spend >= 1000) {
          recommendation = "QUALITY_TRAP";
        } else if (c.impressions >= 2000 && ctrPct < 0.7) {
          recommendation = "CREATIVE_CHECK";
        }

        return {
          ...c,
          spend: round2(c.spend),
          spendSharePct: safePct(c.spend, totalSpend),
          effectiveLeads,
          cpl,
          cpql,
          costPerBooking,
          qualRatePct,
          ctrPct,
          cpc,
          cpm,
          wastedSpend,
          recommendation,
        };
      })
      .sort((a, b) => b.spend - a.spend);

    // 2. Project Breakdown
    const projAgg = new Map<
      string,
      {
        projectName: string;
        spend: number;
        dailyBudget: number;
        metaLeads: number;
        crmLeads: number;
        qualified: number;
        converted: number;
        disqualified: number;
        revenueInr: number;
      }
    >();
    for (const c of campaignRows) {
      const cur = projAgg.get(c.projectName) ?? {
        projectName: c.projectName,
        spend: 0,
        dailyBudget: 0,
        metaLeads: 0,
        crmLeads: 0,
        qualified: 0,
        converted: 0,
        disqualified: 0,
        revenueInr: 0,
      };
      cur.spend += c.spend;
      cur.dailyBudget += c.effectiveStatus === "ACTIVE" ? c.dailyBudget ?? 0 : 0;
      cur.metaLeads += c.metaLeads;
      cur.crmLeads += c.crmLeads;
      cur.qualified += c.qualified;
      cur.converted += c.converted;
      cur.disqualified += c.disqualified;
      cur.revenueInr += c.revenueInr;
      projAgg.set(c.projectName, cur);
    }

    const projectBreakdown = Array.from(projAgg.values())
      .map((p) => {
        const effLeads = p.crmLeads > 0 ? p.crmLeads : p.metaLeads;
        const qualPlusConv = p.qualified + p.converted;
        return {
          ...p,
          spend: round2(p.spend),
          dailyBudget: round2(p.dailyBudget),
          spendSharePct: safePct(p.spend, totalSpend),
          cpl: safeRate(p.spend, effLeads),
          cpql: safeRate(p.spend, qualPlusConv),
          qualRatePct: safePct(qualPlusConv, effLeads),
          roas: p.spend > 0 && p.revenueInr > 0 ? round2(p.revenueInr / p.spend) : null,
        };
      })
      .sort((a, b) => b.spend - a.spend);

    // 3. Ad Creative Performance
    const adAgg = new Map<
      string,
      {
        adId: string;
        adName: string;
        campaignName: string;
        adSetName: string;
        projectName: string;
        spend: number;
        impressions: number;
        reach: number;
        clicks: number;
        metaLeads: number;
        freqSum: number;
        freqCount: number;
      }
    >();
    for (const row of insights) {
      if (row.level !== "AD" || !row.adId) continue;
      const proj = getCampaignProject(row.campaignId, row.campaignName);
      if (projectFilter && proj !== projectFilter) continue;

      const cur = adAgg.get(row.adId) ?? {
        adId: row.adId,
        adName: row.adName ?? row.adId,
        campaignName: row.campaignName ?? "—",
        adSetName: row.adSetName ?? "—",
        projectName: proj,
        spend: 0,
        impressions: 0,
        reach: 0,
        clicks: 0,
        metaLeads: 0,
        freqSum: 0,
        freqCount: 0,
      };
      cur.spend += row.spend * gstMultiplier;
      cur.impressions += row.impressions;
      cur.reach += row.reach;
      cur.clicks += row.clicks;
      cur.metaLeads += row.metaLeads;
      if (row.frequency && row.frequency > 0) {
        cur.freqSum += row.frequency;
        cur.freqCount += 1;
      }
      adAgg.set(row.adId, cur);
    }

    const adCreatives = Array.from(adAgg.values())
      .map((a) => {
        const crm = adLeadCounts.get(a.adId) ?? {
          crmLeads: 0,
          qualified: 0,
          converted: 0,
          disqualified: 0,
        };
        const effLeads = crm.crmLeads > 0 ? crm.crmLeads : a.metaLeads;
        const qualPlusConv = crm.qualified + crm.converted;
        const avgFreq = a.freqCount > 0 ? round2(a.freqSum / a.freqCount) : null;
        const ctrPct = safePct(a.clicks, a.impressions);
        return {
          adId: a.adId,
          adName: a.adName,
          campaignName: a.campaignName,
          adSetName: a.adSetName,
          projectName: a.projectName,
          spend: round2(a.spend),
          impressions: a.impressions,
          reach: a.reach,
          clicks: a.clicks,
          ctrPct,
          frequency: avgFreq,
          fatigueAlert: Boolean(avgFreq && avgFreq >= 3.0 && ctrPct < 1.0),
          metaLeads: a.metaLeads,
          crmLeads: crm.crmLeads,
          qualified: crm.qualified,
          converted: crm.converted,
          disqualified: crm.disqualified,
          qualRatePct: safePct(qualPlusConv, effLeads),
          cpl: safeRate(a.spend, effLeads),
          cpql: safeRate(a.spend, qualPlusConv),
        };
      })
      .sort((a, b) => b.spend - a.spend);

    // 4. Platform Breakdown (Facebook vs Instagram)
    const platAgg = new Map<
      string,
      { platform: string; spend: number; impressions: number; clicks: number; metaLeads: number }
    >();
    for (const row of insights) {
      if (row.level !== "CAMPAIGN_PLATFORM") continue;
      const proj = getCampaignProject(row.campaignId, row.campaignName);
      if (projectFilter && proj !== projectFilter) continue;

      const key = row.publisherPlatform.toLowerCase();
      const cur = platAgg.get(key) ?? {
        platform: key,
        spend: 0,
        impressions: 0,
        clicks: 0,
        metaLeads: 0,
      };
      cur.spend += row.spend * gstMultiplier;
      cur.impressions += row.impressions;
      cur.clicks += row.clicks;
      cur.metaLeads += row.metaLeads;
      platAgg.set(key, cur);
    }

    const platformBreakdown = Array.from(platAgg.values())
      .map((p) => {
        const crm = platformLeadCounts.get(p.platform) ?? {
          crmLeads: 0,
          qualified: 0,
          converted: 0,
        };
        const effLeads = crm.crmLeads > 0 ? crm.crmLeads : p.metaLeads;
        const qualPlusConv = crm.qualified + crm.converted;
        return {
          platform: p.platform,
          label:
            p.platform === "facebook"
              ? "Facebook"
              : p.platform === "instagram"
                ? "Instagram"
                : p.platform,
          spend: round2(p.spend),
          spendSharePct: safePct(p.spend, totalSpend),
          impressions: p.impressions,
          clicks: p.clicks,
          ctrPct: safePct(p.clicks, p.impressions),
          metaLeads: p.metaLeads,
          crmLeads: crm.crmLeads,
          qualified: crm.qualified,
          converted: crm.converted,
          qualRatePct: safePct(qualPlusConv, effLeads),
          cpl: safeRate(p.spend, effLeads),
          cpql: safeRate(p.spend, qualPlusConv),
        };
      })
      .sort((a, b) => b.spend - a.spend);

    // 5. Daily Trend
    const dailyAgg = new Map<
      string,
      { date: string; spend: number; impressions: number; clicks: number; metaLeads: number }
    >();
    for (const row of insights) {
      if (row.level !== "CAMPAIGN") continue;
      const proj = getCampaignProject(row.campaignId, row.campaignName);
      if (projectFilter && proj !== projectFilter) continue;

      const cur = dailyAgg.get(row.dateStart) ?? {
        date: row.dateStart,
        spend: 0,
        impressions: 0,
        clicks: 0,
        metaLeads: 0,
      };
      cur.spend += row.spend * gstMultiplier;
      cur.impressions += row.impressions;
      cur.clicks += row.clicks;
      cur.metaLeads += row.metaLeads;
      dailyAgg.set(row.dateStart, cur);
    }

    const dailyTrend = Array.from(dailyAgg.values())
      .map((d) => {
        const crm = dailyLeadCounts.get(d.date) ?? {
          crmLeads: 0,
          qualified: 0,
          converted: 0,
        };
        const effLeads = crm.crmLeads > 0 ? crm.crmLeads : d.metaLeads;
        const qualPlusConv = crm.qualified + crm.converted;
        return {
          date: d.date,
          spend: round2(d.spend),
          impressions: d.impressions,
          clicks: d.clicks,
          metaLeads: d.metaLeads,
          crmLeads: crm.crmLeads,
          qualified: crm.qualified,
          converted: crm.converted,
          cpl: safeRate(d.spend, effLeads),
          cpql: safeRate(d.spend, qualPlusConv),
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    const totalMetaLeads = campaignRows.reduce((s, c) => s + c.metaLeads, 0);
    const totalCrmLeads = campaignRows.reduce((s, c) => s + c.crmLeads, 0);
    const totalQualified = campaignRows.reduce((s, c) => s + c.qualified, 0);
    const totalConverted = campaignRows.reduce((s, c) => s + c.converted, 0);
    const totalWastedSpend = round2(campaignRows.reduce((s, c) => s + c.wastedSpend, 0));
    const totalImpressions = campaignRows.reduce((s, c) => s + c.impressions, 0);
    const totalReach = campaignRows.reduce((s, c) => s + c.reach, 0);
    const totalClicks = campaignRows.reduce((s, c) => s + c.clicks, 0);
    const activeDailyBudget = round2(
      campaignRows
        .filter((c) => c.effectiveStatus === "ACTIVE")
        .reduce((s, c) => s + (c.dailyBudget ?? 0), 0)
    );

    const effTotalLeads = totalCrmLeads > 0 ? totalCrmLeads : totalMetaLeads;
    const totalQualPlusConv = totalQualified + totalConverted;

    return NextResponse.json({
      summary: {
        hasInsightData: insights.length > 0,
        lastSyncedAt,
        includeGst,
        totalSpend: round2(totalSpend),
        activeDailyBudget,
        totalImpressions,
        totalReach,
        totalClicks,
        overallCtrPct: safePct(totalClicks, totalImpressions),
        totalMetaLeads,
        totalCrmLeads,
        totalQualified,
        totalConverted,
        overallCpl: safeRate(totalSpend, effTotalLeads),
        overallCpql: safeRate(totalSpend, totalQualPlusConv),
        overallCostPerBooking: safeRate(totalSpend, totalConverted),
        totalWastedSpend,
        productiveSpend: round2(Math.max(0, totalSpend - totalWastedSpend)),
        qualRatePct: safePct(totalQualPlusConv, effTotalLeads),
      },
      campaignRows,
      projectBreakdown,
      adCreatives,
      platformBreakdown,
      dailyTrend,
      availableProjects: Array.from(
        new Set([
          ...Array.from(projAgg.keys()),
          ...Array.from(projectLeadExtras.keys()),
        ])
      ).sort(),
      adAccounts: Array.from(adAccountMap.entries()).map(([id, name]) => ({ id, name })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to compute spend report";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
