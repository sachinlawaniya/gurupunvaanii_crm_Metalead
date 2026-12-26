import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { enqueueErpSync, type LeadIngestionJobData } from "@/lib/queues";
import { pingRedisOnce } from "@/lib/redis";
import { deliverErpSyncForLead } from "@/lib/erp-sync";
import { maybeAutoCrossPitchCrmLead } from "@/lib/auto-cross-pitch";
import { getPageOrUserToken, metaGraphFetch } from "@/lib/meta-client";
import {
  applyFormMappingAndNormalize,
  type DefaultMappingValues,
  type FieldMappingRules,
  type MetaFieldDataItem,
} from "@/lib/normalize";

interface MetaLeadDetailsResponse {
  id: string;
  created_time?: string;
  ad_id?: string;
  form_id?: string;
  platform?: string;
  field_data?: MetaFieldDataItem[];
}

interface MetaAdDetailsResponse {
  id: string;
  name?: string;
  adset?: { id: string; name?: string };
  campaign?: { id: string; name?: string };
}

export async function ingestSingleLead(
  input: LeadIngestionJobData & {
    prefetchedLead?: MetaLeadDetailsResponse;
    prefetchedAd?: {
      name?: string;
      adSetId?: string;
      adSetName?: string;
      campaignId?: string;
      campaignName?: string;
    };
    skipQueueDispatch?: boolean;
  }
): Promise<{ skipped?: boolean; leadId?: string; erpDispatched?: boolean }> {
  const {
    leadgen_id,
    page_id,
    form_id,
    ad_id,
    webhook_log_id,
    source = "WEBHOOK",
    prefetchedLead,
    prefetchedAd,
    skipQueueDispatch = false,
  } = input;

  // 1. Strict idempotency pre-check
  const existing = await prisma.lead.findUnique({
    where: { leadgenId: leadgen_id },
    select: { id: true },
  });

  if (existing) {
    logger.info({ leadgen_id, existingLeadId: existing.id }, "Duplicate leadgen_id skipped idempotently");
    if (webhook_log_id) {
      await prisma.webhookLog
        .update({
          where: { id: webhook_log_id },
          data: { status: "PROCESSED" },
        })
        .catch(() => {});
    }
    return { skipped: true, leadId: existing.id };
  }

  // 2. Fetch full lead details from Meta Graph API (unless already fetched by ad sweep)
  const token = await getPageOrUserToken(page_id);
  const leadDetails =
    prefetchedLead ??
    (await metaGraphFetch<MetaLeadDetailsResponse>(`/${leadgen_id}`, {
      accessToken: token,
      params: {
        fields: "created_time,ad_id,form_id,platform,field_data",
      },
      endpointLabel: "/{leadgen_id}",
    }));

  const resolvedFormId = leadDetails.form_id ?? form_id ?? null;
  const resolvedAdId = leadDetails.ad_id ?? ad_id ?? null;

  // 3. Optional non-blocking Ad/AdSet/Campaign metadata enrichment
  let adName: string | null = prefetchedAd?.name ?? null;
  let adSetId: string | null = prefetchedAd?.adSetId ?? null;
  let adSetName: string | null = prefetchedAd?.adSetName ?? null;
  let campaignId: string | null = prefetchedAd?.campaignId ?? null;
  let campaignName: string | null = prefetchedAd?.campaignName ?? null;

  if (resolvedAdId && !prefetchedAd) {
    try {
      const adDetails = await metaGraphFetch<MetaAdDetailsResponse>(`/${resolvedAdId}`, {
        accessToken: token,
        params: {
          fields: "id,name,adset{id,name},campaign{id,name}",
        },
        endpointLabel: "/{ad_id}",
      });
      adName = adDetails.name ?? null;
      adSetId = adDetails.adset?.id ?? null;
      adSetName = adDetails.adset?.name ?? null;
      campaignId = adDetails.campaign?.id ?? null;
      campaignName = adDetails.campaign?.name ?? null;
    } catch (err) {
      logger.warn({ err, resolvedAdId }, "Optional ad enrichment failed; continuing lead ingestion");
    }
  }

  // 4. Load Form Mapping rules & Page ownership & normalize fields
  const formMapping = resolvedFormId
    ? await prisma.metaFormMapping.findUnique({ where: { formId: resolvedFormId } })
    : null;
  const resolvedPageId = page_id ?? formMapping?.pageId ?? null;
  const pageOwner = resolvedPageId
    ? await prisma.metaPage.findUnique({
        where: { pageId: resolvedPageId },
        select: { connectionId: true },
      })
    : null;
  const ownerConnectionId = formMapping?.connectionId ?? pageOwner?.connectionId ?? null;

  const normalized = applyFormMappingAndNormalize(
    leadDetails.field_data ?? [],
    (formMapping?.fieldMapping as FieldMappingRules | null) ?? null,
    (formMapping?.defaultValues as DefaultMappingValues | null) ?? null
  );

  const env = getEnv();
  const hasValidErpMapping = Boolean(
    formMapping?.erpEnabled &&
      formMapping?.projectName?.trim() &&
      formMapping?.erpSource?.trim() &&
      formMapping?.erpSourceName?.trim()
  );
  const shouldSyncErp = env.ERP_SYNC_ENABLED && hasValidErpMapping;

  // 5. Transactional Outbox write: save Lead + LeadEvent + OutboxEvent atomically
  let createdLeadId: string;
  let outboxEventId: string | null = null;

  try {
    const txResult = await prisma.$transaction(async (tx) => {
      const lead = await tx.lead.create({
        data: {
          leadgenId: leadgen_id,
          pageId: resolvedPageId,
          formId: resolvedFormId,
          adId: resolvedAdId,
          adName,
          adSetId: adSetId ?? formMapping?.adSetId ?? null,
          adSetName: adSetName ?? formMapping?.adSetName ?? null,
          campaignId: campaignId ?? formMapping?.campaignId ?? null,
          campaignName: campaignName ?? formMapping?.campaignName ?? null,
          name: normalized.name,
          email: normalized.email,
          phone: normalized.phone,
          phone10Digit: normalized.phone10Digit,
          city: normalized.city,
          platform: leadDetails.platform?.toLowerCase() ?? null,
          source: normalized.source,
          customFields: normalized.customFields as Prisma.InputJsonValue,
          rawFieldData: (leadDetails.field_data ?? []) as unknown as Prisma.InputJsonValue,
          metaCreatedTime: leadDetails.created_time ? new Date(leadDetails.created_time) : null,
          status: "RAW",
          leadStage: "DRAFT",
          erpSyncStatus: shouldSyncErp ? "PENDING" : "SKIPPED",
          capiSyncStatus: "PENDING",
          connectionId: ownerConnectionId,
        },
      });

      await tx.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: "LEAD_INGESTED",
          source,
          payload: {
            leadgenId: leadgen_id,
            formId: resolvedFormId,
            adId: resolvedAdId,
            campaignId: lead.campaignId,
          },
        },
      });

      let outboxId: string | null = null;
      if (shouldSyncErp) {
        const outbox = await tx.outboxEvent.create({
          data: {
            aggregateId: lead.id,
            eventType: "DISPATCH_ERP_SYNC",
            payload: {
              leadId: lead.id,
              leadgenId: lead.leadgenId,
            },
          },
        });
        outboxId = outbox.id;
      }

      return { leadId: lead.id, outboxId };
    });

    createdLeadId = txResult.leadId;
    outboxEventId = txResult.outboxId;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      logger.info({ leadgen_id }, "Concurrent duplicate leadgen_id caught by unique index");
      return { skipped: true };
    }
    throw err;
  }

  // 6. Dispatch ERP sync via BullMQ when Redis is up, else deliver directly
  let erpDispatched = false;
  if (outboxEventId) {
    const redisUp = !skipQueueDispatch && (await pingRedisOnce());
    if (redisUp) {
      try {
        await enqueueErpSync({
          leadId: createdLeadId,
          leadgenId: leadgen_id,
          outboxEventId,
        });
        await prisma.outboxEvent.update({
          where: { id: outboxEventId },
          data: { status: "DISPATCHED", dispatchedAt: new Date() },
        });
        erpDispatched = true;
      } catch (err) {
        logger.warn({ err, outboxEventId }, "Redis enqueue failed; falling back to direct ERP delivery");
      }
    }

    if (!erpDispatched) {
      const directRes = await deliverErpSyncForLead({
        leadId: createdLeadId,
        source,
      });
      if (directRes.synced) {
        await prisma.outboxEvent.update({
          where: { id: outboxEventId },
          data: { status: "DISPATCHED", dispatchedAt: new Date() },
        });
        erpDispatched = true;
      }
    }
  }

  if (webhook_log_id) {
    await prisma.webhookLog
      .update({
        where: { id: webhook_log_id },
        data: { status: "PROCESSED" },
      })
      .catch(() => {});
  }

  await maybeAutoCrossPitchCrmLead(createdLeadId);

  logger.info({ leadId: createdLeadId, leadgen_id, outboxEventId, erpDispatched }, "Lead ingested and normalized");
  return { leadId: createdLeadId, erpDispatched };
}
