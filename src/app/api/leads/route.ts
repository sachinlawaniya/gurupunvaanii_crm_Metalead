import { NextRequest, NextResponse } from "next/server";
import { LeadStatus, Prisma, SyncStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSessionConnectionId } from "@/lib/session";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search")?.trim() ?? "";
  const status = searchParams.get("status") as LeadStatus | "" | null;
  const erpSyncStatus = searchParams.get("erpSyncStatus") as SyncStatus | "" | null;
  const capiSyncStatus = searchParams.get("capiSyncStatus") as SyncStatus | "" | null;
  const formId = searchParams.get("formId")?.trim() ?? "";
  const campaignId = searchParams.get("campaignId")?.trim() ?? "";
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

  const sessionConnectionId = await getSessionConnectionId();
  const andFilters: Prisma.LeadWhereInput[] = [];
  const where: Prisma.LeadWhereInput = {};
  if (sessionConnectionId) where.connectionId = sessionConnectionId;
  if (status) where.status = status;
  if (erpSyncStatus) where.erpSyncStatus = erpSyncStatus;
  if (capiSyncStatus) where.capiSyncStatus = capiSyncStatus;
  if (formId) where.formId = formId;
  if (campaignId) {
    where.campaignId = campaignId === "unattributed" ? null : campaignId;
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
  if (andFilters.length > 0) {
    where.AND = andFilters;
  }

  const scopeWhere: Prisma.LeadWhereInput = {};
  if (sessionConnectionId) scopeWhere.connectionId = sessionConnectionId;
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
      scopeWhere.AND = [buildDateRangeFilter(scopeStart, scopeEnd)];
    }
  }

  const [
    leads,
    totalFiltered,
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
    prisma.lead.findMany({
      where,
      orderBy: [{ metaCreatedTime: "desc" }, { createdAt: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.lead.count({ where }),
    prisma.lead.groupBy({
      by: ["status"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.lead.groupBy({
      by: ["erpSyncStatus"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.lead.groupBy({
      by: ["capiSyncStatus"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.lead.count({
      where: {
        ...scopeWhere,
        OR: [{ erpInDlq: true }, { capiInDlq: true }],
      },
    }),
    prisma.lead.count({
      where: {
        ...(sessionConnectionId ? { connectionId: sessionConnectionId } : {}),
        ...buildDateRangeFilter(todayStart, todayEnd),
      },
    }),
    prisma.lead.count({
      where: {
        ...(sessionConnectionId ? { connectionId: sessionConnectionId } : {}),
        ...buildDateRangeFilter(yesterdayStart, yesterdayEnd),
      },
    }),
    prisma.lead.groupBy({
      by: ["campaignId", "campaignName", "status", "capiSyncStatus"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.lead.findFirst({
      where: sessionConnectionId ? { connectionId: sessionConnectionId } : undefined,
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    prisma.lead.findFirst({
      where: {
        ...(sessionConnectionId ? { connectionId: sessionConnectionId } : {}),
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
    today: todayCount,
    yesterday: yesterdayCount,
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
    dlqCount,
    lastLeadCapturedAt: lastLeadRow?.createdAt.toISOString() ?? null,
    lastErpSyncedAt: lastErpRow?.updatedAt.toISOString() ?? null,
    lastCapiSyncedAt: lastCapiRow?.updatedAt.toISOString() ?? null,
  };

  for (const row of statusCounts) {
    funnel.total += row._count._all;
    if (row.status === "RAW") funnel.raw = row._count._all;
    if (row.status === "QUALIFIED") funnel.qualified = row._count._all;
    if (row.status === "DISQUALIFIED") funnel.disqualified = row._count._all;
    if (row.status === "CONVERTED") funnel.converted = row._count._all;
  }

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

  const campaignMap = new Map<
    string,
    {
      campaignId: string;
      campaignName: string;
      total: number;
      raw: number;
      qualified: number;
      converted: number;
      capiSynced: number;
    }
  >();

  for (const row of allLeadsForCampaigns) {
    const key = row.campaignId ?? "unattributed";
    const entry = campaignMap.get(key) ?? {
      campaignId: key,
      campaignName: row.campaignName ?? (row.campaignId ? `Campaign ${row.campaignId}` : "Unattributed / Organic"),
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

  const campaignBreakdown = Array.from(campaignMap.values()).sort((a, b) => b.total - a.total);

  return NextResponse.json({
    leads,
    pagination: {
      page,
      limit,
      total: totalFiltered,
      totalPages: Math.max(1, Math.ceil(totalFiltered / limit)),
    },
    funnel,
    campaignBreakdown,
  });
}
