import { NextRequest, NextResponse } from "next/server";
import { LeadStatus, Prisma, SyncStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSessionConnectionId } from "@/lib/session";
import { getOrSetCache } from "@/lib/cache";
import { ensureCrossPitchTables } from "@/lib/cross-pitch";
import { sweepAutoCrossPitchWebsiteLeads } from "@/lib/auto-cross-pitch";
import {
  isValidLeadStage,
  resolveDisplayLeadStage,
  stageToMacroStatus,
} from "@/lib/lead-stage";
import {
  formatProviderDisplayName,
  listProviderConfigs,
} from "@/lib/provider-webhook";
import {
  fetchAllWebsiteLeadsSafe,
  NormalizedWebsiteLead,
  overlayErpStatusOnWebsiteLeads,
  PlatformKey,
} from "@/lib/website-mysql";

function inferLeadProjectName(
  mappedProject: string | null | undefined,
  erpProjectName: string | null | undefined,
  campaignName?: string | null,
  formName?: string | null
): string {
  if (mappedProject?.trim()) return mappedProject.trim();
  if (erpProjectName?.trim()) return erpProjectName.trim();
  const hay = `${campaignName ?? ""} ${formName ?? ""}`.toUpperCase();
  if (hay.includes("EKA")) return "Guru Punvaanii EKA";
  if (hay.includes("EUREKA")) return "Guru Punvaanii Eureka";
  if (hay.includes("ELEGANCE")) return "Guru Punvaanii Elegance";
  if (hay.includes("ERNIKA")) return "Guru Punvaanii Ernika";
  if (hay.includes("EXOTICA")) return "Guru Punvaanii Exotica";
  if (hay.includes("ELANZA")) return "Guru Punvaanii Elanza";
  return "Unmapped Project";
}

export async function GET(request: NextRequest) {
  const reqUrl = new URL(request.url);
  const { searchParams } = reqUrl;
  const forceRefresh = searchParams.get("refresh") === "1";
  const cacheParams = new URLSearchParams(searchParams);
  cacheParams.delete("refresh");
  cacheParams.sort();

  const sessionConnectionId = await getSessionConnectionId();
  const cacheKey = `leads-api:${sessionConnectionId ?? "all"}:${cacheParams.toString()}`;

  const { data: payload } = await getOrSetCache(
    cacheKey,
    20_000,
    async () => computeLeadsGetPayload(searchParams, sessionConnectionId),
    { force: forceRefresh }
  );

  return NextResponse.json(payload);
}

async function computeLeadsGetPayload(
  searchParams: URLSearchParams,
  sessionConnectionId: string | null
) {
  const search = searchParams.get("search")?.trim() ?? "";
  const statusParam = searchParams.get("status")?.trim() ?? "";
  const erpSyncStatus = searchParams.get("erpSyncStatus") as SyncStatus | "" | null;
  const capiSyncStatus = searchParams.get("capiSyncStatus") as SyncStatus | "" | null;
  const projectName = searchParams.get("projectName")?.trim() ?? "";
  const formId = searchParams.get("formId")?.trim() ?? "";
  const campaignId = searchParams.get("campaignId")?.trim() ?? "";
  const platformParamRaw = searchParams.get("platform")?.trim() ?? "";
  const platformParam = platformParamRaw.toUpperCase();
  const isProviderFilter =
    platformParam === "PROVIDER" ||
    platformParam === "PROVIDERS" ||
    platformParam.startsWith("PROVIDER:");
  const includeMetaLeads =
    !platformParam ||
    platformParam === "ALL" ||
    platformParam === "META_LEAD_ADS" ||
    isProviderFilter;
  const includeWebsiteLeads =
    !platformParam ||
    platformParam === "ALL" ||
    (!isProviderFilter && platformParam !== "META_LEAD_ADS");
  const startDateRaw = searchParams.get("startDate")?.trim() ?? "";
  const endDateRaw = searchParams.get("endDate")?.trim() ?? "";
  const todayStartRaw = searchParams.get("todayStart")?.trim() ?? "";
  const todayEndRaw = searchParams.get("todayEnd")?.trim() ?? "";
  const yesterdayStartRaw = searchParams.get("yesterdayStart")?.trim() ?? "";
  const yesterdayEndRaw = searchParams.get("yesterdayEnd")?.trim() ?? "";
  const page = Math.max(1, Number(searchParams.get("page") ?? "1"));
  const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") ?? "25")));

  const parseValidDate = (raw: string): Date | null => {
    if (!raw) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  };

  const buildDateRangeFilter = (gte?: Date, lte?: Date): Prisma.LeadWhereInput => {
    const range: Prisma.DateTimeFilter = {};
    if (gte) range.gte = gte;
    if (lte) range.lte = lte;
    return {
      OR: [
        { metaCreatedTime: range },
        { metaCreatedTime: null, createdAt: range },
      ],
    };
  };

  // Fallback to IST (+05:30) day boundaries if caller omits explicit client bounds
  const istOffsetMs = 330 * 60 * 1000;
  const nowIst = new Date(Date.now() + istOffsetMs);
  const istMidnightUtcMs =
    Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate()) - istOffsetMs;
  const defaultTodayStart = new Date(istMidnightUtcMs);
  const defaultTodayEnd = new Date(istMidnightUtcMs + 24 * 60 * 60 * 1000 - 1);
  const defaultYesterdayStart = new Date(istMidnightUtcMs - 24 * 60 * 60 * 1000);
  const defaultYesterdayEnd = new Date(istMidnightUtcMs - 1);

  const todayStart = parseValidDate(todayStartRaw) ?? defaultTodayStart;
  const todayEnd = parseValidDate(todayEndRaw) ?? defaultTodayEnd;
  const yesterdayStart = parseValidDate(yesterdayStartRaw) ?? defaultYesterdayStart;
  const yesterdayEnd = parseValidDate(yesterdayEndRaw) ?? defaultYesterdayEnd;

  const andFilters: Prisma.LeadWhereInput[] = [];
  const where: Prisma.LeadWhereInput = {};
  const crmConnectionFilter: Prisma.LeadWhereInput | null = sessionConnectionId
    ? {
        OR: [
          { connectionId: sessionConnectionId },
          { platform: { startsWith: "PROVIDER:" } },
        ],
      }
    : null;
  if (crmConnectionFilter) {
    andFilters.push(crmConnectionFilter);
  }
  if (statusParam) {
    if (isValidLeadStage(statusParam)) {
      if (statusParam === "DRAFT") {
        andFilters.push({
          OR: [
            { leadStage: "DRAFT" },
            { leadStage: null, status: "RAW", erpStatus: null },
          ],
        });
      } else if (statusParam === "IN_PROGRESS") {
        andFilters.push({
          OR: [
            { leadStage: "IN_PROGRESS" },
            { leadStage: null, status: "RAW", erpStatus: { not: null } },
          ],
        });
      } else {
        andFilters.push({
          OR: [
            { leadStage: statusParam },
            { leadStage: null, status: stageToMacroStatus(statusParam) },
          ],
        });
      }
    } else if (
      statusParam === "RAW" ||
      statusParam === "QUALIFIED" ||
      statusParam === "DISQUALIFIED" ||
      statusParam === "CONVERTED"
    ) {
      where.status = statusParam as LeadStatus;
    }
  }
  if (erpSyncStatus) where.erpSyncStatus = erpSyncStatus;
  if (capiSyncStatus) where.capiSyncStatus = capiSyncStatus;
  if (formId) where.formId = formId === "unattributed" ? null : formId;
  if (campaignId) {
    where.campaignId = campaignId === "unattributed" ? null : campaignId;
  }
  if (platformParam === "META_LEAD_ADS") {
    andFilters.push({
      OR: [{ platform: null }, { NOT: { platform: { startsWith: "PROVIDER:" } } }],
    });
  } else if (platformParam === "PROVIDER" || platformParam === "PROVIDERS") {
    andFilters.push({ platform: { startsWith: "PROVIDER:" } });
  } else if (platformParam.startsWith("PROVIDER:")) {
    const pKey = platformParamRaw.slice(9).trim().toLowerCase();
    andFilters.push({ platform: `PROVIDER:${pKey}` });
  }
  if (startDateRaw || endDateRaw) {
    let rangeStart: Date | undefined;
    let rangeEnd: Date | undefined;
    if (startDateRaw) {
      const start = startDateRaw.includes("T")
        ? new Date(startDateRaw)
        : new Date(`${startDateRaw}T00:00:00.000Z`);
      if (!Number.isNaN(start.getTime())) rangeStart = start;
    }
    if (endDateRaw) {
      const end = endDateRaw.includes("T")
        ? new Date(endDateRaw)
        : new Date(`${endDateRaw}T23:59:59.999Z`);
      if (!Number.isNaN(end.getTime())) rangeEnd = end;
    }
    if (rangeStart || rangeEnd) {
      andFilters.push(buildDateRangeFilter(rangeStart, rangeEnd));
    }
  }
  if (search) {
    andFilters.push({
      OR: [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
        { phone10Digit: { contains: search } },
        { leadgenId: { contains: search } },
        { campaignName: { contains: search, mode: "insensitive" } },
      ],
    });
  }
  const scopeAnd: Prisma.LeadWhereInput[] = [];
  if (crmConnectionFilter) scopeAnd.push(crmConnectionFilter);
  if (platformParam === "META_LEAD_ADS") {
    andFilters.push({
      OR: [{ platform: null }, { NOT: { platform: { startsWith: "PROVIDER:" } } }],
    });
  } else if (platformParam === "PROVIDER" || platformParam === "PROVIDERS") {
    andFilters.push({ platform: { startsWith: "PROVIDER:" } });
  } else if (platformParam.startsWith("PROVIDER:")) {
    const pKey = platformParamRaw.slice(9).trim().toLowerCase();
    andFilters.push({ platform: `PROVIDER:${pKey}` });
  }
  if (startDateRaw || endDateRaw) {
    let scopeStart: Date | undefined;
    let scopeEnd: Date | undefined;
    if (startDateRaw) {
      const s = startDateRaw.includes("T")
        ? new Date(startDateRaw)
        : new Date(`${startDateRaw}T00:00:00.000Z`);
      if (!Number.isNaN(s.getTime())) scopeStart = s;
    }
    if (endDateRaw) {
      const e = endDateRaw.includes("T")
        ? new Date(endDateRaw)
        : new Date(`${endDateRaw}T23:59:59.999Z`);
      if (!Number.isNaN(e.getTime())) scopeEnd = e;
    }
    if (scopeStart || scopeEnd) {
      scopeAnd.push(buildDateRangeFilter(scopeStart, scopeEnd));
    }
  }
  const scopeWhere: Prisma.LeadWhereInput = scopeAnd.length > 0 ? { AND: scopeAnd } : {};

  const [formMappings, hierarchyGroups, websiteFetch, providerConfigs, crmPlatformGroups] =
    await Promise.all([
      prisma.metaFormMapping.findMany({
        select: { formId: true, formName: true, projectName: true },
      }),
      prisma.lead.groupBy({
        by: ["formId", "campaignId", "campaignName", "erpProjectName"],
        where: scopeWhere,
        _count: { _all: true },
      }),
      fetchAllWebsiteLeadsSafe(),
      listProviderConfigs(),
      prisma.lead.groupBy({
        by: ["platform"],
        where: scopeWhere,
        _count: { _all: true },
      }),
    ]);

  const providerDisplayMap = new Map(
    providerConfigs.map((p) => [p.providerKey, p.displayName])
  );

  const formInfoMap = new Map(
    formMappings.map((m) => [
      m.formId,
      { formName: m.formName, projectName: m.projectName },
    ])
  );

  if (projectName) {
    const matchingPairs: Array<{ formId: string | null; campaignId: string | null }> = [];
    for (const g of hierarchyGroups) {
      const mapped = g.formId ? formInfoMap.get(g.formId) : undefined;
      const resolvedProj = inferLeadProjectName(
        mapped?.projectName,
        g.erpProjectName,
        g.campaignName,
        mapped?.formName
      );
      if (resolvedProj === projectName) {
        matchingPairs.push({ formId: g.formId ?? null, campaignId: g.campaignId ?? null });
      }
    }
    if (matchingPairs.length > 0) {
      andFilters.push({
        OR: matchingPairs.map((pair) => ({
          formId: pair.formId,
          campaignId: pair.campaignId,
        })),
      });
    } else {
      andFilters.push({ id: "__no_matching_project__" });
    }
  }

  if (andFilters.length > 0) {
    where.AND = andFilters;
  }

  const metaQueryLimit = includeWebsiteLeads ? page * limit : limit;
  const metaQuerySkip = includeWebsiteLeads ? 0 : (page - 1) * limit;

  const funnelScopeWhere: Prisma.LeadWhereInput =
    platformParam === "META_LEAD_ADS"
      ? {
          AND: [
            ...scopeAnd,
            { OR: [{ platform: null }, { NOT: { platform: { startsWith: "PROVIDER:" } } }] },
          ],
        }
      : platformParam === "PROVIDER" || platformParam === "PROVIDERS"
        ? { AND: [...scopeAnd, { platform: { startsWith: "PROVIDER:" } }] }
        : platformParam.startsWith("PROVIDER:")
          ? {
              AND: [
                ...scopeAnd,
                { platform: `PROVIDER:${platformParamRaw.slice(9).trim().toLowerCase()}` },
              ],
            }
          : scopeWhere;

  const [
    leads,
    totalMetaFiltered,
    statusCounts,
    erpCounts,
    capiCounts,
    dlqCount,
    todayCount,
    yesterdayCount,
    allLeadsForCampaigns,
    lastLeadRow,
    lastErpRow,
    lastCapiRow,
  ] = await Promise.all([
    includeMetaLeads
      ? prisma.lead.findMany({
          where,
          orderBy: [{ metaCreatedTime: "desc" }, { createdAt: "desc" }],
          skip: metaQuerySkip,
          take: metaQueryLimit,
        })
      : Promise.resolve([]),
    includeMetaLeads ? prisma.lead.count({ where }) : Promise.resolve(0),
    prisma.lead.groupBy({
      by: ["status"],
      where: funnelScopeWhere,
      _count: { _all: true },
    }),
    prisma.lead.groupBy({
      by: ["erpSyncStatus"],
      where: funnelScopeWhere,
      _count: { _all: true },
    }),
    prisma.lead.groupBy({
      by: ["capiSyncStatus"],
      where: funnelScopeWhere,
      _count: { _all: true },
    }),
    prisma.lead.count({
      where: {
        ...funnelScopeWhere,
        OR: [{ erpInDlq: true }, { capiInDlq: true }],
      },
    }),
    prisma.lead.count({
      where: {
        AND: [
          ...(crmConnectionFilter ? [crmConnectionFilter] : []),
          buildDateRangeFilter(todayStart, todayEnd),
        ],
      },
    }),
    prisma.lead.count({
      where: {
        AND: [
          ...(crmConnectionFilter ? [crmConnectionFilter] : []),
          buildDateRangeFilter(yesterdayStart, yesterdayEnd),
        ],
      },
    }),
    prisma.lead.groupBy({
      by: ["campaignId", "campaignName", "status", "capiSyncStatus"],
      where: funnelScopeWhere,
      _count: { _all: true },
    }),
    prisma.lead.findFirst({
      where: crmConnectionFilter ?? undefined,
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    prisma.lead.findFirst({
      where: {
        ...(crmConnectionFilter ?? {}),
        erpSyncStatus: "SYNCED",
      },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
    prisma.lead.findFirst({
      where: {
        ...(sessionConnectionId ? { connectionId: sessionConnectionId } : {}),
        capiSyncStatus: "SYNCED",
      },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
  ]);

  const funnel = {
    total: 0,
    today: includeMetaLeads ? todayCount : 0,
    yesterday: includeMetaLeads ? yesterdayCount : 0,
    raw: 0,
    qualified: 0,
    disqualified: 0,
    converted: 0,
    erpSynced: 0,
    erpFailed: 0,
    erpPending: 0,
    erpSkipped: 0,
    capiSynced: 0,
    capiFailed: 0,
    capiPending: 0,
    dlqCount: includeMetaLeads ? dlqCount : 0,
    lastLeadCapturedAt: includeMetaLeads ? (lastLeadRow?.createdAt.toISOString() ?? null) : null,
    lastErpSyncedAt: includeMetaLeads ? (lastErpRow?.updatedAt.toISOString() ?? null) : null,
    lastCapiSyncedAt: includeMetaLeads ? (lastCapiRow?.updatedAt.toISOString() ?? null) : null,
  };

  let metaTotalCount = 0;
  for (const row of statusCounts) {
    metaTotalCount += row._count._all;
    if (!includeMetaLeads) continue;
    funnel.total += row._count._all;
    if (row.status === "RAW") funnel.raw = row._count._all;
    if (row.status === "QUALIFIED") funnel.qualified = row._count._all;
    if (row.status === "DISQUALIFIED") funnel.disqualified = row._count._all;
    if (row.status === "CONVERTED") funnel.converted = row._count._all;
  }

  if (includeMetaLeads) {
    for (const row of erpCounts) {
      if (row.erpSyncStatus === "SYNCED") funnel.erpSynced = row._count._all;
      if (row.erpSyncStatus === "FAILED") funnel.erpFailed = row._count._all;
      if (row.erpSyncStatus === "PENDING") funnel.erpPending = row._count._all;
      if (row.erpSyncStatus === "SKIPPED") funnel.erpSkipped = row._count._all;
    }

    for (const row of capiCounts) {
      if (row.capiSyncStatus === "SYNCED") funnel.capiSynced = row._count._all;
      if (row.capiSyncStatus === "FAILED") funnel.capiFailed = row._count._all;
      if (row.capiSyncStatus === "PENDING") funnel.capiPending = row._count._all;
    }
  }

  let scopeStartMs: number | null = null;
  let scopeEndMs: number | null = null;
  if (startDateRaw) {
    const s = startDateRaw.includes("T")
      ? new Date(startDateRaw)
      : new Date(`${startDateRaw}T00:00:00.000Z`);
    if (!Number.isNaN(s.getTime())) scopeStartMs = s.getTime();
  }
  if (endDateRaw) {
    const e = endDateRaw.includes("T")
      ? new Date(endDateRaw)
      : new Date(`${endDateRaw}T23:59:59.999Z`);
    if (!Number.isNaN(e.getTime())) scopeEndMs = e.getTime();
  }

  await sweepAutoCrossPitchWebsiteLeads(websiteFetch.leads);

  const websiteWithErp = await overlayErpStatusOnWebsiteLeads(websiteFetch.leads);

  const websiteInDateScope = websiteWithErp.filter((w) => {
    const ms = new Date(w.metaCreatedTime).getTime();
    if (scopeStartMs !== null && ms < scopeStartMs) return false;
    if (scopeEndMs !== null && ms > scopeEndMs) return false;
    return true;
  });

  const websiteScopedByPlatform = websiteInDateScope.filter((w) =>
    !platformParam || platformParam === "ALL" ? true : w.platform === (platformParam as PlatformKey)
  );

  const searchLower = search.toLowerCase();
  const filteredWebsiteLeads: NormalizedWebsiteLead[] = includeWebsiteLeads
    ? websiteScopedByPlatform.filter((w) => {
        if (statusParam) {
          if (isValidLeadStage(statusParam)) {
            if (resolveDisplayLeadStage(w) !== statusParam) return false;
          } else if (w.status !== statusParam) {
            return false;
          }
        }
        if (erpSyncStatus && w.erpSyncStatus !== erpSyncStatus) return false;
        if (capiSyncStatus && w.capiSyncStatus !== capiSyncStatus) return false;
        if (projectName && w.mappedProjectName !== projectName) return false;
        if (campaignId && w.campaignId !== campaignId) return false;
        if (formId && w.formId !== formId) return false;
        if (searchLower) {
          const hay = [
            w.name,
            w.email,
            w.phone,
            w.phone10Digit,
            w.leadgenId,
            w.campaignName,
            w.mappedProjectName,
            w.mappedFormName,
            w.source,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          if (!hay.includes(searchLower)) return false;
        }
        return true;
      })
    : [];

  const projectTotals = new Map<string, number>();
  const campaignProjectMap = new Map<string, string>();
  const formBreakdownMap = new Map<
    string,
    {
      formId: string;
      formName: string;
      campaignId: string;
      campaignName: string;
      projectName: string;
      total: number;
    }
  >();

  if (includeMetaLeads) {
    for (const g of hierarchyGroups) {
      const mapped = g.formId ? formInfoMap.get(g.formId) : undefined;
      const resolvedProj = inferLeadProjectName(
        mapped?.projectName,
        g.erpProjectName,
        g.campaignName,
        mapped?.formName
      );
      const cKey = g.campaignId ?? "unattributed";
      const cName =
        g.campaignName ??
        (g.campaignId ? `Campaign ${g.campaignId}` : "Unattributed / Organic");
      const fKey = g.formId ?? "unattributed";
      const fName =
        mapped?.formName ?? (g.formId ? `Form ${g.formId}` : "No Form Attached");

      projectTotals.set(resolvedProj, (projectTotals.get(resolvedProj) ?? 0) + g._count._all);
      if (!campaignProjectMap.has(cKey) || campaignProjectMap.get(cKey) === "Unmapped Project") {
        campaignProjectMap.set(cKey, resolvedProj);
      }

      const fbKey = `${resolvedProj}::${cKey}::${fKey}`;
      const fb = formBreakdownMap.get(fbKey) ?? {
        formId: fKey,
        formName: fName,
        campaignId: cKey,
        campaignName: cName,
        projectName: resolvedProj,
        total: 0,
      };
      fb.total += g._count._all;
      formBreakdownMap.set(fbKey, fb);
    }
  }

  const campaignMap = new Map<
    string,
    {
      campaignId: string;
      campaignName: string;
      projectName: string;
      total: number;
      raw: number;
      qualified: number;
      converted: number;
      capiSynced: number;
    }
  >();

  if (includeMetaLeads) {
    for (const row of allLeadsForCampaigns) {
      const key = row.campaignId ?? "unattributed";
      const entry = campaignMap.get(key) ?? {
        campaignId: key,
        campaignName:
          row.campaignName ??
          (row.campaignId ? `Campaign ${row.campaignId}` : "Unattributed / Organic"),
        projectName:
          campaignProjectMap.get(key) ??
          inferLeadProjectName(null, null, row.campaignName, null),
        total: 0,
        raw: 0,
        qualified: 0,
        converted: 0,
        capiSynced: 0,
      };
      const count = row._count._all;
      entry.total += count;
      if (row.status === "RAW") entry.raw += count;
      if (row.status === "QUALIFIED") entry.qualified += count;
      if (row.status === "CONVERTED") entry.converted += count;
      if (row.capiSyncStatus === "SYNCED") entry.capiSynced += count;
      campaignMap.set(key, entry);
    }
  }

  if (includeWebsiteLeads) {
    for (const w of websiteScopedByPlatform) {
      projectTotals.set(
        w.mappedProjectName,
        (projectTotals.get(w.mappedProjectName) ?? 0) + 1
      );

      const cKey = w.campaignId ?? "websrc:SEO:SEO";
      const cName = w.campaignName ?? w.platformLabel;
      const campEntry = campaignMap.get(cKey) ?? {
        campaignId: cKey,
        campaignName: cName,
        projectName: w.mappedProjectName,
        total: 0,
        raw: 0,
        qualified: 0,
        converted: 0,
        capiSynced: 0,
      };
      campEntry.total += 1;
      if (w.status === "RAW") campEntry.raw += 1;
      else if (w.status === "QUALIFIED") campEntry.qualified += 1;
      else if (w.status === "CONVERTED") campEntry.converted += 1;
      campaignMap.set(cKey, campEntry);

      const fKey = w.formId ?? "web-direct";
      const fbKey = `${w.mappedProjectName}::${cKey}::${fKey}`;
      const fb = formBreakdownMap.get(fbKey) ?? {
        formId: fKey,
        formName: w.mappedFormName,
        campaignId: cKey,
        campaignName: cName,
        projectName: w.mappedProjectName,
        total: 0,
      };
      fb.total += 1;
      formBreakdownMap.set(fbKey, fb);
    }
  }

  const projectBreakdown = Array.from(projectTotals.entries())
    .map(([projName, total]) => ({ projectName: projName, total }))
    .sort((a, b) => b.total - a.total);
  const campaignBreakdown = Array.from(campaignMap.values()).sort((a, b) => b.total - a.total);
  const formBreakdown = Array.from(formBreakdownMap.values()).sort((a, b) => b.total - a.total);

  const enrichedMetaLeads = leads.map((l) => {
    const mapped = l.formId ? formInfoMap.get(l.formId) : undefined;
    const isProvider = (l.platform ?? "").startsWith("PROVIDER:");
    const provKey = isProvider ? (l.platform ?? "").slice(9) : "";
    const provLabel = isProvider
      ? providerDisplayMap.get(provKey) ?? formatProviderDisplayName(provKey, provKey)
      : null;

    return {
      ...l,
      recordOrigin: "META_CRM" as const,
      platformLabel: isProvider
        ? `Provider • ${provLabel}`
        : l.platform?.toLowerCase() === "ig"
          ? "Meta (IG Lead Ad)"
          : l.platform?.toLowerCase() === "fb"
            ? "Meta (FB Lead Ad)"
            : "Meta (Lead Ad)",
      mappedFormName: mapped?.formName ?? null,
      mappedProjectName: inferLeadProjectName(
        mapped?.projectName,
        l.erpProjectName,
        l.campaignName,
        mapped?.formName
      ),
    };
  });

  const combinedRows = includeWebsiteLeads
    ? [...enrichedMetaLeads, ...filteredWebsiteLeads].sort((a, b) => {
        const tA = new Date(a.metaCreatedTime ?? a.createdAt).getTime();
        const tB = new Date(b.metaCreatedTime ?? b.createdAt).getTime();
        return tB - tA;
      })
    : enrichedMetaLeads;

  const totalCombinedFiltered = totalMetaFiltered + filteredWebsiteLeads.length;
  const rawPagedLeads = includeWebsiteLeads
    ? combinedRows.slice((page - 1) * limit, page * limit)
    : combinedRows;

  await ensureCrossPitchTables();
  const pageKeys = rawPagedLeads.map((l) => l.id);
  const crossPitchRows =
    pageKeys.length > 0
      ? await prisma.crossPitchRecord.findMany({
          where: { leadKey: { in: pageKeys } },
        })
      : [];
  const cpByKey = new Map(crossPitchRows.map((cp) => [cp.leadKey, cp]));
  const pagedLeads = rawPagedLeads.map((l) => {
    const cp = cpByKey.get(l.id);
    return {
      ...l,
      crossPitch: cp
        ? {
            fromProject: cp.fromProject,
            targetProject: cp.targetProject,
            erpSource: cp.erpSource,
            erpSourceName: cp.erpSourceName,
            erpSourceDescription: cp.erpSourceDescription,
            erpStatus: cp.erpStatus,
            erpLeadId: cp.erpLeadId,
            erpError: cp.erpError,
            crossPitchedAt: cp.crossPitchedAt ? cp.crossPitchedAt.toISOString() : null,
          }
        : null,
    };
  });

  if (includeWebsiteLeads) {
    const todayStartMs = todayStart.getTime();
    const todayEndMs = todayEnd.getTime();
    const yestStartMs = yesterdayStart.getTime();
    const yestEndMs = yesterdayEnd.getTime();
    for (const w of websiteScopedByPlatform) {
      funnel.total += 1;
      if (w.status === "RAW") funnel.raw += 1;
      else if (w.status === "QUALIFIED") funnel.qualified += 1;
      else if (w.status === "DISQUALIFIED") funnel.disqualified += 1;
      else if (w.status === "CONVERTED") funnel.converted += 1;
      const ms = new Date(w.metaCreatedTime).getTime();
      if (ms >= todayStartMs && ms <= todayEndMs) funnel.today += 1;
      if (ms >= yestStartMs && ms <= yestEndMs) funnel.yesterday += 1;
      if (w.erpSyncStatus === "SYNCED") funnel.erpSynced += 1;
      else if (w.erpSyncStatus === "FAILED") funnel.erpFailed += 1;
      else if (w.erpSyncStatus === "PENDING") funnel.erpPending += 1;
      else if (w.erpSyncStatus === "SKIPPED") funnel.erpSkipped += 1;
      if (!funnel.lastLeadCapturedAt || w.metaCreatedTime > funnel.lastLeadCapturedAt) {
        funnel.lastLeadCapturedAt = w.metaCreatedTime;
      }
    }
  }

  let pureMetaCount = 0;
  const providerCountMap = new Map<string, number>();
  for (const g of crmPlatformGroups) {
    const plat = g.platform ?? "";
    if (plat.startsWith("PROVIDER:")) {
      const pKey = plat.slice(9);
      providerCountMap.set(pKey, (providerCountMap.get(pKey) ?? 0) + g._count._all);
    } else {
      pureMetaCount += g._count._all;
    }
  }

  const platformCounts = {
    META_LEAD_ADS: pureMetaCount,
    SEO: websiteInDateScope.filter((w) => w.platform === "SEO").length,
    META_WEBSITE: websiteInDateScope.filter((w) => w.platform === "META_WEBSITE").length,
    GOOGLE_ADS: websiteInDateScope.filter((w) => w.platform === "GOOGLE_ADS").length,
  };

  const providerBreakdownItems = providerConfigs.map((cfg) => ({
    platform: `PROVIDER:${cfg.providerKey}`,
    label: `Provider — ${cfg.displayName}`,
    total: providerCountMap.get(cfg.providerKey) ?? 0,
  }));
  for (const [pKey, cnt] of providerCountMap.entries()) {
    if (!providerDisplayMap.has(pKey)) {
      providerBreakdownItems.push({
        platform: `PROVIDER:${pKey}`,
        label: `Provider — ${formatProviderDisplayName(pKey, pKey)}`,
        total: cnt,
      });
    }
  }

  const platformBreakdown = [
    {
      platform: "META_LEAD_ADS",
      label: "Meta — Lead Ads",
      total: platformCounts.META_LEAD_ADS,
    },
    {
      platform: "SEO",
      label: "SEO — Website",
      total: platformCounts.SEO,
    },
    {
      platform: "META_WEBSITE",
      label: "Meta — Website (UTM)",
      total: platformCounts.META_WEBSITE,
    },
    {
      platform: "GOOGLE_ADS",
      label: "Google Ads — Website",
      total: platformCounts.GOOGLE_ADS,
    },
    ...providerBreakdownItems,
  ];

  return {
    leads: pagedLeads,
    pagination: {
      page,
      limit,
      total: totalCombinedFiltered,
      totalPages: Math.max(1, Math.ceil(totalCombinedFiltered / limit)),
    },
    funnel,
    platformBreakdown,
    projectBreakdown,
    campaignBreakdown,
    formBreakdown,
    websiteWarning: websiteFetch.warning,
  };
}
