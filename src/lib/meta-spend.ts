import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getActiveMetaUserToken, metaGraphFetch } from "@/lib/meta-client";
import { getSessionConnectionId } from "@/lib/session";

interface AdAccountRow {
  id: string;
  account_id: string;
  name: string;
  account_status: number;
  currency?: string;
}

interface CampaignMetaRow {
  id: string;
  name: string;
  effective_status: string;
  objective?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  budget_remaining?: string;
}

interface InsightAction {
  action_type: string;
  value: string;
}

interface MetaInsightRow {
  date_start: string;
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  publisher_platform?: string;
  spend?: string;
  impressions?: string;
  reach?: string;
  clicks?: string;
  frequency?: string;
  actions?: InsightAction[];
}

function getIstYmd(offsetDays = 0): string {
  const dt = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dt);
}

function parseMetaBudget(raw?: string): number | null {
  if (!raw) return null;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num / 100 : null;
}

function extractMetaLeadActions(actions?: InsightAction[]): number {
  if (!actions || actions.length === 0) return 0;
  const leadAction =
    actions.find((a) => a.action_type === "lead") ??
    actions.find((a) => a.action_type === "onsite_conversion.lead_grouped");
  const val = Number(leadAction?.value ?? 0);
  return Number.isFinite(val) ? Math.round(val) : 0;
}

export async function syncMetaAdInsights(options?: {
  days?: number;
  connectionId?: string | null;
}) {
  const days = Math.min(90, Math.max(1, options?.days ?? 30));
  const sessionConnectionId =
    options?.connectionId !== undefined
      ? options.connectionId
      : await getSessionConnectionId();

  const { token } = await getActiveMetaUserToken(sessionConnectionId);

  const accountsRes = await metaGraphFetch<{ data?: AdAccountRow[] }>("/me/adaccounts", {
    accessToken: token,
    params: {
      fields: "id,account_id,name,account_status,currency",
      limit: 50,
    },
    endpointLabel: "/me/adaccounts",
  });

  const accounts = (accountsRes.data ?? []).filter((a) => a.account_status === 1);
  const since = getIstYmd(-(days - 1));
  const until = getIstYmd(0);
  const timeRangeJson = JSON.stringify({ since, until });

  let campaignRowsSynced = 0;
  let adRowsSynced = 0;
  let platformRowsSynced = 0;
  const errors: string[] = [];

  for (const acc of accounts) {
    const actId = acc.id.startsWith("act_") ? acc.id : `act_${acc.id}`;
    const currency = acc.currency ?? "INR";

    try {
      const [campsRes, campInsights, adInsights, platformInsights] = await Promise.all([
        metaGraphFetch<{ data?: CampaignMetaRow[] }>(`/${actId}/campaigns`, {
          accessToken: token,
          params: {
            fields:
              "id,name,effective_status,objective,daily_budget,lifetime_budget,budget_remaining",
            limit: 200,
          },
          endpointLabel: "/{ad_account_id}/campaigns",
        }),
        metaGraphFetch<{ data?: MetaInsightRow[] }>(`/${actId}/insights`, {
          accessToken: token,
          params: {
            level: "campaign",
            time_increment: 1,
            time_range: timeRangeJson,
            fields: "campaign_id,campaign_name,spend,impressions,reach,clicks,actions",
            limit: 2000,
          },
          endpointLabel: "/{ad_account_id}/insights?level=campaign",
        }),
        metaGraphFetch<{ data?: MetaInsightRow[] }>(`/${actId}/insights`, {
          accessToken: token,
          params: {
            level: "ad",
            time_increment: 1,
            time_range: timeRangeJson,
            fields:
              "campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,clicks,frequency,actions",
            limit: 2000,
          },
          endpointLabel: "/{ad_account_id}/insights?level=ad",
        }),
        metaGraphFetch<{ data?: MetaInsightRow[] }>(`/${actId}/insights`, {
          accessToken: token,
          params: {
            level: "campaign",
            breakdowns: "publisher_platform",
            time_increment: 1,
            time_range: timeRangeJson,
            fields: "campaign_id,campaign_name,spend,impressions,clicks,actions",
            limit: 2000,
          },
          endpointLabel: "/{ad_account_id}/insights?breakdown=platform",
        }),
      ]);

      const campMap = new Map<string, CampaignMetaRow>();
      for (const c of campsRes.data ?? []) {
        campMap.set(c.id, c);
      }

      const seenCampaignIds = new Set<string>();
      const rowsToInsert = new Map<string, Prisma.MetaAdInsightCreateManyInput>();
      const now = new Date();

      const addRow = (row: Prisma.MetaAdInsightCreateManyInput) => {
        const key = `${row.level}|${row.entityId}|${row.dateStart}|${row.publisherPlatform ?? "ALL"}`;
        rowsToInsert.set(key, row);
      };

      for (const row of campInsights.data ?? []) {
        if (!row.campaign_id) continue;
        seenCampaignIds.add(row.campaign_id);
        const metaCamp = campMap.get(row.campaign_id);
        campaignRowsSynced += 1;
        addRow({
          level: "CAMPAIGN",
          entityId: row.campaign_id,
          dateStart: row.date_start,
          publisherPlatform: "ALL",
          adAccountId: actId,
          adAccountName: acc.name,
          campaignId: row.campaign_id,
          campaignName: row.campaign_name ?? metaCamp?.name ?? row.campaign_id,
          campaignStatus: metaCamp?.effective_status ?? null,
          campaignObjective: metaCamp?.objective ?? null,
          campaignDailyBudget: parseMetaBudget(metaCamp?.daily_budget),
          campaignLifetimeBudget: parseMetaBudget(metaCamp?.lifetime_budget),
          campaignBudgetRemaining: parseMetaBudget(metaCamp?.budget_remaining),
          currency,
          spend: Number(row.spend ?? 0) || 0,
          impressions: Number(row.impressions ?? 0) || 0,
          reach: Number(row.reach ?? 0) || 0,
          clicks: Number(row.clicks ?? 0) || 0,
          metaLeads: extractMetaLeadActions(row.actions),
          syncedAt: now,
        });
      }

      for (const c of campsRes.data ?? []) {
        if (c.effective_status === "ACTIVE" && !seenCampaignIds.has(c.id)) {
          addRow({
            level: "CAMPAIGN",
            entityId: c.id,
            dateStart: until,
            publisherPlatform: "ALL",
            adAccountId: actId,
            adAccountName: acc.name,
            campaignId: c.id,
            campaignName: c.name,
            campaignStatus: c.effective_status,
            campaignObjective: c.objective ?? null,
            campaignDailyBudget: parseMetaBudget(c.daily_budget),
            campaignLifetimeBudget: parseMetaBudget(c.lifetime_budget),
            campaignBudgetRemaining: parseMetaBudget(c.budget_remaining),
            currency,
            spend: 0,
            impressions: 0,
            reach: 0,
            clicks: 0,
            metaLeads: 0,
            syncedAt: now,
          });
        }
      }

      for (const row of adInsights.data ?? []) {
        if (!row.ad_id) continue;
        const metaCamp = row.campaign_id ? campMap.get(row.campaign_id) : undefined;
        adRowsSynced += 1;
        addRow({
          level: "AD",
          entityId: row.ad_id,
          dateStart: row.date_start,
          publisherPlatform: "ALL",
          adAccountId: actId,
          adAccountName: acc.name,
          campaignId: row.campaign_id ?? null,
          campaignName: row.campaign_name ?? metaCamp?.name ?? null,
          campaignStatus: metaCamp?.effective_status ?? null,
          adSetId: row.adset_id ?? null,
          adSetName: row.adset_name ?? null,
          adId: row.ad_id,
          adName: row.ad_name ?? row.ad_id,
          currency,
          spend: Number(row.spend ?? 0) || 0,
          impressions: Number(row.impressions ?? 0) || 0,
          reach: Number(row.reach ?? 0) || 0,
          clicks: Number(row.clicks ?? 0) || 0,
          frequency: row.frequency ? Number(row.frequency) : null,
          metaLeads: extractMetaLeadActions(row.actions),
          syncedAt: now,
        });
      }

      for (const row of platformInsights.data ?? []) {
        if (!row.campaign_id || !row.publisher_platform) continue;
        const plat = row.publisher_platform.toLowerCase();
        platformRowsSynced += 1;
        addRow({
          level: "CAMPAIGN_PLATFORM",
          entityId: row.campaign_id,
          dateStart: row.date_start,
          publisherPlatform: plat,
          adAccountId: actId,
          adAccountName: acc.name,
          campaignId: row.campaign_id,
          campaignName: row.campaign_name ?? null,
          currency,
          spend: Number(row.spend ?? 0) || 0,
          impressions: Number(row.impressions ?? 0) || 0,
          clicks: Number(row.clicks ?? 0) || 0,
          metaLeads: extractMetaLeadActions(row.actions),
          syncedAt: now,
        });
      }

      const batch = Array.from(rowsToInsert.values());
      await prisma.$transaction([
        prisma.metaAdInsight.deleteMany({
          where: {
            adAccountId: actId,
            dateStart: { gte: since, lte: until },
          },
        }),
        ...(batch.length > 0
          ? [
              prisma.metaAdInsight.createMany({
                data: batch,
                skipDuplicates: true,
              }),
            ]
          : []),
      ]);
    } catch (err) {
      errors.push(`${acc.name} (${actId}): ${err instanceof Error ? err.message : "Failed"}`);
    }
  }

  return {
    adAccountsChecked: accounts.length,
    since,
    until,
    campaignRowsSynced,
    adRowsSynced,
    platformRowsSynced,
    errors,
    syncedAt: new Date().toISOString(),
  };
}
