import { Worker, Job } from "bullmq";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { createRedisConnection } from "@/lib/redis";
import { QUEUE_NAMES, type LeadIngestionJobData } from "@/lib/queues";
import { ingestSingleLead } from "@/lib/ingest-lead";

export function startLeadIngestionWorker(): Worker<LeadIngestionJobData> {
  const worker = new Worker<LeadIngestionJobData>(
    QUEUE_NAMES.LEAD_INGESTION,
    async (job: Job<LeadIngestionJobData>) => ingestSingleLead(job.data),
    {
      connection: createRedisConnection(),
      concurrency: 10,
    }
  );

  worker.on("failed", async (job, err) => {
    logger.error(
      { jobId: job?.id, leadgenId: job?.data?.leadgen_id, err: err.message },
      "Lead ingestion job failed"
    );
    if (job?.data?.webhook_log_id) {
      await prisma.webhookLog
        .update({
          where: { id: job.data.webhook_log_id },
          data: { status: "FAILED", errorMessage: err.message },
        })
        .catch(() => {});
    }
  });

  return worker;
}
