import { Worker, Job } from "bullmq";
import { logger } from "@/lib/logger";
import { createRedisConnection } from "@/lib/redis";
import { QUEUE_NAMES, type ErpSyncJobData, getErpDlqQueue } from "@/lib/queues";
import { deliverErpSyncForLead } from "@/lib/erp-sync";

async function processErpSyncJob(job: Job<ErpSyncJobData>) {
  const { leadId, leadgenId } = job.data;
  const maxAttempts = job.opts.attempts ?? 5;
  const attempt = job.attemptsMade + 1;

  const result = await deliverErpSyncForLead({
    leadId,
    source: "WORKER",
    isWorkerRetry: true,
    attempt,
    maxAttempts,
  });

  if (result.skipped || result.synced) {
    return result;
  }

  if (attempt >= maxAttempts) {
    await getErpDlqQueue().add("erp-dlq-item", {
      leadId,
      leadgenId,
      failedAt: new Date().toISOString(),
      attempts: attempt,
      lastError: result.error ?? "ERP sync failed",
      payload: result.payloadSnapshot,
    });
    logger.error(
      { leadId, leadgenId, errorMsg: result.error },
      "ERP sync moved to Dead Letter Queue"
    );
  }

  throw new Error(result.error ?? "ERP sync failed");
}

export function startErpSyncWorker(): Worker<ErpSyncJobData> {
  const worker = new Worker<ErpSyncJobData>(QUEUE_NAMES.ERP_SYNC, processErpSyncJob, {
    connection: createRedisConnection(),
    concurrency: 5,
  });

  worker.on("failed", (job, err) => {
    logger.warn(
      {
        jobId: job?.id,
        leadgenId: job?.data?.leadgenId,
        attempt: job?.attemptsMade,
        err: err.message,
      },
      "ERP sync attempt failed"
    );
  });

  return worker;
}
