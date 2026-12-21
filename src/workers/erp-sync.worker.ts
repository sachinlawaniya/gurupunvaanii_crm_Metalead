import { Worker, Job } from "bullmq";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createRedisConnection } from "@/lib/redis";
import { QUEUE_NAMES, type ErpSyncJobData, getErpDlqQueue } from "@/lib/queues";

interface ErpSyncResponse {
  id?: string;
  lead_id?: string;
  erp_lead_id?: string;
  message?: string;
}

async function processErpSyncJob(job: Job<ErpSyncJobData>) {
  const { leadId, leadgenId } = job.data;
  const env = getEnv();

  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) {
    logger.warn({ leadId, leadgenId }, "ERP sync skipped: lead not found");
    return { skipped: true };
  }

  const formMapping = lead.formId
    ? await prisma.metaFormMapping.findUnique({ where: { formId: lead.formId } })
    : null;

  const endpoint = formMapping?.erpEndpointOverride || env.ERP_SYNC_ENDPOINT;

  if (!env.ERP_SYNC_ENABLED) {
    await prisma.leadEvent.create({
      data: {
        leadId: lead.id,
        eventType: "ERP_SYNC_SKIPPED",
        source: "WORKER",
        payload: { reason: "ERP_SYNC_ENABLED=false" },
      },
    });
    return { skipped: true };
  }

  if (!endpoint) {
    throw new Error("ERP_SYNC_ENDPOINT is not configured");
  }

  const erpPayload = {
    leadgen_id: lead.leadgenId,
    name: lead.name,
    email: lead.email,
    phone: lead.phone,
    phone_10_digit: lead.phone10Digit,
    city: lead.city,
    source: formMapping?.erpSource || lead.source,
    project_name: formMapping?.projectName ?? null,
    erp_source: formMapping?.erpSource ?? null,
    erp_source_name: formMapping?.erpSourceName ?? null,
    erp_source_description: formMapping?.erpSourceDescription ?? null,
    form_name: formMapping?.formName ?? null,
    custom_fields: lead.customFields ?? {},
    page_id: lead.pageId,
    form_id: lead.formId,
    ad_id: lead.adId,
    ad_name: lead.adName,
    adset_id: lead.adSetId,
    adset_name: lead.adSetName,
    campaign_id: lead.campaignId,
    campaign_name: lead.campaignName,
    meta_created_time: lead.metaCreatedTime?.toISOString() ?? null,
    parallel_dashboard_lead_id: lead.id,
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.ERP_SYNC_TIMEOUT_MS);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(env.ERP_API_KEY ? { Authorization: `Bearer ${env.ERP_API_KEY}` } : {}),
        "X-Idempotency-Key": lead.leadgenId,
      },
      body: JSON.stringify(erpPayload),
      signal: controller.signal,
    });

    const text = await res.text();
    let parsed: ErpSyncResponse = {};
    try {
      parsed = JSON.parse(text) as ErpSyncResponse;
    } catch {
      // Non-JSON response body handled gracefully
    }

    if (!res.ok) {
      throw new Error(`ERP HTTP ${res.status}: ${text.slice(0, 300)}`);
    }

    const erpLeadId = parsed.erp_lead_id ?? parsed.lead_id ?? parsed.id ?? lead.erpLeadId;

    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: {
          erpSyncStatus: "SYNCED",
          erpInDlq: false,
          erpLeadId: erpLeadId ?? null,
          erpSyncAttempts: { increment: 1 },
          erpLastError: null,
          erpSyncedAt: new Date(),
        },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: "ERP_SYNCED",
          source: "WORKER",
          payload: {
            erpLeadId: erpLeadId ?? null,
            attempt: job.attemptsMade + 1,
          },
        },
      }),
    ]);

    logger.info({ leadId: lead.id, leadgenId, erpLeadId }, "Lead synced to ERP");
    return { synced: true, erpLeadId };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Unknown ERP sync error";
    const maxAttempts = job.opts.attempts ?? 5;
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: {
          erpSyncStatus: isFinalAttempt ? "FAILED" : "PENDING",
          erpInDlq: isFinalAttempt,
          erpSyncAttempts: { increment: 1 },
          erpLastError: errorMsg,
        },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: isFinalAttempt ? "ERP_DLQ" : "ERP_FAILED",
          source: "WORKER",
          errorMessage: errorMsg,
          payload: {
            attempt: job.attemptsMade + 1,
            maxAttempts,
          },
        },
      }),
    ]);

    if (isFinalAttempt) {
      await getErpDlqQueue().add("erp-dlq-item", {
        leadId: lead.id,
        leadgenId: lead.leadgenId,
        failedAt: new Date().toISOString(),
        attempts: job.attemptsMade + 1,
        lastError: errorMsg,
        payload: erpPayload,
      });
      logger.error({ leadId: lead.id, leadgenId, errorMsg }, "ERP sync moved to Dead Letter Queue");
    }

    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export function startErpSyncWorker(): Worker<ErpSyncJobData> {
  const worker = new Worker<ErpSyncJobData>(QUEUE_NAMES.ERP_SYNC, processErpSyncJob, {
    connection: createRedisConnection(),
    concurrency: 5,
  });

  worker.on("failed", (job, err) => {
    logger.warn(
      { jobId: job?.id, leadgenId: job?.data?.leadgenId, attempt: job?.attemptsMade, err: err.message },
      "ERP sync attempt failed"
    );
  });

  return worker;
}
