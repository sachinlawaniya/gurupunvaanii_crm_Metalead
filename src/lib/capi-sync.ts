import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { sha256Hex } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import { getCapiDlqQueue } from "@/lib/queues";
import { getActiveMetaUserToken, metaGraphFetch } from "@/lib/meta-client";

interface CapiResponse {
  events_received?: number;
  messages?: string[];
  fbtrace_id?: string;
}

export interface DeliverCapiInput {
  leadId: string;
  leadgenId: string;
  status: "QUALIFIED" | "CONVERTED";
  eventNameOverride?: string;
  attempt?: number;
  maxAttempts?: number;
  source?: "WORKER" | "DASHBOARD" | "ERP_WEBHOOK";
  enqueueDlqOnFinalFail?: boolean;
}

export async function deliverCapiEventForLead(
  input: DeliverCapiInput
): Promise<{ synced?: boolean; skipped?: boolean; eventsReceived?: number; error?: string }> {
  const {
    leadId,
    leadgenId,
    status,
    attempt = 1,
    maxAttempts = 1,
    source = "WORKER",
    enqueueDlqOnFinalFail = false,
  } = input;
  const env = getEnv();

  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) {
    logger.warn({ leadId, leadgenId }, "CAPI sync skipped: lead not found");
    return { skipped: true };
  }

  const formMapping = lead.formId
    ? await prisma.metaFormMapping.findUnique({ where: { formId: lead.formId } })
    : null;

  const envDataset =
    env.META_CAPI_DATASET_ID && !env.META_CAPI_DATASET_ID.includes("your_")
      ? env.META_CAPI_DATASET_ID
      : "";
  const datasetId = formMapping?.capiDatasetId || envDataset;

  if (!datasetId) {
    const errMsg =
      "META_CAPI_DATASET_ID is not configured in .env (or form mapping). Add your Meta Pixel / Dataset ID from Events Manager.";
    await prisma.lead.update({
      where: { id: lead.id },
      data: { capiSyncStatus: "FAILED", capiLastError: errMsg },
    });
    return { synced: false, error: errMsg };
  }

  const { token } = await getActiveMetaUserToken(lead.connectionId);
  const eventTimeUnix = Math.floor(Date.now() / 1000);
  const eventName =
    input.eventNameOverride?.trim() ||
    (status === "CONVERTED" ? "Purchase" : "QualifiedLead");

  const userData: Record<string, unknown> = {
    lead_id: lead.leadgenId,
  };
  if (lead.email) {
    userData.em = [sha256Hex(lead.email)];
  }
  if (lead.phone10Digit || lead.phone) {
    const rawPhone = (lead.phone ?? lead.phone10Digit ?? "").replace(/\D/g, "");
    if (rawPhone) userData.ph = [sha256Hex(rawPhone)];
  }

  const customData: Record<string, unknown> = {
    lead_event_source: "LeadFlow by Guru Punvaanii",
    event_source: "crm",
    crm_status: status,
    ...(lead.erpStatus ? { erp_status: lead.erpStatus } : {}),
  };
  if (status === "CONVERTED" && lead.conversionValue !== null && lead.conversionValue !== undefined) {
    customData.value = lead.conversionValue;
    customData.currency = lead.currency ?? "INR";
  }

  const capiBody: Record<string, unknown> = {
    data: [
      {
        event_name: eventName,
        event_time: eventTimeUnix,
        action_source: "system_generated",
        event_source: "crm",
        user_data: userData,
        custom_data: customData,
      },
    ],
  };

  if (env.META_CAPI_TEST_EVENT_CODE) {
    capiBody.test_event_code = env.META_CAPI_TEST_EVENT_CODE;
  }

  try {
    const response = await metaGraphFetch<CapiResponse>(`/${datasetId}/events`, {
      method: "POST",
      accessToken: token,
      body: capiBody,
      endpointLabel: "/{dataset_id}/events",
    });

    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: {
          capiSyncStatus: "SYNCED",
          capiInDlq: false,
          capiSyncAttempts: { increment: 1 },
          capiLastError: null,
          capiSyncedAt: new Date(),
          capiEventsSent: { increment: response.events_received ?? 1 },
        },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: "CAPI_SYNCED",
          source,
          payload: {
            datasetId,
            eventName,
            eventTime: eventTimeUnix,
            eventsReceived: response.events_received ?? 1,
            fbtraceId: response.fbtrace_id ?? null,
          },
        },
      }),
    ]);

    logger.info({ leadId: lead.id, leadgenId, eventName, datasetId }, "Meta CAPI CRM event delivered");
    return { synced: true, eventsReceived: response.events_received ?? 1 };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Unknown CAPI sync error";
    const isFinalAttempt = attempt >= maxAttempts;

    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: {
          capiSyncStatus: isFinalAttempt ? "FAILED" : "PENDING",
          capiInDlq: enqueueDlqOnFinalFail && isFinalAttempt,
          capiSyncAttempts: { increment: 1 },
          capiLastError: errorMsg,
        },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: enqueueDlqOnFinalFail && isFinalAttempt ? "CAPI_DLQ" : "CAPI_FAILED",
          source,
          errorMessage: errorMsg,
          payload: {
            datasetId,
            eventName,
            attempt,
          },
        },
      }),
    ]);

    if (enqueueDlqOnFinalFail && isFinalAttempt) {
      await getCapiDlqQueue().add("capi-dlq-item", {
        leadId: lead.id,
        leadgenId: lead.leadgenId,
        status,
        failedAt: new Date().toISOString(),
        attempts: attempt,
        lastError: errorMsg,
      });
      logger.error({ leadId: lead.id, leadgenId, errorMsg }, "CAPI sync moved to Dead Letter Queue");
    }

    throw err;
  }
}
