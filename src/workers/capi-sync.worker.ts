import { Worker, Job } from "bullmq";
import { logger } from "@/lib/logger";
import { createRedisConnection } from "@/lib/redis";
import { QUEUE_NAMES, type CapiSyncJobData } from "@/lib/queues";
import { deliverCapiEventForLead } from "@/lib/capi-sync";

export function startCapiSyncWorker(): Worker<CapiSyncJobData> {
  const worker = new Worker<CapiSyncJobData>(
    QUEUE_NAMES.CAPI_SYNC,
    async (job: Job<CapiSyncJobData>) => {
      const result = await deliverCapiEventForLead({
        leadId: job.data.leadId,
        leadgenId: job.data.leadgenId,
        status: job.data.status,
        attempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 5,
        source: "WORKER",
        enqueueDlqOnFinalFail: true,
      });
      if (result.error) {
        throw new Error(result.error);
      }
      return result;
    },
    {
      connection: createRedisConnection(),
      concurrency: 5,
    }
  );

  worker.on("failed", (job, err) => {
    logger.warn(
      { jobId: job?.id, leadgenId: job?.data?.leadgenId, attempt: job?.attemptsMade, err: err.message },
      "Meta CAPI sync attempt failed"
    );
  });

  return worker;
}
