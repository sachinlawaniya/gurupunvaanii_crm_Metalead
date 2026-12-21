import { Worker, Job } from "bullmq";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createRedisConnection } from "@/lib/redis";
import {
  QUEUE_NAMES,
  type ReconciliationJobData,
  getReconciliationQueue,
} from "@/lib/queues";
import { runLeadReconciliation } from "@/lib/reconciliation";

export function startReconciliationWorker(): Worker<ReconciliationJobData> {
  const worker = new Worker<ReconciliationJobData>(
    QUEUE_NAMES.RECONCILIATION,
    async (job: Job<ReconciliationJobData>) => {
      return runLeadReconciliation(job.data.lookbackHours);
    },
    {
      connection: createRedisConnection(),
      concurrency: 1,
    }
  );

  worker.on("failed", (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, "Reconciliation job failed");
  });

  return worker;
}

export async function registerDailyReconciliationCron(): Promise<void> {
  const env = getEnv();
  const queue = getReconciliationQueue();
  await queue.upsertJobScheduler(
    "daily-lead-reconciliation",
    { pattern: env.RECONCILIATION_CRON },
    {
      name: "daily-reconciliation",
      data: {
        lookbackHours: env.RECONCILIATION_LOOKBACK_HOURS,
        triggeredBy: "CRON",
      },
    }
  );
  logger.info({ cron: env.RECONCILIATION_CRON }, "Registered daily lead reconciliation cron");
}
