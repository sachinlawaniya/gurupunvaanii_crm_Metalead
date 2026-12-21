import { Queue } from "bullmq";
import { getRedisConnection } from "./redis";

export const QUEUE_NAMES = {
  LEAD_INGESTION: "lead-ingestion",
  ERP_SYNC: "erp-sync",
  ERP_SYNC_DLQ: "erp-sync-dlq",
  CAPI_SYNC: "capi-sync",
  CAPI_SYNC_DLQ: "capi-sync-dlq",
  RECONCILIATION: "reconciliation",
} as const;

export interface LeadIngestionJobData {
  leadgen_id: string;
  page_id?: string;
  form_id?: string;
  ad_id?: string;
  adgroup_id?: string;
  created_time?: number;
  webhook_log_id?: string;
  source?: "WEBHOOK" | "RECONCILIATION" | "MANUAL";
}

export interface ErpSyncJobData {
  leadId: string;
  leadgenId: string;
  outboxEventId?: string;
  isManualRetry?: boolean;
}

export interface ErpDlqJobData {
  leadId: string;
  leadgenId: string;
  failedAt: string;
  attempts: number;
  lastError: string;
  payload?: unknown;
}

export interface CapiSyncJobData {
  leadId: string;
  leadgenId: string;
  status: "QUALIFIED" | "CONVERTED";
  outboxEventId?: string;
  isManualRetry?: boolean;
}

export interface CapiDlqJobData {
  leadId: string;
  leadgenId: string;
  status: "QUALIFIED" | "CONVERTED";
  failedAt: string;
  attempts: number;
  lastError: string;
}

export interface ReconciliationJobData {
  lookbackHours?: number;
  triggeredBy: "CRON" | "MANUAL";
}

const globalForQueues = globalThis as unknown as {
  queues?: {
    leadIngestion?: Queue<LeadIngestionJobData>;
    erpSync?: Queue<ErpSyncJobData>;
    erpDlq?: Queue<ErpDlqJobData>;
    capiSync?: Queue<CapiSyncJobData>;
    capiDlq?: Queue<CapiDlqJobData>;
    reconciliation?: Queue<ReconciliationJobData>;
  };
};

function ensureStore() {
  if (!globalForQueues.queues) {
    globalForQueues.queues = {};
  }
  return globalForQueues.queues;
}

export function getLeadIngestionQueue(): Queue<LeadIngestionJobData> {
  const store = ensureStore();
  if (!store.leadIngestion) {
    store.leadIngestion = new Queue<LeadIngestionJobData>(QUEUE_NAMES.LEAD_INGESTION, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    });
  }
  return store.leadIngestion;
}

export function getErpSyncQueue(): Queue<ErpSyncJobData> {
  const store = ensureStore();
  if (!store.erpSync) {
    store.erpSync = new Queue<ErpSyncJobData>(QUEUE_NAMES.ERP_SYNC, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    });
  }
  return store.erpSync;
}

export function getErpDlqQueue(): Queue<ErpDlqJobData> {
  const store = ensureStore();
  if (!store.erpDlq) {
    store.erpDlq = new Queue<ErpDlqJobData>(QUEUE_NAMES.ERP_SYNC_DLQ, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: false,
        removeOnFail: false,
      },
    });
  }
  return store.erpDlq;
}

export function getCapiSyncQueue(): Queue<CapiSyncJobData> {
  const store = ensureStore();
  if (!store.capiSync) {
    store.capiSync = new Queue<CapiSyncJobData>(QUEUE_NAMES.CAPI_SYNC, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    });
  }
  return store.capiSync;
}

export function getCapiDlqQueue(): Queue<CapiDlqJobData> {
  const store = ensureStore();
  if (!store.capiDlq) {
    store.capiDlq = new Queue<CapiDlqJobData>(QUEUE_NAMES.CAPI_SYNC_DLQ, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: false,
        removeOnFail: false,
      },
    });
  }
  return store.capiDlq;
}

export function getReconciliationQueue(): Queue<ReconciliationJobData> {
  const store = ensureStore();
  if (!store.reconciliation) {
    store.reconciliation = new Queue<ReconciliationJobData>(QUEUE_NAMES.RECONCILIATION, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 100 },
      },
    });
  }
  return store.reconciliation;
}

/**
 * Enqueues a lead ingestion job with BullMQ-level jobId deduplication by leadgen_id.
 */
export async function enqueueLeadIngestion(data: LeadIngestionJobData): Promise<void> {
  const queue = getLeadIngestionQueue();
  await queue.add("ingest-lead", data, {
    jobId: `leadgen_${data.leadgen_id}`,
  });
}

export async function enqueueErpSync(data: ErpSyncJobData): Promise<void> {
  const queue = getErpSyncQueue();
  const suffix = data.isManualRetry ? `retry_${Date.now()}` : "initial";
  await queue.add("sync-erp", data, {
    jobId: `erp_${data.leadgenId}_${suffix}`,
  });
}

export async function enqueueCapiSync(data: CapiSyncJobData): Promise<void> {
  const queue = getCapiSyncQueue();
  const suffix = data.isManualRetry ? `retry_${Date.now()}` : `${data.status}_${Date.now()}`;
  await queue.add("sync-capi", data, {
    jobId: `capi_${data.leadgenId}_${suffix}`,
  });
}
