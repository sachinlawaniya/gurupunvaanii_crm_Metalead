import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getOrSetCache } from "@/lib/cache";
import { prisma } from "@/lib/db";
import { getSessionConnectionId } from "@/lib/session";
import { formatProviderDisplayName } from "@/lib/provider-webhook";
import {
  fetchAllWebsiteLeadsSafe,
  overlayErpStatusOnWebsiteLeads,
} from "@/lib/website-mysql";

const WEEKDAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function parseDateParam(raw: string): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function cleanLabel(raw: string): string {
  return raw
    .replace(/^_+|_+$/g, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getIstDateKeyAndLabel(date: Date): { dateKey: string; dateLabel: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const map = new Map(parts.map((p) => [p.type, p.value]));
  const dateKey = `${map.get("year") ?? "2026"}-${map.get("month") ?? "01"}-${map.get("day") ?? "01"}`;
  const dateLabel = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
  return { dateKey, dateLabel };
}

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
  return "Unmapped Project";
}

function getIstHourAndWeekday(date: Date): { hour: number; weekday: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    weekday: "short",
    hour12: false,
  }).formatToParts(date);

  const map = new Map(parts.map((p) => [p.type, p.value]));
  const rawHour = Number(map.get("hour") ?? "0");
  const hour = rawHour === 24 ? 0 : rawHour;
  const weekday = map.get("weekday") ?? "Mon";
  return { hour, weekday };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startDateRaw = searchParams.get("startDate")?.trim() ?? "";
    const endDateRaw = searchParams.get("endDate")?.trim() ?? "";
    const projectFilter = searchParams.get("projectName")?.trim() ?? "";
    const forceRefresh = searchParams.get("refresh") === "1";

    const sessionConnectionId = await getSessionConnectionId();
    const cacheKey = `reports:${sessionConnectionId ?? "all"}:${startDateRaw || "all"}:${endDateRaw || "all"}:${projectFilter || "all"}`;

    const { data: reportPayload, cached } = await getOrSetCache(
      cacheKey,
      60_000,
      async () => {

    const range: Prisma.DateTimeFilter = {};
    const startDate = startDateRaw
      ? parseDateParam(
          startDateRaw.includes("T") ? startDateRaw : `${startDateRaw}T00:00:00.000Z`
        )
      : null;
    const endDate = endDateRaw
      ? parseDateParam(
          endDateRaw.includes("T") ? endDateRaw : `${endDateRaw}T23:59:59.999Z`
        )
      : null;

    if (startDate) range.gte = startDate;
    if (endDate) range.lte = endDate;

    const leadWhereAnd: Prisma.LeadWhereInput[] = [];
    if (sessionConnectionId) {
      leadWhereAnd.push({
        OR: [
          { connectionId: sessionConnectionId },
          { platform: { startsWith: "PROVIDER:" } },
        ],
      });
    }
    if (range.gte || range.lte) {
      leadWhereAnd.push({
        OR: [
          { metaCreatedTime: range },
          { metaCreatedTime: null, createdAt: range },
        ],
      });
    }
    const leadWhere: Prisma.LeadWhereInput =
      leadWhereAnd.length > 0 ? { AND: leadWhereAnd } : {};

    const [allLeads, formMappings, erpProjects, statusEvents, webhookStats, latestRateLimit, websiteFetch] =
      await Promise.all([
        prisma.lead.findMany({
          where: leadWhere,
          orderBy: [{ metaCreatedTime: "desc" }, { createdAt: "desc" }],
          select: {
            id: true,
            leadgenId: true,
            formId: true,
            campaignId: true,
            campaignName: true,
            adId: true,
            adName: true,
            adSetName: true,
            platform: true,
            name: true,
            email: true,
            phone: true,
            phone10Digit: true,
            city: true,
            status: true,
            erpSyncStatus: true,
            erpInDlq: true,
            erpSyncAttempts: true,
            erpLastError: true,
            erpSyncedAt: true,
            capiSyncStatus: true,
            capiEventsSent: true,
            capiSyncedAt: true,
            capiLastError: true,
            conversionValue: true,
            customFields: true,
            metaCreatedTime: true,
            createdAt: true,
          },
        }),
        prisma.metaFormMapping.findMany({
          where: {
            isActive: true,
            ...(sessionConnectionId ? { connectionId: sessionConnectionId } : {}),
          },
          select: {
            formId: true,
            formName: true,
            projectName: true,
            erpSource: true,
            erpSourceName: true,
            erpEnabled: true,
          },
        }),
        prisma.erpProject.findMany({
          where: { isActive: true },
          orderBy: { name: "asc" },
          select: { name: true },
        }),
        prisma.leadEvent.findMany({
          where: {
            eventType: { in: ["STATUS_CHANGED", "ERP_RETURN_STATUS"] },
            lead: leadWhere,
          },
          orderBy: { createdAt: "asc" },
          select: {
            leadId: true,
            payload: true,
            createdAt: true,
          },
        }),
        prisma.webhookLog.groupBy({
          by: ["status"],
          _count: { _all: true },
          _avg: { latencyMs: true },
        }),
        prisma.metaRateLimitLog.findFirst({
          orderBy: { recordedAt: "desc" },
          select: {
            endpoint: true,
            callCount: true,
            totalCputime: true,
            totalTime: true,
            recordedAt: true,
          },
        }),
        fetchAllWebsiteLeadsSafe(),
      ]);

    const websiteWithErp = await overlayErpStatusOnWebsiteLeads(websiteFetch.leads);
    const startMs = startDate ? startDate.getTime() : null;
    const endMs = endDate ? endDate.getTime() : null;
    const websiteFiltered = websiteWithErp.filter((w) => {
      const ms = new Date(w.metaCreatedTime).getTime();
      if (startMs !== null && ms < startMs) return false;
      if (endMs !== null && ms > endMs) return false;
      if (projectFilter && w.mappedProjectName !== projectFilter) return false;
      return true;
    });

    const mappingByFormId = new Map(formMappings.map((m) => [m.formId, m]));

    // Build list of available project options
    const projectSet = new Set<string>(erpProjects.map((p) => p.name));
    for (const m of formMappings) {
      if (m.projectName?.trim()) projectSet.add(m.projectName.trim());
    }
    for (const w of websiteWithErp) {
      if (w.mappedProjectName?.trim()) projectSet.add(w.mappedProjectName.trim());
    }
    const availableProjects = Array.from(projectSet).sort((a, b) => a.localeCompare(b));

    const getProjectForLead = (
      formId: string | null,
      campaignName?: string | null
    ): string => {
      const mapping = formId ? mappingByFormId.get(formId) : undefined;
      return inferProjectName(mapping?.projectName, campaignName, mapping?.formName);
    };

    const leads = projectFilter
      ? allLeads.filter((l) => getProjectForLead(l.formId, l.campaignName) === projectFilter)
      : allLeads;

    // ------------------------------------------------------------------
    // Report 1: Project & Campaign-Wise Lead Summary
    // ------------------------------------------------------------------
    const summaryMap = new Map<
      string,
      {
        key: string;
        projectName: string;
        campaignName: string;
        formName: string;
        erpSourceName: string;
        total: number;
        raw: number;
        qualified: number;
        disqualified: number;
        converted: number;
        qualRatePct: number;
        convRatePct: number;
      }
    >();

    // Report 2: Project Funnel + TAT
    const projectFunnelMap = new Map<
      string,
      {
        projectName: string;
        total: number;
        raw: number;
        qualified: number;
        disqualified: number;
        converted: number;
        revenueInr: number;
      }
    >();

    let totalValueInr = 0;
    const stageCounts = { total: 0, raw: 0, qualified: 0, disqualified: 0, converted: 0 };

    // Report 3: Budget & Intent Insights
    const budgetMap = new Map<
      string,
      {
        key: string;
        projectName: string;
        budgetSlab: string;
        total: number;
        qualified: number;
        converted: number;
        qualRatePct: number;
      }
    >();
    const locationMap = new Map<
      string,
      {
        key: string;
        projectName: string;
        question: string;
        answer: string;
        total: number;
      }
    >();

    // Report 4: Ad Creative & Form Performance
    const creativeMap = new Map<
      string,
      {
        key: string;
        adName: string;
        campaignName: string;
        formId: string;
        formName: string;
        projectName: string;
        total: number;
        qualified: number;
        disqualified: number;
        converted: number;
        qualRatePct: number;
        disqRatePct: number;
      }
    >();

    // Report 5: StrategicERP Sync Audit
    const erpStats = {
      total: 0,
      synced: 0,
      skipped: 0,
      pending: 0,
      failed: 0,
      dlqCount: 0,
      successRatePct: 0,
      avgSyncSeconds: null as number | null,
    };
    let erpSyncLatencySumSec = 0;
    let erpSyncLatencyCount = 0;
    const erpErrors: Array<{
      leadgenId: string;
      name: string;
      projectName: string;
      formName: string;
      attempts: number;
      lastError: string;
      createdAt: string;
    }> = [];

    // Report 6: Meta CAPI Signal
    const capiStats = {
      eligible: 0,
      synced: 0,
      pending: 0,
      failed: 0,
      totalEventsSent: 0,
      signalRatePct: 0,
    };
    const capiCampaignMap = new Map<
      string,
      {
        campaignName: string;
        eligible: number;
        synced: number;
        pending: number;
        failed: number;
        eventsSent: number;
      }
    >();

    // Report 7: Duplicate Contacts
    const contactGroupMap = new Map<
      string,
      {
        contact: string;
        names: Set<string>;
        projects: Set<string>;
        campaigns: Set<string>;
        count: number;
        latestAt: Date;
      }
    >();

    // Report 8: Hourly & Weekday Arrival
    const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: `${String(hour).padStart(2, "0")}:00`,
      total: 0,
      qualified: 0,
      converted: 0,
    }));
    const weekdayMap = new Map(
      WEEKDAY_ORDER.map((day) => [
        day,
        { weekday: day, total: 0, qualified: 0, converted: 0 },
      ])
    );

    // Pivot Matrix (IST Date x Project) + Domestic vs NRI
    const pivotDateMap = new Map<
      string,
      { dateKey: string; dateLabel: string; counts: Record<string, number>; total: number }
    >();
    const pivotProjectsSet = new Set<string>();
    const pivotColumnTotals: Record<string, number> = {};
    const domesticVsNri = { india: 0, international: 0, unknown: 0 };

    const leadById = new Map(leads.map((l) => [l.id, l]));

    for (const lead of leads) {
      const mapping = lead.formId ? mappingByFormId.get(lead.formId) : undefined;
      const projectName = inferProjectName(
        mapping?.projectName,
        lead.campaignName,
        mapping?.formName
      );
      const campaignName = lead.campaignName || "Unattributed / Organic";
      const formName = mapping?.formName || (lead.formId ? `Form ${lead.formId}` : "Unknown Form");
      const erpSourceName = mapping?.erpSourceName || "—";

      // 1. Project & Campaign Summary
      const sumKey = `${projectName}__${campaignName}__${lead.formId ?? "none"}`;
      const sumRow = summaryMap.get(sumKey) ?? {
        key: sumKey,
        projectName,
        campaignName,
        formName,
        erpSourceName,
        total: 0,
        raw: 0,
        qualified: 0,
        disqualified: 0,
        converted: 0,
        qualRatePct: 0,
        convRatePct: 0,
      };
      sumRow.total += 1;
      if (lead.status === "RAW") sumRow.raw += 1;
      if (lead.status === "QUALIFIED") sumRow.qualified += 1;
      if (lead.status === "DISQUALIFIED") sumRow.disqualified += 1;
      if (lead.status === "CONVERTED") sumRow.converted += 1;
      summaryMap.set(sumKey, sumRow);

      // 2. Stages & Project Funnel
      stageCounts.total += 1;
      if (lead.status === "RAW") stageCounts.raw += 1;
      if (lead.status === "QUALIFIED") stageCounts.qualified += 1;
      if (lead.status === "DISQUALIFIED") stageCounts.disqualified += 1;
      if (lead.status === "CONVERTED") stageCounts.converted += 1;
      const rev = lead.conversionValue ?? 0;
      totalValueInr += rev;

      const pfRow = projectFunnelMap.get(projectName) ?? {
        projectName,
        total: 0,
        raw: 0,
        qualified: 0,
        disqualified: 0,
        converted: 0,
        revenueInr: 0,
      };
      pfRow.total += 1;
      if (lead.status === "RAW") pfRow.raw += 1;
      if (lead.status === "QUALIFIED") pfRow.qualified += 1;
      if (lead.status === "DISQUALIFIED") pfRow.disqualified += 1;
      if (lead.status === "CONVERTED") pfRow.converted += 1;
      pfRow.revenueInr += rev;
      projectFunnelMap.set(projectName, pfRow);

      // 3. Budget & Location Intent (from customFields)
      if (
        lead.customFields &&
        typeof lead.customFields === "object" &&
        !Array.isArray(lead.customFields)
      ) {
        for (const [rawKey, rawVal] of Object.entries(
          lead.customFields as Record<string, unknown>
        )) {
          const val = cleanLabel(String(rawVal ?? ""));
          if (!val) continue;
          const lowerKey = rawKey.toLowerCase();

          if (/(budget|price|cost|lakhs|cr\b|investment)/i.test(lowerKey)) {
            const bKey = `${projectName}__${val}`;
            const bRow = budgetMap.get(bKey) ?? {
              key: bKey,
              projectName,
              budgetSlab: val,
              total: 0,
              qualified: 0,
              converted: 0,
              qualRatePct: 0,
            };
            bRow.total += 1;
            if (lead.status === "QUALIFIED") bRow.qualified += 1;
            if (lead.status === "CONVERTED") bRow.converted += 1;
            budgetMap.set(bKey, bRow);
          } else {
            const qLabel = cleanLabel(rawKey);
            const lKey = `${projectName}__${qLabel}__${val}`;
            const lRow = locationMap.get(lKey) ?? {
              key: lKey,
              projectName,
              question: qLabel,
              answer: val,
              total: 0,
            };
            lRow.total += 1;
            locationMap.set(lKey, lRow);
          }
        }
      }

      // 4. Creative & Form Performance
      const adName = lead.adName || "Unknown Ad";
      const crKey = `${adName}__${campaignName}__${lead.formId ?? "none"}`;
      const crRow = creativeMap.get(crKey) ?? {
        key: crKey,
        adName,
        campaignName,
        formId: lead.formId ?? "—",
        formName,
        projectName,
        total: 0,
        qualified: 0,
        disqualified: 0,
        converted: 0,
        qualRatePct: 0,
        disqRatePct: 0,
      };
      crRow.total += 1;
      if (lead.status === "QUALIFIED") crRow.qualified += 1;
      if (lead.status === "DISQUALIFIED") crRow.disqualified += 1;
      if (lead.status === "CONVERTED") crRow.converted += 1;
      creativeMap.set(crKey, crRow);

      // 5. ERP Sync Audit
      erpStats.total += 1;
      if (lead.erpSyncStatus === "SYNCED") {
        erpStats.synced += 1;
        if (lead.erpSyncedAt) {
          const diffSec = Math.max(
            0,
            (lead.erpSyncedAt.getTime() - lead.createdAt.getTime()) / 1000
          );
          erpSyncLatencySumSec += diffSec;
          erpSyncLatencyCount += 1;
        }
      } else if (lead.erpSyncStatus === "SKIPPED") {
        erpStats.skipped += 1;
      } else if (lead.erpSyncStatus === "PENDING") {
        erpStats.pending += 1;
      } else if (lead.erpSyncStatus === "FAILED") {
        erpStats.failed += 1;
        if (erpErrors.length < 30) {
          erpErrors.push({
            leadgenId: lead.leadgenId,
            name: lead.name ?? "Unnamed Lead",
            projectName,
            formName,
            attempts: lead.erpSyncAttempts,
            lastError: lead.erpLastError ?? "Unknown error",
            createdAt: (lead.metaCreatedTime ?? lead.createdAt).toISOString(),
          });
        }
      }
      if (lead.erpInDlq) erpStats.dlqCount += 1;

      // 6. CAPI Signal
      if (lead.status === "QUALIFIED" || lead.status === "CONVERTED") {
        capiStats.eligible += 1;
        if (lead.capiSyncStatus === "SYNCED") capiStats.synced += 1;
        else if (lead.capiSyncStatus === "FAILED") capiStats.failed += 1;
        else capiStats.pending += 1;

        const cc = capiCampaignMap.get(campaignName) ?? {
          campaignName,
          eligible: 0,
          synced: 0,
          pending: 0,
          failed: 0,
          eventsSent: 0,
        };
        cc.eligible += 1;
        if (lead.capiSyncStatus === "SYNCED") cc.synced += 1;
        else if (lead.capiSyncStatus === "FAILED") cc.failed += 1;
        else cc.pending += 1;
        cc.eventsSent += lead.capiEventsSent;
        capiCampaignMap.set(campaignName, cc);
      }
      capiStats.totalEventsSent += lead.capiEventsSent;

      // 7. Duplicate Contact Grouping
      const contactKey = lead.phone10Digit || lead.email;
      if (contactKey) {
        const eventDt = lead.metaCreatedTime ?? lead.createdAt;
        const dup = contactGroupMap.get(contactKey) ?? {
          contact: contactKey,
          names: new Set<string>(),
          projects: new Set<string>(),
          campaigns: new Set<string>(),
          count: 0,
          latestAt: eventDt,
        };
        dup.count += 1;
        if (lead.name) dup.names.add(lead.name);
        dup.projects.add(projectName);
        dup.campaigns.add(campaignName);
        if (eventDt > dup.latestAt) dup.latestAt = eventDt;
        contactGroupMap.set(contactKey, dup);
      }

      // 8. Hourly & Weekday Arrival (IST)
      const arrivalDate = lead.metaCreatedTime ?? lead.createdAt;
      const { hour, weekday } = getIstHourAndWeekday(arrivalDate);
      const hBucket = hourBuckets[hour];
      if (hBucket) {
        hBucket.total += 1;
        if (lead.status === "QUALIFIED") hBucket.qualified += 1;
        if (lead.status === "CONVERTED") hBucket.converted += 1;
      }
      const wBucket = weekdayMap.get(weekday as (typeof WEEKDAY_ORDER)[number]);
      if (wBucket) {
        wBucket.total += 1;
        if (lead.status === "QUALIFIED") wBucket.qualified += 1;
        if (lead.status === "CONVERTED") wBucket.converted += 1;
      }

      // 9. Date x Project Pivot + Domestic vs NRI
      const { dateKey, dateLabel } = getIstDateKeyAndLabel(arrivalDate);
      pivotProjectsSet.add(projectName);
      pivotColumnTotals[projectName] = (pivotColumnTotals[projectName] ?? 0) + 1;
      const pRow = pivotDateMap.get(dateKey) ?? {
        dateKey,
        dateLabel,
        counts: {},
        total: 0,
      };
      pRow.counts[projectName] = (pRow.counts[projectName] ?? 0) + 1;
      pRow.total += 1;
      pivotDateMap.set(dateKey, pRow);

      if (!lead.phone) {
        domesticVsNri.unknown += 1;
      } else if (lead.phone.startsWith("+91")) {
        domesticVsNri.india += 1;
      } else {
        domesticVsNri.international += 1;
      }
    }

    // Finalize percentages
    const projectSummary = Array.from(summaryMap.values())
      .map((r) => ({
        ...r,
        qualRatePct: r.total > 0 ? Math.round(((r.qualified + r.converted) / r.total) * 100) : 0,
        convRatePct: r.total > 0 ? Math.round((r.converted / r.total) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const projectFunnel = Array.from(projectFunnelMap.values()).sort(
      (a, b) => b.total - a.total
    );

    // Compute Conversion TAT from statusEvents
    const qualifiedMs: number[] = [];
    const convertedMs: number[] = [];
    const seenQual = new Set<string>();
    const seenConv = new Set<string>();
    for (const ev of statusEvents) {
      const lead = leadById.get(ev.leadId);
      if (!lead) continue;
      const payload = ev.payload as { newStatus?: string; status?: string } | null;
      const nextStatus = payload?.newStatus ?? payload?.status;
      const start = (lead.metaCreatedTime ?? lead.createdAt).getTime();
      const diffMs = Math.max(0, ev.createdAt.getTime() - start);
      if (nextStatus === "QUALIFIED" && !seenQual.has(ev.leadId)) {
        seenQual.add(ev.leadId);
        qualifiedMs.push(diffMs);
      } else if (nextStatus === "CONVERTED" && !seenConv.has(ev.leadId)) {
        seenConv.add(ev.leadId);
        convertedMs.push(diffMs);
      }
    }
    const avgHoursToQualify =
      qualifiedMs.length > 0
        ? Math.round((qualifiedMs.reduce((a, b) => a + b, 0) / qualifiedMs.length / 3_600_000) * 10) /
          10
        : null;
    const avgHoursToConvert =
      convertedMs.length > 0
        ? Math.round((convertedMs.reduce((a, b) => a + b, 0) / convertedMs.length / 3_600_000) * 10) /
          10
        : null;

    const budgetSlabs = Array.from(budgetMap.values())
      .map((r) => ({
        ...r,
        qualRatePct: r.total > 0 ? Math.round(((r.qualified + r.converted) / r.total) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const intentQuestions = Array.from(locationMap.values()).sort((a, b) => b.total - a.total);

    const creativePerformance = Array.from(creativeMap.values())
      .map((r) => ({
        ...r,
        qualRatePct: r.total > 0 ? Math.round(((r.qualified + r.converted) / r.total) * 100) : 0,
        disqRatePct: r.total > 0 ? Math.round((r.disqualified / r.total) * 100) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    const erpEligible = erpStats.total - erpStats.skipped;
    erpStats.successRatePct =
      erpEligible > 0 ? Math.round((erpStats.synced / erpEligible) * 100) : 0;
    erpStats.avgSyncSeconds =
      erpSyncLatencyCount > 0
        ? Math.round((erpSyncLatencySumSec / erpSyncLatencyCount) * 10) / 10
        : null;

    const mappedActiveForms = formMappings.filter(
      (m) =>
        m.erpEnabled &&
        Boolean(m.projectName?.trim() && m.erpSource?.trim() && m.erpSourceName?.trim())
    ).length;

    capiStats.signalRatePct =
      capiStats.eligible > 0 ? Math.round((capiStats.synced / capiStats.eligible) * 100) : 0;

    const duplicateContacts = Array.from(contactGroupMap.values())
      .filter((d) => d.count > 1)
      .map((d) => ({
        contact: d.contact,
        names: Array.from(d.names).join(", ") || "Unnamed",
        count: d.count,
        projects: Array.from(d.projects).join(", "),
        campaigns: Array.from(d.campaigns).join(", "),
        latestAt: d.latestAt.toISOString(),
      }))
      .sort((a, b) => b.count - a.count);

    const webhookSummary = {
      total: 0,
      processed: 0,
      queued: 0,
      rejected: 0,
      failed: 0,
      avgLatencyMs: null as number | null,
    };
    let latencyWeighted = 0;
    let latencyCount = 0;
    for (const row of webhookStats) {
      const c = row._count._all;
      webhookSummary.total += c;
      if (row.status === "PROCESSED") webhookSummary.processed = c;
      if (row.status === "QUEUED") webhookSummary.queued = c;
      if (row.status === "REJECTED") webhookSummary.rejected = c;
      if (row.status === "FAILED") webhookSummary.failed = c;
      if (row._avg.latencyMs !== null) {
        latencyWeighted += row._avg.latencyMs * c;
        latencyCount += c;
      }
    }
    webhookSummary.avgLatencyMs =
      latencyCount > 0 ? Math.round(latencyWeighted / latencyCount) : null;

    const weekdays = WEEKDAY_ORDER.map((day) => weekdayMap.get(day)!);
    const peakHour = [...hourBuckets].sort((a, b) => b.total - a.total)[0];
    const peakWeekday = [...weekdays].sort((a, b) => b.total - a.total)[0];

    // ------------------------------------------------------------------
    // Cross-Platform Qualification Comparison (Meta FB / IG + SEO + Google Ads + Meta Website)
    // ------------------------------------------------------------------
    type CompBucket = {
      platformKey: string;
      platformLabel: string;
      filterParam: string;
      total: number;
      inProcess: number;
      qualified: number;
      converted: number;
      disqualified: number;
      erpSynced: number;
      capiSynced: number;
    };

    const compMap = new Map<string, CompBucket>();
    const projectByPlatformMap = new Map<
      string,
      {
        key: string;
        projectName: string;
        platformKey: string;
        platformLabel: string;
        filterParam: string;
        total: number;
        inProcess: number;
        qualified: number;
        converted: number;
        disqualified: number;
      }
    >();

    const recordComparison = (item: {
      platformKey: string;
      platformLabel: string;
      filterParam: string;
      projectName: string;
      status: string;
      erpSynced: boolean;
      capiSynced: boolean;
    }) => {
      const bucket = compMap.get(item.platformKey) ?? {
        platformKey: item.platformKey,
        platformLabel: item.platformLabel,
        filterParam: item.filterParam,
        total: 0,
        inProcess: 0,
        qualified: 0,
        converted: 0,
        disqualified: 0,
        erpSynced: 0,
        capiSynced: 0,
      };
      bucket.total += 1;
      if (item.status === "RAW") bucket.inProcess += 1;
      else if (item.status === "QUALIFIED") bucket.qualified += 1;
      else if (item.status === "CONVERTED") bucket.converted += 1;
      else if (item.status === "DISQUALIFIED") bucket.disqualified += 1;
      if (item.erpSynced) bucket.erpSynced += 1;
      if (item.capiSynced) bucket.capiSynced += 1;
      compMap.set(item.platformKey, bucket);

      const ppKey = `${item.projectName}__${item.platformKey}`;
      const pp = projectByPlatformMap.get(ppKey) ?? {
        key: ppKey,
        projectName: item.projectName,
        platformKey: item.platformKey,
        platformLabel: item.platformLabel,
        filterParam: item.filterParam,
        total: 0,
        inProcess: 0,
        qualified: 0,
        converted: 0,
        disqualified: 0,
      };
      pp.total += 1;
      if (item.status === "RAW") pp.inProcess += 1;
      else if (item.status === "QUALIFIED") pp.qualified += 1;
      else if (item.status === "CONVERTED") pp.converted += 1;
      else if (item.status === "DISQUALIFIED") pp.disqualified += 1;
      projectByPlatformMap.set(ppKey, pp);
    };

    for (const l of leads) {
      const rawPlat = (l.platform ?? "").trim();
      const rawPlatLower = rawPlat.toLowerCase();
      if (rawPlat.startsWith("PROVIDER:")) {
        const pKey = rawPlat.slice(9);
        const display = formatProviderDisplayName(pKey, pKey);
        recordComparison({
          platformKey: rawPlat,
          platformLabel: `Provider — ${display}`,
          filterParam: rawPlat,
          projectName: getProjectForLead(l.formId, l.campaignName),
          status: l.status,
          erpSynced: l.erpSyncStatus === "SYNCED",
          capiSynced: false,
        });
        continue;
      }
      const platformKey =
        rawPlatLower === "fb" ? "META_FB" : rawPlatLower === "ig" ? "META_IG" : "META_OTHER";
      const platformLabel =
        rawPlatLower === "fb"
          ? "Meta — Facebook (FB Lead Ads)"
          : rawPlatLower === "ig"
            ? "Meta — Instagram (IG Lead Ads)"
            : "Meta — Lead Ads (Unspecified)";
      recordComparison({
        platformKey,
        platformLabel,
        filterParam: "META_LEAD_ADS",
        projectName: getProjectForLead(l.formId, l.campaignName),
        status: l.status,
        erpSynced: l.erpSyncStatus === "SYNCED",
        capiSynced: l.capiSyncStatus === "SYNCED",
      });
    }

    for (const w of websiteFiltered) {
      recordComparison({
        platformKey: w.platform,
        platformLabel:
          w.platform === "SEO"
            ? "SEO — Website"
            : w.platform === "GOOGLE_ADS"
              ? "Google Ads — Website"
              : "Meta — Website (UTM)",
        filterParam: w.platform,
        projectName: w.mappedProjectName,
        status: w.status,
        erpSynced: w.erpSyncStatus === "SYNCED",
        capiSynced: false,
      });
    }

    const compGrandTotal = leads.length + websiteFiltered.length;
    const platforms = Array.from(compMap.values())
      .map((b) => {
        const qualifiedTotal = b.qualified + b.converted;
        const decidedCount = qualifiedTotal + b.disqualified;
        return {
          ...b,
          qualifiedTotal,
          decidedCount,
          sharePct: compGrandTotal > 0 ? Math.round((b.total / compGrandTotal) * 100) : 0,
          qualifyRatePct: b.total > 0 ? Math.round((qualifiedTotal / b.total) * 100) : 0,
          decidedQualifyRatePct:
            decidedCount > 0 ? Math.round((qualifiedTotal / decidedCount) * 100) : 0,
          disqRatePct: b.total > 0 ? Math.round((b.disqualified / b.total) * 100) : 0,
          erpSyncRatePct: b.total > 0 ? Math.round((b.erpSynced / b.total) * 100) : 0,
        };
      })
      .sort((a, b) => b.total - a.total);

    const compQualifiedTotal = platforms.reduce((s, x) => s + x.qualified, 0);
    const compConvertedTotal = platforms.reduce((s, x) => s + x.converted, 0);
    const compDisqTotal = platforms.reduce((s, x) => s + x.disqualified, 0);
    const compInProcTotal = platforms.reduce((s, x) => s + x.inProcess, 0);
    const compDecidedAll = compQualifiedTotal + compConvertedTotal + compDisqTotal;

    const projectByPlatform = Array.from(projectByPlatformMap.values())
      .map((r) => {
        const qTot = r.qualified + r.converted;
        return {
          ...r,
          qualifiedTotal: qTot,
          qualifyRatePct: r.total > 0 ? Math.round((qTot / r.total) * 100) : 0,
        };
      })
      .sort((a, b) => b.total - a.total);

    return {
      availableProjects,
      platformComparison: {
        summary: {
          total: compGrandTotal,
          qualified: compQualifiedTotal,
          converted: compConvertedTotal,
          qualifiedTotal: compQualifiedTotal + compConvertedTotal,
          disqualified: compDisqTotal,
          inProcess: compInProcTotal,
          qualifyRatePct:
            compGrandTotal > 0
              ? Math.round(((compQualifiedTotal + compConvertedTotal) / compGrandTotal) * 100)
              : 0,
          decidedQualifyRatePct:
            compDecidedAll > 0
              ? Math.round(((compQualifiedTotal + compConvertedTotal) / compDecidedAll) * 100)
              : 0,
        },
        platforms,
        projectByPlatform,
        websiteWarning: websiteFetch.warning,
      },
      projectSummary,
      funnelTat: {
        ...stageCounts,
        totalValueInr,
        avgHoursToQualify,
        avgHoursToConvert,
        projectFunnel,
      },
      intentInsights: {
        budgetSlabs,
        intentQuestions,
      },
      creativePerformance,
      erpAudit: {
        ...erpStats,
        totalForms: formMappings.length,
        mappedActiveForms,
        unmappedForms: formMappings.length - mappedActiveForms,
        recentErrors: erpErrors,
      },
      capiReport: {
        ...capiStats,
        byCampaign: Array.from(capiCampaignMap.values()).sort(
          (a, b) => b.eligible - a.eligible
        ),
      },
      ingestionHealth: {
        duplicateContacts,
        duplicateLeadInstances: duplicateContacts.reduce((acc, d) => acc + d.count, 0),
        webhookSummary,
        latestRateLimit,
      },
      arrivalPattern: {
        byHour: hourBuckets,
        byWeekday: weekdays,
        peakHourLabel: peakHour && peakHour.total > 0 ? peakHour.label : "—",
        peakWeekdayLabel: peakWeekday && peakWeekday.total > 0 ? peakWeekday.weekday : "—",
      },
      pivotMatrix: {
        projects: Array.from(pivotProjectsSet).sort((a, b) => {
          if (a === "Unmapped Project") return 1;
          if (b === "Unmapped Project") return -1;
          return (pivotColumnTotals[b] ?? 0) - (pivotColumnTotals[a] ?? 0);
        }),
        rows: Array.from(pivotDateMap.values()).sort((a, b) =>
          b.dateKey.localeCompare(a.dateKey)
        ),
        columnTotals: pivotColumnTotals,
        grandTotal: leads.length,
      },
      domesticVsNri,
    };
    }, { force: forceRefresh });

    return NextResponse.json({ ...reportPayload, _cached: cached });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate reports";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
