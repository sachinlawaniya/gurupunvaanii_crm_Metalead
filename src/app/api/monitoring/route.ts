import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { pingRedisOnce } from "@/lib/redis";
import { getSessionConnectionId } from "@/lib/session";
import {
  getCapiDlqQueue,
  getCapiSyncQueue,
  getErpDlqQueue,
  getErpSyncQueue,
  getLeadIngestionQueue,
} from "@/lib/queues";

function maskName(name: string | null): string {
  if (!name) return "Lead";
  const parts = name.trim().split(/\s+/);
  return parts
    .map((p) => (p.length <= 1 ? p : `${p[0]}${"*".repeat(Math.min(4, p.length - 1))}`))
    .join(" ");
}

export async function GET() {
  const sessionConnectionId = await getSessionConnectionId();
  const leadScope = sessionConnectionId
    ? {
        OR: [
          { connectionId: sessionConnectionId },
          { platform: { startsWith: "PROVIDER:" } },
        ],
      }
    : undefined;

  const [
    webhookLogs,
    rateLimits,
    dlqLeads,
    failedLeads,
    recentEvents,
    lastLeadCreated,
    lastErpSynced,
    lastErpAttempt,
    lastCapiSynced,
    lastCapiAttempt,
    erpCounts,
    capiCounts,
  ] = await Promise.all([
    prisma.webhookLog.findMany({
      orderBy: { receivedAt: "desc" },
      take: 60,
    }),
    prisma.metaRateLimitLog.findMany({
      orderBy: { recordedAt: "desc" },
      take: 30,
    }),
    prisma.lead.findMany({
      where: {
        AND: [
          ...(leadScope ? [leadScope] : []),
          { OR: [{ erpInDlq: true }, { capiInDlq: true }] },
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: {
        id: true,
        leadgenId: true,
        name: true,
        campaignName: true,
        status: true,
        erpSyncStatus: true,
        erpInDlq: true,
        erpSyncAttempts: true,
        erpLastError: true,
        capiSyncStatus: true,
        capiInDlq: true,
        capiSyncAttempts: true,
        capiLastError: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.lead.findMany({
      where: {
        AND: [
          ...(leadScope ? [leadScope] : []),
          { OR: [{ erpSyncStatus: "FAILED" }, { capiSyncStatus: "FAILED" }] },
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: {
        id: true,
        leadgenId: true,
        name: true,
        campaignName: true,
        status: true,
        erpSyncStatus: true,
        erpInDlq: true,
        erpSyncAttempts: true,
        erpLastError: true,
        capiSyncStatus: true,
        capiInDlq: true,
        capiSyncAttempts: true,
        capiLastError: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.leadEvent.findMany({
      where: leadScope ? { lead: leadScope } : undefined,
      orderBy: { createdAt: "desc" },
      take: 80,
      select: {
        id: true,
        leadId: true,
        eventType: true,
        source: true,
        errorMessage: true,
        createdAt: true,
        lead: {
          select: {
            leadgenId: true,
            name: true,
            campaignName: true,
          },
        },
      },
    }),
    prisma.lead.findFirst({
      where: leadScope,
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    prisma.lead.findFirst({
      where: { ...(leadScope ?? {}), erpSyncStatus: "SYNCED" },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
    prisma.lead.findFirst({
      where: { ...(leadScope ?? {}), erpSyncStatus: { in: ["SYNCED", "FAILED", "PENDING"] } },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true, erpSyncStatus: true, erpLastError: true },
    }),
    prisma.lead.findFirst({
      where: { ...(leadScope ?? {}), capiSyncStatus: "SYNCED" },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
    prisma.lead.findFirst({
      where: { ...(leadScope ?? {}), capiSyncStatus: { in: ["SYNCED", "FAILED"] } },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true, capiSyncStatus: true, capiLastError: true },
    }),
    prisma.lead.groupBy({
      by: ["erpSyncStatus"],
      where: leadScope,
      _count: { _all: true },
    }),
    prisma.lead.groupBy({
      by: ["capiSyncStatus"],
      where: leadScope,
      _count: { _all: true },
    }),
  ]);

  let queueStats: Record<string, unknown> = { available: false };
  const redisUp = await pingRedisOnce();
  if (redisUp) {
    try {
      const [ingestCounts, erpCountsQ, erpDlqCounts, capiCountsQ, capiDlqCounts] =
        await Promise.all([
          getLeadIngestionQueue().getJobCounts(),
          getErpSyncQueue().getJobCounts(),
          getErpDlqQueue().getJobCounts(),
          getCapiSyncQueue().getJobCounts(),
          getCapiDlqQueue().getJobCounts(),
        ]);

      queueStats = {
        available: true,
        leadIngestion: ingestCounts,
        erpSync: erpCountsQ,
        erpDlq: erpDlqCounts,
        capiSync: capiCountsQ,
        capiDlq: capiDlqCounts,
      };
    } catch {
      queueStats = { available: false };
    }
  }

  const erpMap = Object.fromEntries(erpCounts.map((r) => [r.erpSyncStatus, r._count._all]));
  const capiMap = Object.fromEntries(capiCounts.map((r) => [r.capiSyncStatus, r._count._all]));

  const lastWebhook = webhookLogs[0] ?? null;

  const syncSummary = {
    metaIngestion: {
      lastAttemptAt: lastWebhook?.receivedAt.toISOString() ?? lastLeadCreated?.createdAt.toISOString() ?? null,
      lastSuccessAt:
        webhookLogs.find((w) => w.status === "PROCESSED" || w.status === "QUEUED")?.receivedAt.toISOString() ??
        lastLeadCreated?.createdAt.toISOString() ??
        null,
      lastStatus: lastWebhook?.status ?? (lastLeadCreated ? "SYNCED" : "IDLE"),
      lastError: lastWebhook?.errorMessage ?? null,
    },
    erpDelivery: {
      synced: erpMap.SYNCED ?? 0,
      failed: erpMap.FAILED ?? 0,
      pending: erpMap.PENDING ?? 0,
      skipped: erpMap.SKIPPED ?? 0,
      dlq: dlqLeads.filter((l) => l.erpInDlq).length,
      lastAttemptAt: lastErpAttempt?.updatedAt.toISOString() ?? null,
      lastSuccessAt: lastErpSynced?.updatedAt.toISOString() ?? null,
      lastStatus: lastErpAttempt?.erpSyncStatus ?? "IDLE",
      lastError: lastErpAttempt?.erpLastError ?? null,
    },
    capiFeedback: {
      synced: capiMap.SYNCED ?? 0,
      failed: capiMap.FAILED ?? 0,
      pending: capiMap.PENDING ?? 0,
      dlq: dlqLeads.filter((l) => l.capiInDlq).length,
      lastAttemptAt: lastCapiAttempt?.updatedAt.toISOString() ?? null,
      lastSuccessAt: lastCapiSynced?.updatedAt.toISOString() ?? null,
      lastStatus: lastCapiAttempt?.capiSyncStatus ?? "IDLE",
      lastError: lastCapiAttempt?.capiLastError ?? null,
    },
  };

  // Merge LeadEvents + WebhookLogs into chronological masked Audit Logs
  const auditLogs = [
    ...recentEvents.map((ev) => ({
      id: `ev_${ev.id}`,
      timestamp: ev.createdAt.toISOString(),
      actorOrService: ev.source,
      action: ev.eventType,
      outcome: ev.errorMessage ? "FAILED" : "SUCCESS",
      correlationId: ev.lead.leadgenId,
      subject: `${maskName(ev.lead.name)}${ev.lead.campaignName ? ` • ${ev.lead.campaignName}` : ""}`,
      detail: ev.errorMessage ?? "Completed",
    })),
    ...webhookLogs.slice(0, 30).map((w) => ({
      id: `wh_${w.id}`,
      timestamp: w.receivedAt.toISOString(),
      actorOrService: `${w.source}_WEBHOOK`,
      action: w.eventType,
      outcome: w.status,
      correlationId: w.leadgenId ?? w.pageId ?? w.id.slice(0, 10),
      subject: `HTTP ${w.httpStatus}${w.signatureValid ? " • HMAC OK" : " • HMAC INVALID"}`,
      detail: w.errorMessage ?? (w.latencyMs !== null ? `${w.latencyMs}ms` : "Accepted"),
    })),
  ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  // Error Queue deduplicated union of failedLeads and dlqLeads with masked PII
  const errorMap = new Map<string, (typeof dlqLeads)[number]>();
  for (const row of [...dlqLeads, ...failedLeads]) {
    if (!errorMap.has(row.id)) errorMap.set(row.id, row);
  }
  const errorQueue = Array.from(errorMap.values()).map((l) => ({
    ...l,
    name: maskName(l.name),
  }));

  return NextResponse.json({
    webhookLogs,
    rateLimits,
    latestRateLimit: rateLimits[0] ?? null,
    dlqLeads,
    errorQueue,
    syncSummary,
    auditLogs,
    queueStats,
  });
}
