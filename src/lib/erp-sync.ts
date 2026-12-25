import { parsePhoneNumberFromString } from "libphonenumber-js";
import { type Lead, type MetaFormMapping } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { getPageOrUserToken, metaGraphFetch } from "@/lib/meta-client";

const DEFAULT_STRATEGIC_ERP_URL =
  "https://24.strategicerpcloud.com/strategicerp/SaveFormField.do";
const STRATEGIC_ERP_EDIT_IDS =
  "15715/15800/31227/15730/state//31228/31229/31230/33937/15713/30754/34785/15716/37710/37710/65189/";

export function formatIstErpDateTime(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const map = new Map(parts.map((p) => [p.type, p.value]));
  const dd = map.get("day") ?? "01";
  const mm = map.get("month") ?? "01";
  const yyyy = map.get("year") ?? "2026";
  const hh = map.get("hour") ?? "00";
  const min = map.get("minute") ?? "00";
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function extractMobileAndCountryCode(
  phone?: string | null,
  phone10Digit?: string | null
): { mobile10: string; countryCode: string } {
  let countryCode = "+91";
  if (phone) {
    const parsed = parsePhoneNumberFromString(phone, "IN");
    if (parsed?.countryCallingCode) {
      countryCode = `+${parsed.countryCallingCode}`;
    }
  }

  const digits = (phone10Digit || phone || "").replace(/\D/g, "");
  const mobile10 = digits.length >= 10 ? digits.slice(-10) : digits;
  return { mobile10, countryCode };
}

export function buildStrategicErpComments(lead: {
  leadgenId: string;
  campaignName?: string | null;
  customFields?: unknown;
}): string {
  const parts = [`[LeadCRM]`, `LeadID: ${lead.leadgenId}`];
  if (lead.campaignName) {
    parts.push(`Campaign: ${lead.campaignName}`);
  }
  if (
    lead.customFields &&
    typeof lead.customFields === "object" &&
    !Array.isArray(lead.customFields)
  ) {
    for (const [k, v] of Object.entries(lead.customFields as Record<string, unknown>)) {
      if (v !== null && v !== undefined && String(v).trim() !== "") {
        const cleanKey = k.replace(/^_+|_+$/g, "").replace(/_/g, " ");
        const cleanVal = String(v).replace(/_/g, " ").trim();
        parts.push(`${cleanKey}: ${cleanVal}`);
      }
    }
  }
  return parts.join(" | ").slice(0, 900);
}

export function buildStrategicErpUrl(
  baseEndpoint: string,
  lead: Pick<
    Lead,
    | "leadgenId"
    | "name"
    | "email"
    | "phone"
    | "phone10Digit"
    | "city"
    | "platform"
    | "campaignName"
    | "customFields"
    | "metaCreatedTime"
    | "createdAt"
  >,
  formMapping: Pick<
    MetaFormMapping,
    "projectName" | "erpSource" | "erpSourceName" | "erpSourceDescription"
  >
): string {
  const baseUrl = baseEndpoint.split("?")[0] || DEFAULT_STRATEGIC_ERP_URL;
  const { mobile10, countryCode } = extractMobileAndCountryCode(
    lead.phone,
    lead.phone10Digit
  );
  const istDateTime = formatIstErpDateTime(lead.metaCreatedTime ?? lead.createdAt);
  const comments = buildStrategicErpComments(lead);
  const rawPlatform = lead.platform?.trim().toLowerCase() ?? "";
  const clickSource = rawPlatform === "ig" ? "ig" : rawPlatform === "fb" ? "fb" : "";

  const params = new URLSearchParams({
    actn: "SaveData",
    id: "873",
    globalvar: "0",
    cloudcode: "gurupunvaanii",
    idselected: "0",
    idhidden: "0",
    mobileform: "yes",
    field15715: mobile10,
    field30754: "",
    field34785: lead.city ?? "",
    field33937: lead.email ?? "",
    field15716: comments,
    field31228: formMapping.erpSource ?? "",
    field31229: formMapping.erpSourceName ?? "",
    field31230: formMapping.erpSourceDescription ?? "",
    field15713: lead.name ?? "",
    state: "852",
    field15800: istDateTime,
    field31227: istDateTime,
    field15730: formMapping.projectName ?? "",
    field37710: countryCode,
    field65189: clickSource,
  });

  // Keep literal slashes in editids & encode spaces as %20 while preserving %2B for +91
  const query = params.toString().replace(/\+/g, "%20");
  return `${baseUrl}?editids=${STRATEGIC_ERP_EDIT_IDS}&${query}`;
}

export async function deliverErpSyncForLead(params: {
  leadId: string;
  source: "WEBHOOK" | "WORKER" | "DASHBOARD" | "RECONCILIATION" | "MANUAL";
  isWorkerRetry?: boolean;
  attempt?: number;
  maxAttempts?: number;
}): Promise<{
  synced: boolean;
  skipped?: boolean;
  erpLeadId?: string | null;
  error?: string;
  payloadSnapshot?: unknown;
}> {
  const { leadId, source, isWorkerRetry = false, attempt = 1, maxAttempts = 5 } = params;
  const env = getEnv();

  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) {
    logger.warn({ leadId }, "ERP sync skipped: lead not found");
    return { synced: false, skipped: true };
  }

  if (lead.erpSyncStatus === "SYNCED") {
    return { synced: true, skipped: true, erpLeadId: lead.erpLeadId };
  }

  const formMapping = lead.formId
    ? await prisma.metaFormMapping.findUnique({ where: { formId: lead.formId } })
    : null;

  if (!env.ERP_SYNC_ENABLED) {
    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: { erpSyncStatus: "SKIPPED", erpInDlq: false, erpLastError: null },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: "ERP_SYNC_SKIPPED",
          source,
          payload: { reason: "ERP_SYNC_ENABLED=false" },
        },
      }),
    ]);
    return { synced: false, skipped: true };
  }

  // Strict per-form gate: ONLY forms explicitly enabled on Form Mapping go to ERP
  if (!formMapping || !formMapping.erpEnabled) {
    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: { erpSyncStatus: "SKIPPED", erpInDlq: false, erpLastError: null },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: "ERP_SYNC_SKIPPED",
          source,
          payload: { reason: "ERP push is disabled for this form" },
        },
      }),
    ]);
    return { synced: false, skipped: true };
  }

  if (
    !formMapping.projectName?.trim() ||
    !formMapping.erpSource?.trim() ||
    !formMapping.erpSourceName?.trim()
  ) {
    const errMsg =
      "Missing Form Mapping fields (Project Name, ERP Source, or ERP Source Name)";
    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: {
          erpSyncStatus: "FAILED",
          erpLastError: errMsg,
        },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: "ERP_FAILED",
          source,
          errorMessage: errMsg,
        },
      }),
    ]);
    return { synced: false, error: errMsg };
  }

  const endpoint =
    formMapping.erpEndpointOverride ||
    (env.ERP_SYNC_ENDPOINT && !env.ERP_SYNC_ENDPOINT.includes("erp.example.com")
      ? env.ERP_SYNC_ENDPOINT
      : DEFAULT_STRATEGIC_ERP_URL);

  const isStrategicErp =
    endpoint.includes("strategicerpcloud.com") || endpoint.includes("SaveFormField.do");

  let resolvedPlatform = lead.platform;
  if (isStrategicErp && !resolvedPlatform) {
    try {
      const token = await getPageOrUserToken(lead.pageId);
      const remote = await metaGraphFetch<{ platform?: string }>(`/${lead.leadgenId}`, {
        accessToken: token,
        params: { fields: "platform" },
        endpointLabel: "/{leadgen_id}",
      });
      if (remote.platform) {
        resolvedPlatform = remote.platform.toLowerCase();
        await prisma.lead.update({
          where: { id: lead.id },
          data: { platform: resolvedPlatform },
        });
      }
    } catch {
      // Non-blocking fallback if Meta lookup fails
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.ERP_SYNC_TIMEOUT_MS);

  const payloadSnapshot = isStrategicErp
    ? {
        provider: "StrategicERP",
        projectName: formMapping.projectName,
        erpSource: formMapping.erpSource,
        erpSourceName: formMapping.erpSourceName,
        erpSourceDescription: formMapping.erpSourceDescription,
      }
    : {
        leadgen_id: lead.leadgenId,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        phone_10_digit: lead.phone10Digit,
        city: lead.city,
        source: formMapping.erpSource || lead.source,
        project_name: formMapping.projectName ?? null,
        erp_source: formMapping.erpSource ?? null,
        erp_source_name: formMapping.erpSourceName ?? null,
        erp_source_description: formMapping.erpSourceDescription ?? null,
        form_name: formMapping.formName ?? null,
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

  try {
    let res: Response;
    if (isStrategicErp) {
      const targetUrl = buildStrategicErpUrl(
        endpoint,
        { ...lead, platform: resolvedPlatform ?? null },
        formMapping
      );
      res = await fetch(targetUrl, {
        method: "GET",
        signal: controller.signal,
      });
    } else {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(env.ERP_API_KEY ? { Authorization: `Bearer ${env.ERP_API_KEY}` } : {}),
          "X-Idempotency-Key": lead.leadgenId,
        },
        body: JSON.stringify(payloadSnapshot),
        signal: controller.signal,
      });
    }

    const text = await res.text();
    let parsed: { id?: string; lead_id?: string; erp_lead_id?: string } = {};
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      // StrategicERP returns plain text or HTML response
    }

    if (!res.ok) {
      throw new Error(`ERP HTTP ${res.status}: ${text.slice(0, 300)}`);
    }

    if (
      isStrategicErp &&
      /\b(error|exception|failed|invalid\s+cloudcode)\b/i.test(text) &&
      !/success|saved/i.test(text)
    ) {
      throw new Error(`StrategicERP error response: ${text.slice(0, 300)}`);
    }

    const strategicRef = isStrategicErp
      ? text.match(/Reference:\s*([A-Za-z0-9_-]+)/i)?.[1] ?? null
      : null;

    const erpLeadId =
      parsed.erp_lead_id ??
      parsed.lead_id ??
      parsed.id ??
      strategicRef ??
      lead.erpLeadId ??
      null;

    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: {
          erpSyncStatus: "SYNCED",
          erpInDlq: false,
          erpLeadId,
          erpSyncAttempts: { increment: 1 },
          erpLastError: null,
          erpSyncedAt: new Date(),
        },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: "ERP_SYNCED",
          source,
          payload: {
            erpLeadId,
            via: "LeadCRM",
            provider: isStrategicErp ? "StrategicERP" : "CustomERP",
            projectName: formMapping.projectName,
            erpSourceName: formMapping.erpSourceName,
            responseSnippet: text.trim().slice(0, 300),
            attempt,
          },
        },
      }),
    ]);

    logger.info(
      { leadId: lead.id, leadgenId: lead.leadgenId, erpLeadId, source },
      "Lead synced to ERP"
    );
    return { synced: true, erpLeadId };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Unknown ERP sync error";
    const isFinalAttempt = !isWorkerRetry || attempt >= maxAttempts;

    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: {
          erpSyncStatus: isFinalAttempt ? "FAILED" : "PENDING",
          erpInDlq: isWorkerRetry && isFinalAttempt,
          erpSyncAttempts: { increment: 1 },
          erpLastError: errorMsg,
        },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: isWorkerRetry && isFinalAttempt ? "ERP_DLQ" : "ERP_FAILED",
          source,
          errorMessage: errorMsg,
          payload: { attempt, maxAttempts },
        },
      }),
    ]);

    return { synced: false, error: errorMsg, payloadSnapshot };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Builds clean customer comments for Cross-Pitch pushes WITHOUT any mention of
 * the previous project, previous campaign, or "Cross-Pitched from ..." tags.
 */
export function buildCrossPitchErpComments(lead: {
  customFields?: unknown;
}): string {
  const parts: string[] = [];
  if (
    lead.customFields &&
    typeof lead.customFields === "object" &&
    !Array.isArray(lead.customFields)
  ) {
    for (const [k, v] of Object.entries(lead.customFields as Record<string, unknown>)) {
      if (k === "comments" || k === "pageUrl" || k === "utmSource" || k === "utmMedium" || k === "utmCampaign" || k === "otpStatus") {
        continue;
      }
      if (v !== null && v !== undefined && String(v).trim() !== "") {
        const cleanKey = k.replace(/^_+|_+$/g, "").replace(/_/g, " ");
        const cleanVal = String(v).replace(/_/g, " ").trim();
        parts.push(`${cleanKey}: ${cleanVal}`);
      }
    }
  }
  return parts.join(" | ").slice(0, 900);
}

export function buildStrategicErpCrossPitchUrl(
  baseEndpoint: string,
  lead: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    phone10Digit?: string | null;
    city?: string | null;
    platform?: string | null;
    customFields?: unknown;
  },
  mapping: {
    targetProject: string;
    erpSource: string;
    erpSourceName: string;
    erpSourceDescription: string;
  }
): string {
  const baseUrl = baseEndpoint.split("?")[0] || DEFAULT_STRATEGIC_ERP_URL;
  const { mobile10, countryCode } = extractMobileAndCountryCode(
    lead.phone,
    lead.phone10Digit
  );
  const istDateTime = formatIstErpDateTime(new Date());
  const comments = buildCrossPitchErpComments(lead);
  const rawPlatform = lead.platform?.trim().toLowerCase() ?? "";
  const clickSource = rawPlatform === "ig" ? "ig" : rawPlatform === "fb" ? "fb" : "";

  const params = new URLSearchParams({
    actn: "SaveData",
    id: "873",
    globalvar: "0",
    cloudcode: "gurupunvaanii",
    idselected: "0",
    idhidden: "0",
    mobileform: "yes",
    field15715: mobile10,
    field30754: "",
    field34785: lead.city ?? "",
    field33937: lead.email ?? "",
    field15716: comments,
    field31228: mapping.erpSource,
    field31229: mapping.erpSourceName,
    field31230: mapping.erpSourceDescription,
    field15713: lead.name ?? "",
    state: "852",
    field15800: istDateTime,
    field31227: istDateTime,
    field15730: mapping.targetProject,
    field37710: countryCode,
    field65189: clickSource,
  });

  const query = params.toString().replace(/\+/g, "%20");
  return `${baseUrl}?editids=${STRATEGIC_ERP_EDIT_IDS}&${query}`;
}

export function parseStrategicErpExplicitSuccess(text: string): boolean | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/\\"/g, '"');
  const match = normalized.match(/"?Success"?\s*:\s*(true|false)/i);
  if (match) return match[1].toLowerCase() === "true";
  if (/new lead added successfully|thanks for the information/i.test(normalized)) {
    return true;
  }
  return null;
}

/**
 * Sends a single lead to StrategicERP using Cross-Pitch target project mapping.
 * Strictly avoids sending original project/campaign info to ERP while keeping
 * full cross-pitch origin & history locally in LeadFlow.
 */
export async function deliverCrossPitchToErp(params: {
  leadKey: string;
  leadgenId: string;
  recordOrigin: "META_CRM" | "WEBSITE_MYSQL";
  leadData: {
    name?: string | null;
    email?: string | null;
    phone?: string | null;
    phone10Digit?: string | null;
    city?: string | null;
    platform?: string | null;
    customFields?: unknown;
  };
  fromProject: string;
  mapping: {
    targetProject: string;
    erpSource: string;
    erpSourceName: string;
    erpSourceDescription: string;
  };
}): Promise<{
  status: "SYNCED" | "FAILED";
  erpLeadId?: string | null;
  error?: string;
}> {
  const { leadKey, leadgenId, recordOrigin, leadData, fromProject, mapping } = params;
  const env = getEnv();

  const endpoint =
    env.ERP_SYNC_ENDPOINT && !env.ERP_SYNC_ENDPOINT.includes("erp.example.com")
      ? env.ERP_SYNC_ENDPOINT
      : DEFAULT_STRATEGIC_ERP_URL;

  const isStrategicErp =
    endpoint.includes("strategicerpcloud.com") || endpoint.includes("SaveFormField.do");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.ERP_SYNC_TIMEOUT_MS);

  try {
    let res: Response;
    if (isStrategicErp) {
      const targetUrl = buildStrategicErpCrossPitchUrl(endpoint, leadData, mapping);
      res = await fetch(targetUrl, {
        method: "GET",
        signal: controller.signal,
      });
    } else {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(env.ERP_API_KEY ? { Authorization: `Bearer ${env.ERP_API_KEY}` } : {}),
          "X-Idempotency-Key": `cp-${leadKey}-${mapping.targetProject}`,
        },
        body: JSON.stringify({
          name: leadData.name,
          email: leadData.email,
          phone: leadData.phone,
          phone_10_digit: leadData.phone10Digit,
          city: leadData.city,
          project_name: mapping.targetProject,
          erp_source: mapping.erpSource,
          erp_source_name: mapping.erpSourceName,
          erp_source_description: mapping.erpSourceDescription,
        }),
        signal: controller.signal,
      });
    }

    const text = await res.text();
    let parsed: { id?: string; lead_id?: string; erp_lead_id?: string } = {};
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      // Non-JSON response
    }

    if (!res.ok) {
      throw new Error(`ERP HTTP ${res.status}: ${text.slice(0, 300)}`);
    }

    const explicitSuccess = isStrategicErp ? parseStrategicErpExplicitSuccess(text) : true;
    if (explicitSuccess === false) {
      throw new Error(`StrategicERP returned Success:false — ${text.slice(0, 260)}`);
    }
    if (
      isStrategicErp &&
      explicitSuccess === null &&
      /\b(error|exception|failed|invalid\s+cloudcode)\b/i.test(text) &&
      !/success|saved/i.test(text)
    ) {
      throw new Error(`StrategicERP error response: ${text.slice(0, 260)}`);
    }

    const strategicRef = isStrategicErp
      ? text.match(/Reference:\s*([A-Za-z0-9_-]+)/i)?.[1] ?? null
      : null;

    const erpLeadId =
      parsed.erp_lead_id ??
      parsed.lead_id ??
      parsed.id ??
      strategicRef ??
      null;

    const now = new Date();
    await prisma.crossPitchRecord.upsert({
      where: { leadKey },
      create: {
        leadKey,
        leadgenId,
        recordOrigin,
        fromProject,
        targetProject: mapping.targetProject,
        erpSource: mapping.erpSource,
        erpSourceName: mapping.erpSourceName,
        erpSourceDescription: mapping.erpSourceDescription,
        erpStatus: "SYNCED",
        erpLeadId,
        erpError: null,
        crossPitchedAt: now,
      },
      update: {
        fromProject,
        targetProject: mapping.targetProject,
        erpSource: mapping.erpSource,
        erpSourceName: mapping.erpSourceName,
        erpSourceDescription: mapping.erpSourceDescription,
        erpStatus: "SYNCED",
        erpLeadId,
        erpError: null,
        crossPitchedAt: now,
      },
    });

    if (recordOrigin === "META_CRM") {
      await prisma.leadEvent.create({
        data: {
          leadId: leadKey,
          eventType: "CROSS_PITCHED",
          source: "DASHBOARD",
          payload: {
            fromProject,
            targetProject: mapping.targetProject,
            erpSource: mapping.erpSource,
            erpSourceName: mapping.erpSourceName,
            erpSourceDescription: mapping.erpSourceDescription,
            erpLeadId,
          },
        },
      });
    }

    logger.info(
      { leadKey, targetProject: mapping.targetProject, erpLeadId },
      "Lead cross-pitched to StrategicERP"
    );

    return { status: "SYNCED", erpLeadId };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : "Unknown Cross-Pitch ERP error";
    await prisma.crossPitchRecord.upsert({
      where: { leadKey },
      create: {
        leadKey,
        leadgenId,
        recordOrigin,
        fromProject,
        targetProject: mapping.targetProject,
        erpSource: mapping.erpSource,
        erpSourceName: mapping.erpSourceName,
        erpSourceDescription: mapping.erpSourceDescription,
        erpStatus: "FAILED",
        erpError: errorMsg,
        crossPitchedAt: null,
      },
      update: {
        fromProject,
        targetProject: mapping.targetProject,
        erpSource: mapping.erpSource,
        erpSourceName: mapping.erpSourceName,
        erpSourceDescription: mapping.erpSourceDescription,
        erpStatus: "FAILED",
        erpError: errorMsg,
        crossPitchedAt: null,
      },
    });

    if (recordOrigin === "META_CRM") {
      await prisma.leadEvent.create({
        data: {
          leadId: leadKey,
          eventType: "CROSS_PITCH_FAILED",
          source: "DASHBOARD",
          errorMessage: errorMsg,
          payload: { targetProject: mapping.targetProject },
        },
      });
    }

    return { status: "FAILED", error: errorMsg };
  } finally {
    clearTimeout(timeout);
  }
}
