import { prisma } from "@/lib/db";
import { getActiveMetaUserToken, metaGraphFetch } from "@/lib/meta-client";
import {
  fetchAllWebsiteLeadsSafe,
  overlayErpStatusOnWebsiteLeads,
} from "@/lib/website-mysql";

interface RawAdAccount {
  id: string;
  account_id: string;
  name: string;
  account_status: number;
  currency?: string;
}

interface RawCampaign {
  id: string;
  name: string;
  status?: string;
  effective_status: string;
  objective?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  budget_remaining?: string;
  created_time?: string;
}

interface RawGeoPlace {
  key?: string;
  name?: string;
  radius?: number;
  distance_unit?: string;
  country?: string;
}

interface RawGeoCity {
  key?: string;
  name?: string;
  region?: string;
  radius?: number;
  distance_unit?: string;
}

interface RawGeoCustomLoc {
  name?: string;
  address_string?: string;
  latitude?: number;
  longitude?: number;
  radius?: number;
  distance_unit?: string;
}

interface RawTargeting {
  age_min?: number;
  age_max?: number;
  genders?: number[];
  publisher_platforms?: string[];
  facebook_positions?: string[];
  instagram_positions?: string[];
  whatsapp_positions?: string[];
  device_platforms?: string[];
  targeting_automation?: { advantage_audience?: number };
  geo_locations?: {
    places?: RawGeoPlace[];
    cities?: RawGeoCity[];
    custom_locations?: RawGeoCustomLoc[];
    regions?: Array<{ key?: string; name?: string }>;
    countries?: string[];
    zips?: Array<{ key?: string; name?: string }>;
  };
  flexible_spec?: Array<{
    interests?: Array<{ id?: string; name?: string }>;
    behaviors?: Array<{ id?: string; name?: string }>;
  }>;
  custom_audiences?: Array<{ id?: string; name?: string }>;
}

interface RawAdSet {
  id: string;
  name: string;
  campaign_id: string;
  effective_status: string;
  optimization_goal?: string;
  daily_budget?: string;
  lifetime_budget?: string;
  targeting?: RawTargeting;
}

interface RawAd {
  id: string;
  name: string;
  campaign_id: string;
  adset_id: string;
  effective_status: string;
  creative?: {
    id?: string;
    name?: string;
    title?: string;
    body?: string;
    thumbnail_url?: string;
    image_url?: string;
    call_to_action_type?: string;
  };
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
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round((n / 100) * 100) / 100 : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function parseTargetingSummary(t?: RawTargeting) {
  const ageMin = typeof t?.age_min === "number" ? t.age_min : null;
  const ageMax = typeof t?.age_max === "number" ? t.age_max : null;
  const ageLabel =
    ageMin !== null && ageMax !== null
      ? `${ageMin} – ${ageMax}`
      : ageMin !== null
        ? `${ageMin}+`
        : "Auto";

  const genders = t?.genders ?? [];
  const genderLabel =
    genders.length === 1
      ? genders[0] === 1
        ? "Men"
        : genders[0] === 2
          ? "Women"
          : "All"
      : "All Genders";

  const areas: Array<{
    name: string;
    detail: string;
    kind: "Area / Place" | "City" | "Pin Drop" | "Region" | "Country";
  }> = [];

  for (const p of t?.geo_locations?.places ?? []) {
    if (!p.name) continue;
    const r = p.radius ? ` (+${p.radius}${p.distance_unit === "mile" ? "mi" : "km"})` : "";
    areas.push({ name: p.name, detail: `${p.name}${r}`, kind: "Area / Place" });
  }
  for (const c of t?.geo_locations?.cities ?? []) {
    if (!c.name) continue;
    const r = c.radius ? ` (+${c.radius}${c.distance_unit === "mile" ? "mi" : "km"})` : "";
    areas.push({
      name: c.name,
      detail: `${c.name}${c.region ? `, ${c.region}` : ""}${r}`,
      kind: "City",
    });
  }
  for (const cl of t?.geo_locations?.custom_locations ?? []) {
    const label =
      cl.name?.trim() ||
      cl.address_string?.trim() ||
      (cl.latitude && cl.longitude
        ? `Pin ${cl.latitude.toFixed(3)}, ${cl.longitude.toFixed(3)}`
        : "");
    if (!label) continue;
    const r = cl.radius ? ` (+${cl.radius}${cl.distance_unit === "mile" ? "mi" : "km"})` : "";
    areas.push({ name: label, detail: `${label}${r}`, kind: "Pin Drop" });
  }
  for (const rg of t?.geo_locations?.regions ?? []) {
    if (!rg.name) continue;
    areas.push({ name: rg.name, detail: rg.name, kind: "Region" });
  }
  if (areas.length === 0) {
    for (const ct of t?.geo_locations?.countries ?? []) {
      areas.push({ name: ct, detail: `Country: ${ct}`, kind: "Country" });
    }
  }

  const interests: string[] = [];
  for (const spec of t?.flexible_spec ?? []) {
    for (const intr of spec.interests ?? []) {
      if (intr.name) interests.push(intr.name);
    }
    for (const beh of spec.behaviors ?? []) {
      if (beh.name) interests.push(beh.name);
    }
  }
  for (const ca of t?.custom_audiences ?? []) {
    if (ca.name) interests.push(`Audience: ${ca.name}`);
  }

  const publisherPlatforms = t?.publisher_platforms?.length
    ? t.publisher_platforms
    : ["advantage_placements"];

  const placements: string[] = [];
  for (const pos of t?.facebook_positions ?? []) placements.push(`FB ${pos}`);
  for (const pos of t?.instagram_positions ?? []) placements.push(`IG ${pos}`);
  for (const pos of t?.whatsapp_positions ?? []) placements.push(`WA ${pos}`);

  return {
    ageMin,
    ageMax,
    ageLabel,
    genderLabel,
    advantageAudience: t?.targeting_automation?.advantage_audience === 1,
    areas,
    interests: Array.from(new Set(interests)),
    publisherPlatforms,
    placements: Array.from(new Set(placements)),
    devices: t?.device_platforms ?? ["all"],
  };
}

export function classifyCampaignType(
  name: string,
  objective?: string | null
): "BOOSTED" | "LEAD_AD" {
  const obj = (objective ?? "").toUpperCase();
  const boostObjectives = new Set([
    "POST_ENGAGEMENT",
    "OUTCOME_ENGAGEMENT",
    "OUTCOME_AWARENESS",
    "REACH",
    "VIDEO_VIEWS",
    "PAGE_LIKES",
    "EVENT_RESPONSES",
    "OUTCOME_TRAFFIC",
    "LINK_CLICKS",
    "BRAND_AWARENESS",
  ]);
  if (/^(instagram post:|boosted post:|boosted reel:|post:)/i.test(name.trim())) {
    return "BOOSTED";
  }
  if (boostObjectives.has(obj)) {
    return "BOOSTED";
  }
  return "LEAD_AD";
}

export function evaluateCampaignOptimization(input: {
  campaignType: "BOOSTED" | "LEAD_AD";
  effectiveStatus: string;
  spend: number;
  impressions: number;
  clicks: number;
  frequency: number;
  totalLeads: number;
  qualifiedTotal: number;
  disqualified: number;
  avgAccountCpl: number | null;
}) {
  const ctr = input.impressions > 0 ? round2((input.clicks / input.impressions) * 100) : 0;
  const cpl = input.totalLeads > 0 ? Math.round(input.spend / input.totalLeads) : null;

  if (input.effectiveStatus !== "ACTIVE" && input.spend <= 0) {
    return {
      status: "PAUSED_OR_IDLE" as const,
      label: input.effectiveStatus === "PAUSED" ? "Paused" : "No Recent Spend",
      reasons: ["Campaign is currently paused or has ₹0 spend in selected window."],
      suggestedAction: "Review targeting & creatives before re-activating",
      ctr,
      cpl,
    };
  }

  if (input.spend <= 0 && input.totalLeads === 0) {
    return {
      status: "PAUSED_OR_IDLE" as const,
      label: "Active • Learning (₹0 Spend)",
      reasons: ["Recently launched or no spend recorded yet — sync spend insights."],
      suggestedAction: "Wait for spend/delivery or click Sync Live Spend",
      ctr,
      cpl,
    };
  }

  const reasons: string[] = [];
  const actions: string[] = [];

  if (input.campaignType === "BOOSTED") {
    if (input.frequency >= 3.0) {
      reasons.push(`High Frequency (${input.frequency.toFixed(1)}x) — audience saturation`);
      actions.push("Rotate boosted post/reel or widen location radius");
    }
    if (input.impressions >= 2000 && ctr < 0.6) {
      reasons.push(`Low CTR (${ctr}%) — weak engagement hook`);
      actions.push("Boost a higher-performing reel or refresh cover/caption");
    }

    if (reasons.length > 0) {
      return {
        status: "NEEDS_OPTIMIZATION" as const,
        label: "Needs Optimization",
        reasons,
        suggestedAction: actions[0] ?? "Refresh boosted creative or adjust audience",
        ctr,
        cpl,
      };
    }

    const boostPositives: string[] = [];
    if (input.impressions > 0) {
      boostPositives.push(`${input.impressions.toLocaleString("en-IN")} impressions`);
    }
    if (input.clicks > 0) boostPositives.push(`${input.clicks} clicks`);
    if (ctr > 0) boostPositives.push(`CTR ${ctr}%`);
    return {
      status: "HEALTHY" as const,
      label: "Healthy Boost — Good Engagement",
      reasons:
        boostPositives.length > 0
          ? boostPositives
          : ["Boosted post delivering within healthy range"],
      suggestedAction: "Keep boosting or promote top post into a Lead Ad",
      ctr,
      cpl,
    };
  }

  if (input.spend >= 1200 && input.totalLeads === 0) {
    reasons.push(`Spent ₹${Math.round(input.spend).toLocaleString("en-IN")} with 0 leads`);
    actions.push("Pause or change creative + Lead Form hook");
  }
  if (input.frequency >= 2.8) {
    reasons.push(`High Frequency (${input.frequency.toFixed(1)}x) — ad fatigue`);
    actions.push("Add fresh creatives or widen geo radius");
  }
  if (input.impressions >= 1500 && ctr < 0.75) {
    reasons.push(`Low CTR (${ctr}%) — weak thumb-stop`);
    actions.push("Test stronger headline/thumbnail video");
  }
  if (
    cpl !== null &&
    ((input.avgAccountCpl !== null && cpl > input.avgAccountCpl * 1.45 && cpl > 600) ||
      cpl > 1200)
  ) {
    reasons.push(`High CPL (₹${cpl.toLocaleString("en-IN")})`);
    actions.push("Tighten underperforming placements/age or split adsets");
  }
  const decided = input.qualifiedTotal + input.disqualified;
  if (decided >= 4 && input.disqualified > input.qualifiedTotal * 1.5) {
    reasons.push(
      `Low Lead Quality (${input.disqualified} Not Qualified vs ${input.qualifiedTotal} Qualified)`
    );
    actions.push("Add budget/location intent question in Meta Lead Form");
  }

  if (reasons.length > 0) {
    return {
      status: "NEEDS_OPTIMIZATION" as const,
      label: "Needs Optimization",
      reasons,
      suggestedAction: actions[0] ?? "Review targeting, creative & CPL",
      ctr,
      cpl,
    };
  }

  const positive: string[] = [];
  if (cpl !== null) positive.push(`Efficient CPL ₹${cpl.toLocaleString("en-IN")}`);
  if (ctr >= 0.75) positive.push(`CTR ${ctr}%`);
  if (input.qualifiedTotal > 0) positive.push(`${input.qualifiedTotal} Qualified leads`);
  if (positive.length === 0) positive.push("Delivery metrics are within healthy range");

  return {
    status: "HEALTHY" as const,
    label: "Healthy — No Optimization Needed",
    reasons: positive,
    suggestedAction:
      input.qualifiedTotal >= 2 && cpl !== null && cpl <= 600
        ? "Scale daily budget gradually (+15–20%)"
        : "Keep running & monitor weekly",
    ctr,
    cpl,
  };
}

export async function buildMetaCampaignAudit(options: {
  days?: number;
  statusFilter?: string;
  adAccountFilter?: string;
  connectionId: string | null;
}) {
  const days = Math.min(90, Math.max(1, options.days ?? 30));
  const statusFilter = (options.statusFilter ?? "ALL").toUpperCase();
  const adAccountFilter = options.adAccountFilter?.trim() ?? "";

  const { token } = await getActiveMetaUserToken(options.connectionId);

  const sinceYmd = getIstYmd(-(days - 1));
  const untilYmd = getIstYmd(0);
  const sinceDate = new Date(`${sinceYmd}T00:00:00+05:30`);
  const untilDate = new Date(`${untilYmd}T23:59:59.999+05:30`);

  const [accountsRes, insights, crmLeads, websiteRaw] = await Promise.all([
    metaGraphFetch<{ data?: RawAdAccount[] }>("/me/adaccounts", {
      accessToken: token,
      params: {
        fields: "id,account_id,name,account_status,currency",
        limit: 50,
      },
      endpointLabel: "/me/adaccounts",
    }),
    prisma.metaAdInsight.findMany({
      where: {
        dateStart: { gte: sinceYmd, lte: untilYmd },
        ...(adAccountFilter ? { adAccountId: adAccountFilter } : {}),
      },
    }),
    prisma.lead.findMany({
      where: {
        ...(options.connectionId ? { connectionId: options.connectionId } : {}),
        OR: [
          { metaCreatedTime: { gte: sinceDate, lte: untilDate } },
          { metaCreatedTime: null, createdAt: { gte: sinceDate, lte: untilDate } },
        ],
      },
      select: {
        id: true,
        campaignId: true,
        campaignName: true,
        adId: true,
        platform: true,
        status: true,
      },
    }),
    fetchAllWebsiteLeadsSafe(),
  ]);

  const websiteWithErp = await overlayErpStatusOnWebsiteLeads(websiteRaw.leads);
  const activeAccounts = (accountsRes.data ?? []).filter((a) => a.account_status === 1);
  const targetAccounts = adAccountFilter
    ? activeAccounts.filter(
        (a) => a.id === adAccountFilter || `act_${a.account_id}` === adAccountFilter
      )
    : activeAccounts;

  const campaignsRaw: Array<RawCampaign & { adAccountId: string; adAccountName: string }> = [];
  const adSetsRaw: Array<RawAdSet & { adAccountId: string; adAccountName: string }> = [];
  const adsRaw: Array<RawAd & { adAccountId: string; adAccountName: string }> = [];
  const accountErrors: string[] = [];

  await Promise.all(
    targetAccounts.map(async (acc) => {
      const actId = acc.id.startsWith("act_") ? acc.id : `act_${acc.id}`;
      try {
        const [campsRes, adsetsRes, adsRes] = await Promise.all([
          metaGraphFetch<{ data?: RawCampaign[] }>(`/${actId}/campaigns`, {
            accessToken: token,
            params: {
              fields:
                "id,name,status,effective_status,objective,daily_budget,lifetime_budget,budget_remaining,created_time",
              limit: 150,
            },
            endpointLabel: "/{ad_account_id}/campaigns",
          }),
          metaGraphFetch<{ data?: RawAdSet[] }>(`/${actId}/adsets`, {
            accessToken: token,
            params: {
              fields:
                "id,name,campaign_id,effective_status,optimization_goal,daily_budget,lifetime_budget,targeting",
              limit: 200,
            },
            endpointLabel: "/{ad_account_id}/adsets",
          }),
          metaGraphFetch<{ data?: RawAd[] }>(`/${actId}/ads`, {
            accessToken: token,
            params: {
              fields:
                "id,name,campaign_id,adset_id,effective_status,creative{id,name,title,body,thumbnail_url,image_url,call_to_action_type}",
              limit: 200,
            },
            endpointLabel: "/{ad_account_id}/ads",
          }),
        ]);

        for (const c of campsRes.data ?? []) {
          campaignsRaw.push({ ...c, adAccountId: actId, adAccountName: acc.name });
        }
        for (const s of adsetsRes.data ?? []) {
          adSetsRaw.push({ ...s, adAccountId: actId, adAccountName: acc.name });
        }
        for (const ad of adsRes.data ?? []) {
          adsRaw.push({ ...ad, adAccountId: actId, adAccountName: acc.name });
        }
      } catch (err) {
        accountErrors.push(
          `${acc.name}: ${err instanceof Error ? err.message : "Failed to fetch Meta Ads"}`
        );
      }
    })
  );

  const campSpendMap = new Map<
    string,
    {
      spend: number;
      impressions: number;
      reach: number;
      clicks: number;
      metaLeads: number;
      freqSum: number;
      freqCnt: number;
    }
  >();
  const adSpendMap = new Map<
    string,
    {
      spend: number;
      impressions: number;
      clicks: number;
      metaLeads: number;
      freqSum: number;
      freqCnt: number;
    }
  >();
  const adPlatformInsightMap = new Map<
    string,
    { platform: string; spend: number; impressions: number; clicks: number; metaLeads: number }
  >();

  for (const row of insights) {
    if (row.level === "CAMPAIGN" && row.publisherPlatform === "ALL" && row.campaignId) {
      const prev = campSpendMap.get(row.campaignId) ?? {
        spend: 0,
        impressions: 0,
        reach: 0,
        clicks: 0,
        metaLeads: 0,
        freqSum: 0,
        freqCnt: 0,
      };
      prev.spend += row.spend;
      prev.impressions += row.impressions;
      prev.reach += row.reach;
      prev.clicks += row.clicks;
      prev.metaLeads += row.metaLeads;
      if (row.frequency && row.frequency > 0) {
        prev.freqSum += row.frequency;
        prev.freqCnt += 1;
      }
      campSpendMap.set(row.campaignId, prev);
    } else if (row.level === "CAMPAIGN" && row.publisherPlatform !== "ALL") {
      const pKey = row.publisherPlatform.toLowerCase();
      const p = adPlatformInsightMap.get(pKey) ?? {
        platform: pKey,
        spend: 0,
        impressions: 0,
        clicks: 0,
        metaLeads: 0,
      };
      p.spend += row.spend;
      p.impressions += row.impressions;
      p.clicks += row.clicks;
      p.metaLeads += row.metaLeads;
      adPlatformInsightMap.set(pKey, p);
    } else if (row.level === "AD" && row.adId) {
      const prev = adSpendMap.get(row.adId) ?? {
        spend: 0,
        impressions: 0,
        clicks: 0,
        metaLeads: 0,
        freqSum: 0,
        freqCnt: 0,
      };
      prev.spend += row.spend;
      prev.impressions += row.impressions;
      prev.clicks += row.clicks;
      prev.metaLeads += row.metaLeads;
      if (row.frequency && row.frequency > 0) {
        prev.freqSum += row.frequency;
        prev.freqCnt += 1;
      }
      adSpendMap.set(row.adId, prev);
    }
  }

  const crmByCampaign = new Map<
    string,
    { total: number; qualified: number; converted: number; disqualified: number; inProcess: number }
  >();
  const crmByAd = new Map<string, { total: number; qualified: number; disqualified: number }>();

  for (const l of crmLeads) {
    if (l.campaignId) {
      const c = crmByCampaign.get(l.campaignId) ?? {
        total: 0,
        qualified: 0,
        converted: 0,
        disqualified: 0,
        inProcess: 0,
      };
      c.total += 1;
      if (l.status === "QUALIFIED") c.qualified += 1;
      else if (l.status === "CONVERTED") c.converted += 1;
      else if (l.status === "DISQUALIFIED") c.disqualified += 1;
      else c.inProcess += 1;
      crmByCampaign.set(l.campaignId, c);
    }
    if (l.adId) {
      const a = crmByAd.get(l.adId) ?? { total: 0, qualified: 0, disqualified: 0 };
      a.total += 1;
      if (l.status === "QUALIFIED" || l.status === "CONVERTED") a.qualified += 1;
      else if (l.status === "DISQUALIFIED") a.disqualified += 1;
      crmByAd.set(l.adId, a);
    }
  }

  const totalAccountSpend = Array.from(campSpendMap.values()).reduce((s, v) => s + v.spend, 0);
  const totalAccountLeads = Array.from(campSpendMap.values()).reduce(
    (s, v) => s + v.metaLeads,
    0
  );
  const avgAccountCpl =
    totalAccountLeads > 0 ? Math.round(totalAccountSpend / totalAccountLeads) : null;

  const adSetsByCamp = new Map<
    string,
    Array<{
      id: string;
      name: string;
      campaignId: string;
      adAccountName: string;
      effectiveStatus: string;
      optimizationGoal: string;
      dailyBudget: number | null;
      targeting: ReturnType<typeof parseTargetingSummary>;
    }>
  >();

  for (const s of adSetsRaw) {
    const parsed = parseTargetingSummary(s.targeting);
    const item = {
      id: s.id,
      name: s.name,
      campaignId: s.campaign_id,
      adAccountName: s.adAccountName,
      effectiveStatus: s.effective_status,
      optimizationGoal: s.optimization_goal ?? "LEAD_GENERATION",
      dailyBudget: parseMetaBudget(s.daily_budget),
      targeting: parsed,
    };
    const arr = adSetsByCamp.get(s.campaign_id) ?? [];
    arr.push(item);
    adSetsByCamp.set(s.campaign_id, arr);
  }

  const adsByCamp = new Map<string, Array<Record<string, unknown>>>();
  const creativesList: Array<{
    adId: string;
    adName: string;
    campaignId: string;
    campaignName: string;
    adAccountName: string;
    effectiveStatus: string;
    title: string | null;
    body: string | null;
    thumbnailUrl: string | null;
    ctaType: string | null;
    spend: number;
    impressions: number;
    clicks: number;
    ctr: number;
    metaLeads: number;
    crmLeads: number;
    crmQualified: number;
    cpl: number | null;
  }> = [];

  const campaignNameById = new Map(campaignsRaw.map((c) => [c.id, c.name]));

  for (const ad of adsRaw) {
    const ins = adSpendMap.get(ad.id);
    const crm = crmByAd.get(ad.id);
    const spend = round2(ins?.spend ?? 0);
    const impressions = ins?.impressions ?? 0;
    const clicks = ins?.clicks ?? 0;
    const metaLeads = Math.max(ins?.metaLeads ?? 0, crm?.total ?? 0);
    const creativeObj = {
      adId: ad.id,
      adName: ad.name,
      campaignId: ad.campaign_id,
      campaignName: campaignNameById.get(ad.campaign_id) ?? ad.campaign_id,
      adAccountName: ad.adAccountName,
      effectiveStatus: ad.effective_status,
      title: ad.creative?.title ?? ad.creative?.name ?? null,
      body: ad.creative?.body ?? null,
      thumbnailUrl: ad.creative?.image_url ?? ad.creative?.thumbnail_url ?? null,
      ctaType: ad.creative?.call_to_action_type ?? null,
      spend,
      impressions,
      clicks,
      ctr: impressions > 0 ? round2((clicks / impressions) * 100) : 0,
      metaLeads,
      crmLeads: crm?.total ?? 0,
      crmQualified: crm?.qualified ?? 0,
      cpl: metaLeads > 0 && spend > 0 ? Math.round(spend / metaLeads) : null,
    };
    creativesList.push(creativeObj);
    const arr = adsByCamp.get(ad.campaign_id) ?? [];
    arr.push(creativeObj);
    adsByCamp.set(ad.campaign_id, arr);
  }

  const filteredCampaignsRaw = campaignsRaw.filter((c) => {
    if (statusFilter === "ACTIVE") return c.effective_status === "ACTIVE";
    if (statusFilter === "PAUSED") return c.effective_status !== "ACTIVE";
    return true;
  });

  const campaigns = filteredCampaignsRaw
    .map((c) => {
      const sp = campSpendMap.get(c.id);
      const crm = crmByCampaign.get(c.id);
      const adsets = adSetsByCamp.get(c.id) ?? [];
      const ads = adsByCamp.get(c.id) ?? [];

      const spend = round2(sp?.spend ?? 0);
      const impressions = sp?.impressions ?? 0;
      const reach = sp?.reach ?? 0;
      const clicks = sp?.clicks ?? 0;
      const frequency =
        sp && sp.freqCnt > 0
          ? round2(sp.freqSum / sp.freqCnt)
          : reach > 0
            ? round2(impressions / reach)
            : 0;
      const crmTotal = crm?.total ?? 0;
      const totalLeads = Math.max(sp?.metaLeads ?? 0, crmTotal);
      const qualifiedTotal = (crm?.qualified ?? 0) + (crm?.converted ?? 0);
      const disqualified = crm?.disqualified ?? 0;

      const campaignType = classifyCampaignType(c.name, c.objective);
      const optimization = evaluateCampaignOptimization({
        campaignType,
        effectiveStatus: c.effective_status,
        spend,
        impressions,
        clicks,
        frequency,
        totalLeads,
        qualifiedTotal,
        disqualified,
        avgAccountCpl,
      });

      const ageSet = new Set<string>();
      const areaMap = new Map<string, string>();
      const platSet = new Set<string>();
      const interestSet = new Set<string>();

      for (const s of adsets) {
        ageSet.add(s.targeting.ageLabel);
        for (const a of s.targeting.areas) areaMap.set(a.detail, a.kind);
        for (const pl of s.targeting.publisherPlatforms) platSet.add(pl);
        for (const intr of s.targeting.interests) interestSet.add(intr);
      }

      return {
        id: c.id,
        name: c.name,
        campaignType,
        adAccountId: c.adAccountId,
        adAccountName: c.adAccountName,
        effectiveStatus: c.effective_status,
        objective: c.objective ?? "OUTCOME_LEADS",
        dailyBudget: parseMetaBudget(c.daily_budget),
        lifetimeBudget: parseMetaBudget(c.lifetime_budget),
        spend,
        impressions,
        reach,
        clicks,
        frequency,
        metaLeads: sp?.metaLeads ?? 0,
        crmLeads: crmTotal,
        qualifiedTotal,
        disqualified,
        inProcess: crm?.inProcess ?? 0,
        optimization,
        ageRanges: Array.from(ageSet),
        areas: Array.from(areaMap.entries()).map(([detail, kind]) => ({ detail, kind })),
        publisherPlatforms: Array.from(platSet),
        interests: Array.from(interestSet),
        adSetCount: adsets.length,
        activeAdSetCount: adsets.filter((s) => s.effectiveStatus === "ACTIVE").length,
        adCount: ads.length,
        activeAdCount: ads.filter((a) => a.effectiveStatus === "ACTIVE").length,
        adSets: adsets,
        creatives: ads,
      };
    })
    .sort((a, b) => {
      if (a.effectiveStatus === "ACTIVE" && b.effectiveStatus !== "ACTIVE") return -1;
      if (b.effectiveStatus === "ACTIVE" && a.effectiveStatus !== "ACTIVE") return 1;
      return b.spend - a.spend;
    });

  const relevantAdSets = adSetsRaw.filter((s) =>
    statusFilter === "ACTIVE" ? s.effective_status === "ACTIVE" : true
  );
  const ageBreakdownMap = new Map<
    string,
    { ageRange: string; activeAdSets: number; totalAdSets: number }
  >();
  const areaBreakdownMap = new Map<
    string,
    { detail: string; kind: string; activeAdSets: number; campaigns: Set<string> }
  >();

  for (const s of relevantAdSets) {
    const t = parseTargetingSummary(s.targeting);
    const ag = ageBreakdownMap.get(t.ageLabel) ?? {
      ageRange: t.ageLabel,
      activeAdSets: 0,
      totalAdSets: 0,
    };
    ag.totalAdSets += 1;
    if (s.effective_status === "ACTIVE") ag.activeAdSets += 1;
    ageBreakdownMap.set(t.ageLabel, ag);

    for (const a of t.areas) {
      const prev = areaBreakdownMap.get(a.detail) ?? {
        detail: a.detail,
        kind: a.kind,
        activeAdSets: 0,
        campaigns: new Set<string>(),
      };
      if (s.effective_status === "ACTIVE") prev.activeAdSets += 1;
      prev.campaigns.add(campaignNameById.get(s.campaign_id) ?? s.campaign_id);
      areaBreakdownMap.set(a.detail, prev);
    }
  }

  const websiteInWindow = websiteWithErp.filter((w) => {
    const ms = new Date(w.metaCreatedTime).getTime();
    return ms >= sinceDate.getTime() && ms <= untilDate.getTime();
  });

  const crmPlatformSummary = [
    {
      label: "Meta — Instagram (Lead Ads)",
      leads: crmLeads.filter((l) => l.platform?.toLowerCase() === "ig").length,
      qualified: crmLeads.filter(
        (l) =>
          l.platform?.toLowerCase() === "ig" &&
          (l.status === "QUALIFIED" || l.status === "CONVERTED")
      ).length,
    },
    {
      label: "Meta — Facebook (Lead Ads)",
      leads: crmLeads.filter((l) => l.platform?.toLowerCase() === "fb").length,
      qualified: crmLeads.filter(
        (l) =>
          l.platform?.toLowerCase() === "fb" &&
          (l.status === "QUALIFIED" || l.status === "CONVERTED")
      ).length,
    },
    {
      label: "Meta — Lead Ads (Other / Unattributed)",
      leads: crmLeads.filter((l) => !l.platform).length,
      qualified: crmLeads.filter(
        (l) => !l.platform && (l.status === "QUALIFIED" || l.status === "CONVERTED")
      ).length,
    },
    {
      label: "SEO — Website",
      leads: websiteInWindow.filter((w) => w.platform === "SEO").length,
      qualified: websiteInWindow.filter(
        (w) => w.platform === "SEO" && (w.status === "QUALIFIED" || w.status === "CONVERTED")
      ).length,
    },
    {
      label: "Meta — Website (UTM ig/fb)",
      leads: websiteInWindow.filter((w) => w.platform === "META_WEBSITE").length,
      qualified: websiteInWindow.filter(
        (w) =>
          w.platform === "META_WEBSITE" &&
          (w.status === "QUALIFIED" || w.status === "CONVERTED")
      ).length,
    },
    {
      label: "Google Ads — Website",
      leads: websiteInWindow.filter((w) => w.platform === "GOOGLE_ADS").length,
      qualified: websiteInWindow.filter(
        (w) =>
          w.platform === "GOOGLE_ADS" &&
          (w.status === "QUALIFIED" || w.status === "CONVERTED")
      ).length,
    },
  ];

  const summary = {
    totalAccounts: activeAccounts.length,
    totalCampaigns: campaigns.length,
    activeCampaigns: campaigns.filter((c) => c.effectiveStatus === "ACTIVE").length,
    pausedCampaigns: campaigns.filter((c) => c.effectiveStatus !== "ACTIVE").length,
    leadCampaigns: campaigns.filter((c) => c.campaignType === "LEAD_AD").length,
    boostedCampaigns: campaigns.filter((c) => c.campaignType === "BOOSTED").length,
    needsOptimizationCount: campaigns.filter(
      (c) => c.optimization.status === "NEEDS_OPTIMIZATION"
    ).length,
    healthyCount: campaigns.filter((c) => c.optimization.status === "HEALTHY").length,
    totalSpend: round2(campaigns.reduce((s, c) => s + c.spend, 0)),
    totalMetaLeads: campaigns.reduce((s, c) => s + c.metaLeads, 0),
    totalCrmLeads: crmLeads.length,
    avgAccountCpl,
    totalAdSets: adSetsRaw.length,
    activeAdSets: adSetsRaw.filter((s) => s.effective_status === "ACTIVE").length,
    totalCreatives: creativesList.length,
    activeCreatives: creativesList.filter((a) => a.effectiveStatus === "ACTIVE").length,
  };

  return {
    days,
    sinceYmd,
    untilYmd,
    accounts: activeAccounts.map((a) => ({
      id: a.id.startsWith("act_") ? a.id : `act_${a.id}`,
      name: a.name,
      currency: a.currency ?? "INR",
    })),
    summary,
    campaigns,
    ageBreakdown: Array.from(ageBreakdownMap.values()).sort(
      (a, b) => b.activeAdSets - a.activeAdSets || b.totalAdSets - a.totalAdSets
    ),
    areaBreakdown: Array.from(areaBreakdownMap.values())
      .map((a) => ({
        detail: a.detail,
        kind: a.kind,
        activeAdSets: a.activeAdSets,
        campaignCount: a.campaigns.size,
      }))
      .sort((a, b) => b.activeAdSets - a.activeAdSets || b.campaignCount - a.campaignCount),
    placementBreakdown: Array.from(adPlatformInsightMap.values()).sort(
      (a, b) => b.spend - a.spend
    ),
    crmPlatformSummary,
    creatives: creativesList.sort((a, b) => b.spend - a.spend),
    accountErrors,
  };
}
