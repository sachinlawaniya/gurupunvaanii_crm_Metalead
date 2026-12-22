import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { enqueueLeadIngestion } from "@/lib/queues";
import { pingRedisOnce } from "@/lib/redis";
import { ingestSingleLead } from "@/lib/ingest-lead";
import { type MetaFieldDataItem } from "@/lib/normalize";
import {
  getActiveMetaUserToken,
  getPageOrUserToken,
  metaGraphFetch,
} from "@/lib/meta-client";

interface FormLeadsResponse {
  data?: Array<{
    id: string;
    created_time?: string;
    ad_id?: string;
    form_id?: string;
    platform?: string;
    field_data?: MetaFieldDataItem[];
  }>;
}

interface PageFormsResponse {
  data?: Array<{ id: string; name: string }>;
}

export interface ReconciliationSummary {
  lookbackHours: number;
  redisAvailable: boolean;
  formsScanned: number;
  leadsChecked: number;
  missingQueued: number;
  directSaved: number;
  skippedCooldown?: boolean;
  errors: string[];
}

export interface ReconciliationOptions {
  lookbackHours?: number;
  activeAdsOnly?: boolean;
  connectionId?: string | null;
}

const syncCooldownMap = new Map<string, number>();
const SYNC_COOLDOWN_MS = 60_000;

/**
 * Phase 6: Backfills any missed leads from the last 24-48 hours (or recent active ads)
 * by polling Graph API. Enqueues via BullMQ when Redis is available, or saves directly
 * via Outbox when Redis is offline.
 */
export async function runLeadReconciliation(
  input?: number | ReconciliationOptions
): Promise<ReconciliationSummary> {
  const opts: ReconciliationOptions =
    typeof input === "number" ? { lookbackHours: input } : (input ?? {});

  const hours = opts.lookbackHours ?? getEnv().RECONCILIATION_LOOKBACK_HOURS;
  const activeAdsOnly = opts.activeAdsOnly ?? false;
  const sinceUnix = Math.floor((Date.now() - hours * 60 * 60 * 1000) / 1000);
  const redisAvailable = await pingRedisOnce();

  const conn = await prisma.metaConnection.findFirst({
    where: {
      isActive: true,
      ...(opts.connectionId ? { id: opts.connectionId } : {}),
    },
    orderBy: { updatedAt: "desc" },
    select: { id: true, scopes: true },
  });

  const hasPagesManageAds = Boolean(conn?.scopes.includes("pages_manage_ads"));

  const mappings = await prisma.metaFormMapping.findMany({
    where: {
      isActive: true,
      ...(opts.connectionId ? { connectionId: opts.connectionId } : {}),
    },
    select: { formId: true, pageId: true },
  });

  const formTargets = new Map<string, string>();
  for (const m of mappings) {
    formTargets.set(m.formId, m.pageId);
  }

  const errors: string[] = [];

  if (hasPagesManageAds) {
    const subscribedPages = await prisma.metaPage.findMany({
      where: {
        webhookSubscribed: true,
        ...(opts.connectionId ? { connectionId: opts.connectionId } : {}),
      },
      select: { pageId: true },
    });

    for (const page of subscribedPages) {
      try {
        const token = await getPageOrUserToken(page.pageId);
        const formsRes = await metaGraphFetch<PageFormsResponse>(`/${page.pageId}/leadgen_forms`, {
          accessToken: token,
          params: { fields: "id,name", limit: 50 },
          endpointLabel: "/{page_id}/leadgen_forms",
        });
        for (const f of formsRes.data ?? []) {
          if (!formTargets.has(f.id)) {
            formTargets.set(f.id, page.pageId);
          }
        }
      } catch {
        // Fallback to Ad sweep below
      }
    }
  }

  let leadsChecked = 0;
  let missingQueued = 0;
  let directSaved = 0;
  const processedLeadIds = new Set<string>();

  async function handleMissingLead(params: {
    id: string;
    pageId?: string;
    formId?: string;
    adId?: string;
    createdTime?: string;
    platform?: string;
    fieldData?: MetaFieldDataItem[];
    prefetchedAd?: {
      name?: string;
      adSetId?: string;
      adSetName?: string;
      campaignId?: string;
      campaignName?: string;
    };
  }) {
    if (processedLeadIds.has(params.id)) return;
    processedLeadIds.add(params.id);

    if (redisAvailable) {
      await enqueueLeadIngestion({
        leadgen_id: params.id,
        page_id: params.pageId,
        form_id: params.formId,
        ad_id: params.adId,
        source: "RECONCILIATION",
      });
      missingQueued += 1;
    } else {
      const res = await ingestSingleLead({
        leadgen_id: params.id,
        page_id: params.pageId,
        form_id: params.formId,
        ad_id: params.adId,
        source: "RECONCILIATION",
        skipQueueDispatch: true,
        prefetchedAd: params.prefetchedAd,
        prefetchedLead: params.fieldData
          ? {
              id: params.id,
              created_time: params.createdTime,
              ad_id: params.adId,
              form_id: params.formId,
              platform: params.platform,
              field_data: params.fieldData,
            }
          : undefined,
      });
      if (!res.skipped && res.leadId) {
        directSaved += 1;
      }
    }
  }

  // 1. Direct /{form_id}/leads only when pages_manage_ads is granted
  if (hasPagesManageAds) {
    for (const [formId, pageId] of formTargets.entries()) {
      try {
        const token = await getPageOrUserToken(pageId);
        const filtering = JSON.stringify([
          { field: "time_created", operator: "GREATER_THAN", value: sinceUnix },
        ]);

        const res = await metaGraphFetch<FormLeadsResponse>(`/${formId}/leads`, {
          accessToken: token,
          params: {
            fields: "id,created_time,ad_id,form_id,platform",
            filtering,
            limit: 100,
          },
          endpointLabel: "/{form_id}/leads",
        });

        const remoteLeads = res.data ?? [];
        if (remoteLeads.length === 0) continue;

        leadsChecked += remoteLeads.length;
        const remoteIds = remoteLeads.map((l) => l.id);

        const existing = await prisma.lead.findMany({
          where: { leadgenId: { in: remoteIds } },
          select: { leadgenId: true },
        });
        const existingSet = new Set(existing.map((e) => e.leadgenId));

        for (const remote of remoteLeads) {
          if (!existingSet.has(remote.id)) {
            await handleMissingLead({
              id: remote.id,
              pageId,
              formId: remote.form_id ?? formId,
              adId: remote.ad_id,
            });
          }
        }
      } catch {
        // Fall back silently to Ad-level sweep below
      }
    }
  }

  // 2. Ad-level sweep via /{ad_account_id}/ads -> /{ad_id}/leads
  try {
    const { token: userToken } = await getActiveMetaUserToken(opts.connectionId);
    const adAccounts = await metaGraphFetch<{ data?: Array<{ id: string }> }>("/me/adaccounts", {
      accessToken: userToken,
      params: { fields: "id", limit: 25 },
      endpointLabel: "/me/adaccounts",
    });

    const filtering = JSON.stringify([
      { field: "time_created", operator: "GREATER_THAN", value: sinceUnix },
    ]);

    for (const acc of adAccounts.data ?? []) {
      const adsRes = await metaGraphFetch<{
        data?: Array<{
          id: string;
          name?: string;
          adset?: { id?: string; name?: string };
          campaign?: { id?: string; name?: string };
          creative?: { object_story_spec?: { page_id?: string } };
        }>;
      }>(`/${acc.id}/ads`, {
        accessToken: userToken,
        params: {
          fields: "id,name,adset{id,name},campaign{id,name},creative{object_story_spec}",
          ...(activeAdsOnly ? { effective_status: '["ACTIVE"]' } : {}),
          limit: activeAdsOnly ? 50 : 100,
        },
        endpointLabel: "/{ad_account_id}/ads",
      }).catch(() => ({ data: [] }));

      for (const ad of adsRes.data ?? []) {
        const leadsRes = await metaGraphFetch<FormLeadsResponse>(`/${ad.id}/leads`, {
          accessToken: userToken,
          params: {
            fields: "id,created_time,ad_id,form_id,platform,field_data",
            filtering,
            limit: 100,
          },
          endpointLabel: "/{ad_id}/leads",
        }).catch(() => ({ data: [] }));

        const remoteLeads = leadsRes.data ?? [];
        if (remoteLeads.length === 0) continue;

        leadsChecked += remoteLeads.length;
        const remoteIds = remoteLeads.map((l) => l.id);
        const existing = await prisma.lead.findMany({
          where: { leadgenId: { in: remoteIds } },
          select: { leadgenId: true },
        });
        const existingSet = new Set(existing.map((e) => e.leadgenId));

        for (const remote of remoteLeads) {
          if (!existingSet.has(remote.id)) {
            await handleMissingLead({
              id: remote.id,
              pageId: ad.creative?.object_story_spec?.page_id,
              formId: remote.form_id,
              adId: remote.ad_id ?? ad.id,
              createdTime: remote.created_time,
              platform: remote.platform,
              fieldData: remote.field_data,
              prefetchedAd: {
                name: ad.name,
                adSetId: ad.adset?.id,
                adSetName: ad.adset?.name,
                campaignId: ad.campaign?.id,
                campaignName: ad.campaign?.name,
              },
            });
          }
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Ad-level reconciliation failed";
    errors.push(`Ad sweep: ${msg}`);
  }

  const summary: ReconciliationSummary = {
    lookbackHours: hours,
    redisAvailable,
    formsScanned: formTargets.size,
    leadsChecked,
    missingQueued,
    directSaved,
    errors,
  };

  logger.info(summary, "Lead reconciliation sweep completed");
  return summary;
}

/**
 * Fast, rate-limit-safe sync for recent leads from ACTIVE ads (last 12 hours),
 * throttled to at most once every 60 seconds per connection.
 */
export async function syncRecentActiveLeads(
  connectionId?: string | null,
  force = false
): Promise<ReconciliationSummary> {
  const key = connectionId ?? "global";
  const lastRun = syncCooldownMap.get(key) ?? 0;
  if (!force && Date.now() - lastRun < SYNC_COOLDOWN_MS) {
    return {
      lookbackHours: 12,
      redisAvailable: false,
      formsScanned: 0,
      leadsChecked: 0,
      missingQueued: 0,
      directSaved: 0,
      skippedCooldown: true,
      errors: [],
    };
  }

  syncCooldownMap.set(key, Date.now());
  return runLeadReconciliation({
    lookbackHours: 12,
    activeAdsOnly: true,
    connectionId,
  });
}
