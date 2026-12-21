import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { enqueueCapiSync, enqueueErpSync } from "@/lib/queues";
import { startLeadIngestionWorker } from "./lead-ingestion.worker";
import { startErpSyncWorker } from "./erp-sync.worker";
import { startCapiSyncWorker } from "./capi-sync.worker";
import {
  startReconciliationWorker,
  registerDailyReconciliationCron,
} from "./reconciliation.worker";

/**
 * Outbox sweeper: recovers any outbox events left PENDING (e.g. if Redis was transiently down).
 */
async function sweepPendingOutboxEvents() {
  const cutoff = new Date(Date.now() - 30_000);
  const pending = await prisma.outboxEvent.findMany({
    where: {
      status: "PENDING",
      createdAt: { lt: cutoff },
    },
    take: 50,
    orderBy: { createdAt: "asc" },
  });

  for (const evt of pending) {
    try {
      const payload = evt.payload as {
        leadId: string;
        leadgenId: string;
        status?: "QUALIFIED" | "CONVERTED";
      };
      if (evt.eventType === "DISPATCH_ERP_SYNC") {
        await enqueueErpSync({
          leadId: payload.leadId,
          leadgenId: payload.leadgenId,
          outboxEventId: evt.id,
        });
      } else if (evt.eventType === "DISPATCH_CAPI_SYNC" && payload.status) {
        await enqueueCapiSync({
          leadId: payload.leadId,
          leadgenId: payload.leadgenId,
          status: payload.status,
          outboxEventId: evt.id,
        });
      }
      await prisma.outboxEvent.update({
        where: { id: evt.id },
        data: { status: "DISPATCHED", dispatchedAt: new Date() },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Outbox sweep failed";
      await prisma.outboxEvent.update({
        where: { id: evt.id },
        data: {
          attempts: { increment: 1 },
          lastError: msg,
        },
      });
    }
  }
}

async function main() {
  logger.info("Starting Meta Ads Lead Background Workers...");

  const workers = [
    startLeadIngestionWorker(),
    startErpSyncWorker(),
    startCapiSyncWorker(),
    startReconciliationWorker(),
  ];

  await registerDailyReconciliationCron();

  const outboxTimer = setInterval(() => {
    void sweepPendingOutboxEvents().catch((err) => {
      logger.error({ err }, "Outbox sweeper error");
    });
  }, 60_000);

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down workers gracefully...");
    clearInterval(outboxTimer);
    await Promise.all(workers.map((w) => w.close()));
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  logger.fatal({ err }, "Worker process crashed on startup");
  process.exit(1);
});
