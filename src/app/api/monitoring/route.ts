import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { pingRedisOnce } from "@/lib/redis";
import {
  getCapiDlqQueue,
  getCapiSyncQueue,
  getErpDlqQueue,
  getErpSyncQueue,
  getLeadIngestionQueue,
} from "@/lib/queues";

export async function GET() {
  const [webhookLogs, rateLimits, dlqLeads] = await Promise.all([
    prisma.webhookLog.findMany({
      orderBy: { receivedAt: "desc" },
      take: 50,
    }),
    prisma.metaRateLimitLog.findMany({
      orderBy: { recordedAt: "desc" },
      take: 30,
    }),
    prisma.lead.findMany({
      where: { OR: [{ erpInDlq: true }, { capiInDlq: true }] },
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: {
        id: true,
        leadgenId: true,
        name: true,
        email: true,
        phone: true,
        status: true,
        erpSyncStatus: true,
        erpInDlq: true,
        erpLastError: true,
        capiSyncStatus: true,
        capiInDlq: true,
        capiLastError: true,
        updatedAt: true,
      },
    }),
  ]);

  let queueStats: Record<string, unknown> = { available: false };
  const redisUp = await pingRedisOnce();
  if (redisUp) {
    try {
      const [ingestCounts, erpCounts, erpDlqCounts, capiCounts, capiDlqCounts] =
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
        erpSync: erpCounts,
        erpDlq: erpDlqCounts,
        capiSync: capiCounts,
        capiDlq: capiDlqCounts,
      };
    } catch {
      queueStats = { available: false };
    }
  }

  return NextResponse.json({
    webhookLogs,
    rateLimits,
    latestRateLimit: rateLimits[0] ?? null,
    dlqLeads,
    queueStats,
  });
}
