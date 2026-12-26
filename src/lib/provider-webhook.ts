import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { maybeAutoCrossPitchCrmLead } from "@/lib/auto-cross-pitch";
import { inferProjectLabel, normalizeProjectKey } from "@/lib/cross-pitch";
import {
  buildStrategicErpUrl,
  parseStrategicErpExplicitSuccess,
} from "@/lib/erp-sync";
import { logger } from "@/lib/logger";
import { normalizePhone } from "@/lib/normalize";

export const PROVIDER_WEBHOOK_KEY_SETTING_KEY = "provider_webhook_require_key";

export interface ProviderConfigRow {
  id: string;
  providerKey: string;
  displayName: string;
  defaultProject: string | null;
  erpSource: string;
  erpSourceName: string | null;
  erpSourceDescription: string;
  autoPushErp: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const DEFAULT_PROVIDERS: Array<{
  providerKey: string;
  displayName: string;
  erpSource: string;
  erpSourceName: string;
  erpSourceDescription: string;
}> = [
  {
    providerKey: "kenyt",
    displayName: "Kenyt",
    erpSource: "Digital Marketing",
    erpSourceName: "Kenyt_AI_Bot",
    erpSourceDescription: "Kenyt Chatbot Lead",
  },
  {
    providerKey: "mcube",
    displayName: "MCube",
    erpSource: "Digital Marketing",
    erpSourceName: "MCube_Call",
    erpSourceDescription: "MCube Telephony Lead",
  },
  {
    providerKey: "channel_partner",
    displayName: "Channel Partner",
    erpSource: "Channel Partner",
    erpSourceName: "Channel_Partner",
    erpSourceDescription: "Channel Partner Webhook Lead",
  },
  {
    providerKey: "strategicerp",
    displayName: "StrategicERP",
    erpSource: "Digital Marketing",
    erpSourceName: "StrategicERP_Webhook",
    erpSourceDescription: "StrategicERP External Webhook Lead",
  },
];

let providerTablesEnsured = false;

export function normalizeProviderKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (cleaned === "kenity" || cleaned === "kenyt_ai" || cleaned === "kenytai") {
    return "kenyt";
  }
  if (cleaned === "mcube_ivr" || cleaned === "mcube_call") {
    return "mcube";
  }
  if (cleaned === "cp" || cleaned === "channelpartner" || cleaned === "channel_partners") {
    return "channel_partner";
  }
  if (cleaned === "strategic_erp" || cleaned === "strategicerp_cloud") {
    return "strategicerp";
  }
  return cleaned || "strategicerp";
}

export function formatProviderDisplayName(raw: string, normalizedKey: string): string {
  if (normalizedKey === "kenyt") return "Kenyt";
  if (normalizedKey === "mcube") return "MCube";
  if (normalizedKey === "channel_partner") return "Channel Partner";
  if (normalizedKey === "strategicerp") return "StrategicERP";
  const trimmed = raw.trim();
  if (trimmed) return trimmed;
  return normalizedKey
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export async function ensureProviderTables(): Promise<void> {
  if (providerTablesEnsured) return;
  try {
    await prisma.$executeRawUnsafe(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_enum e
          JOIN pg_type t ON e.enumtypid = t.oid
          WHERE t.typname = 'WebhookSource' AND e.enumlabel = 'PROVIDER'
        ) THEN
          ALTER TYPE "WebhookSource" ADD VALUE 'PROVIDER';
        END IF;
      END $$;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "provider_configs" (
        "id" TEXT NOT NULL,
        "providerKey" TEXT NOT NULL,
        "displayName" TEXT NOT NULL,
        "defaultProject" TEXT,
        "erpSource" TEXT NOT NULL DEFAULT 'Digital Marketing',
        "erpSourceName" TEXT,
        "erpSourceDescription" TEXT NOT NULL DEFAULT '',
        "autoPushErp" BOOLEAN NOT NULL DEFAULT false,
        "isActive" BOOLEAN NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "provider_configs_pkey" PRIMARY KEY ("id")
      );
    `);
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "provider_configs_providerKey_key"
      ON "provider_configs"("providerKey");
    `);
    providerTablesEnsured = true;
  } catch {
    // Allow explicit caller errors to bubble if DB unreachable
  }
}

export async function ensureDefaultProviderConfigs(): Promise<void> {
  await ensureProviderTables();
  for (const p of DEFAULT_PROVIDERS) {
    const id = `prov_${p.providerKey}`;
    await prisma.$executeRaw`
      INSERT INTO "provider_configs" (
        "id", "providerKey", "displayName", "erpSource", "erpSourceName", "erpSourceDescription",
        "autoPushErp", "isActive", "createdAt", "updatedAt"
      )
      VALUES (
        ${id}, ${p.providerKey}, ${p.displayName}, ${p.erpSource}, ${p.erpSourceName},
        ${p.erpSourceDescription}, false, true, NOW(), NOW()
      )
      ON CONFLICT ("providerKey") DO NOTHING
    `;
  }
}

export async function listProviderConfigs(): Promise<ProviderConfigRow[]> {
  await ensureDefaultProviderConfigs();
  return prisma.$queryRaw<ProviderConfigRow[]>`
    SELECT "id", "providerKey", "displayName", "defaultProject", "erpSource",
           "erpSourceName", "erpSourceDescription", "autoPushErp", "isActive",
           "createdAt", "updatedAt"
    FROM "provider_configs"
    ORDER BY "createdAt" ASC
  `;
}

export async function getOrRegisterProviderConfig(
  rawProviderName: string
): Promise<ProviderConfigRow> {
  await ensureDefaultProviderConfigs();
  const providerKey = normalizeProviderKey(rawProviderName);
  const existing = await prisma.$queryRaw<ProviderConfigRow[]>`
    SELECT "id", "providerKey", "displayName", "defaultProject", "erpSource",
           "erpSourceName", "erpSourceDescription", "autoPushErp", "isActive",
           "createdAt", "updatedAt"
    FROM "provider_configs"
    WHERE "providerKey" = ${providerKey}
    LIMIT 1
  `;
  if (existing[0]) return existing[0];

  const displayName = formatProviderDisplayName(rawProviderName, providerKey);
  const newId = `c${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const rows = await prisma.$queryRaw<ProviderConfigRow[]>`
    INSERT INTO "provider_configs" (
      "id", "providerKey", "displayName", "erpSource", "erpSourceName", "erpSourceDescription",
      "autoPushErp", "isActive", "createdAt", "updatedAt"
    )
    VALUES (
      ${newId}, ${providerKey}, ${displayName}, 'Digital Marketing', ${displayName},
      ${`Webhook Provider: ${displayName}`}, false, true, NOW(), NOW()
    )
    ON CONFLICT ("providerKey") DO UPDATE SET "updatedAt" = NOW()
    RETURNING "id", "providerKey", "displayName", "defaultProject", "erpSource",
              "erpSourceName", "erpSourceDescription", "autoPushErp", "isActive",
              "createdAt", "updatedAt"
  `;
  return rows[0];
}

export async function isProviderWebhookKeyRequired(): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({
    where: { key: PROVIDER_WEBHOOK_KEY_SETTING_KEY },
  });
  return row ? row.value === "true" : false;
}

export async function setProviderWebhookKeyRequired(required: boolean): Promise<boolean> {
  await prisma.appSetting.upsert({
    where: { key: PROVIDER_WEBHOOK_KEY_SETTING_KEY },
    create: { key: PROVIDER_WEBHOOK_KEY_SETTING_KEY, value: required ? "true" : "false" },
    update: { value: required ? "true" : "false" },
  });
  return required;
}

export async function logProviderWebhookHit(params: {
  eventType: string;
  leadgenId?: string | null;
  pageId?: string | null;
  formId?: string | null;
  signatureValid: boolean;
  status: "PROCESSED" | "REJECTED" | "FAILED";
  httpStatus: number;
  latencyMs: number;
  headers?: unknown;
  rawPayload: unknown;
  errorMessage?: string | null;
}): Promise<void> {
  await ensureProviderTables();
  const id = `c${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const headersJson = params.headers ? JSON.stringify(params.headers) : null;
  const payloadJson = JSON.stringify(params.rawPayload ?? {});

  await prisma.$executeRaw`
    INSERT INTO "webhook_logs" (
      "id", "source", "eventType", "leadgenId", "pageId", "formId",
      "signatureValid", "status", "httpStatus", "latencyMs",
      "headers", "rawPayload", "errorMessage", "receivedAt"
    )
    VALUES (
      ${id}, 'PROVIDER'::"WebhookSource", ${params.eventType},
      ${params.leadgenId ?? null}, ${params.pageId ?? null}, ${params.formId ?? null},
      ${params.signatureValid}, ${params.status}::"WebhookLogStatus",
      ${params.httpStatus}, ${params.latencyMs},
      ${headersJson}::jsonb, ${payloadJson}::jsonb, ${params.errorMessage ?? null}, NOW()
    )
  `;
}

export interface IncomingProviderLeadInput {
  provider: string;
  externalId?: string | null;
  name?: string | null;
  mobile?: string | null;
  email?: string | null;
  projectName?: string | null;
  campaignName?: string | null;
  city?: string | null;
  comments?: string | null;
  erpSource?: string | null;
  erpSourceName?: string | null;
  erpSourceDescription?: string | null;
  incomingStatus?: string | null;
  receivedDateTime?: string | null;
  extraFields: Record<string, string>;
  rawPayload: unknown;
}

function parseOptionalProviderDate(raw?: string | null): Date {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return new Date();
  if (/^\d{10}$/.test(trimmed)) {
    return new Date(Number(trimmed) * 1000);
  }
  if (/^\d{13}$/.test(trimmed)) {
    return new Date(Number(trimmed));
  }
  const ymdMatch = trimmed.match(
    /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (ymdMatch) {
    const [, yyyy, mm, dd, hh = "00", mi = "00", ss = "00"] = ymdMatch;
    const iso = `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}T${hh.padStart(2, "0")}:${mi}:${ss}+05:30`;
    const parsed = new Date(iso);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const dmyMatch = trimmed.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (dmyMatch) {
    const [, dd, mm, yyyy, hh = "00", mi = "00", ss = "00"] = dmyMatch;
    const iso = `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}T${hh.padStart(2, "0")}:${mi}:${ss}+05:30`;
    const parsed = new Date(iso);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const fallback = new Date(trimmed);
  return Number.isNaN(fallback.getTime()) ? new Date() : fallback;
}

function stripBrandPrefix(projectName?: string | null): string {
  return normalizeProjectKey(projectName)
    .replace(/^guru\s*punvaanii\s+/i, "")
    .trim();
}

function projectsMatch(a?: string | null, b?: string | null): boolean {
  const normA = normalizeProjectKey(a);
  const normB = normalizeProjectKey(b);
  if (!normA || !normB || normA === "unmapped project" || normB === "unmapped project") {
    return false;
  }
  if (normA === normB) return true;
  const cleanA = stripBrandPrefix(a);
  const cleanB = stripBrandPrefix(b);
  return Boolean(cleanA && cleanB && cleanA === cleanB);
}

async function findExistingLeadByMobileAndProject(
  tenDigit: string,
  targetProject?: string | null
) {
  const candidates = await prisma.lead.findMany({
    where: {
      OR: [{ phone10Digit: tenDigit }, { phone: { endsWith: tenDigit } }],
    },
    orderBy: [{ createdAt: "desc" }],
    take: 25,
  });
  if (candidates.length === 0) return null;

  if (!targetProject?.trim()) {
    return candidates[0];
  }

  const formIds = candidates.map((c) => c.formId).filter((id): id is string => Boolean(id));
  const formMappings = formIds.length
    ? await prisma.metaFormMapping.findMany({
        where: { formId: { in: formIds } },
        select: { formId: true, formName: true, projectName: true },
      })
    : [];
  const fmMap = new Map(formMappings.map((f) => [f.formId, f]));

  for (const cand of candidates) {
    const fm = cand.formId ? fmMap.get(cand.formId) : undefined;
    const candProject = inferProjectLabel(
      fm?.projectName,
      cand.erpProjectName,
      cand.campaignName,
      fm?.formName
    );
    if (projectsMatch(candProject, targetProject) || projectsMatch(cand.erpProjectName, targetProject)) {
      return cand;
    }
  }

  return null;
}

export async function processIncomingProviderLead(input: IncomingProviderLeadInput) {
  const providerConfig = await getOrRegisterProviderConfig(input.provider);

  if (!providerConfig.isActive) {
    return {
      accepted: false as const,
      reason: `Provider "${providerConfig.displayName}" is currently Paused in LeadFlow dashboard.`,
      providerConfig,
    };
  }

  const { e164, tenDigit } = normalizePhone(input.mobile);
  const cleanEmail = input.email?.trim().toLowerCase() || null;

  const explicitProject = input.projectName?.trim() || null;
  const resolvedProject = explicitProject || providerConfig.defaultProject?.trim() || null;

  const normalizedIncomingSource = (input.erpSource ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  const isDigitalMarketingSource =
    normalizedIncomingSource === "digital marketing" ||
    normalizedIncomingSource === "digitalmarketing";

  // Check if a matching lead already exists by Mobile (+ Project Name when provided)
  const matchedExisting = tenDigit
    ? await findExistingLeadByMobileAndProject(tenDigit, explicitProject)
    : null;

  if (matchedExisting) {
    const existingCustom =
      matchedExisting.customFields &&
      typeof matchedExisting.customFields === "object" &&
      !Array.isArray(matchedExisting.customFields)
        ? (matchedExisting.customFields as Record<string, string>)
        : {};

    const mergedCustomFields: Record<string, string> = {
      ...existingCustom,
      webhook_last_provider: providerConfig.displayName,
      ...(input.erpSource?.trim() ? { webhook_last_source: input.erpSource.trim() } : {}),
      ...(input.erpSourceName?.trim()
        ? { webhook_last_source_name: input.erpSourceName.trim() }
        : {}),
      ...(input.erpSourceDescription?.trim()
        ? { webhook_last_source_description: input.erpSourceDescription.trim() }
        : {}),
      ...(input.receivedDateTime?.trim()
        ? { webhook_last_date_time: input.receivedDateTime.trim() }
        : {}),
      ...(input.comments?.trim() ? { webhook_last_comments: input.comments.trim() } : {}),
      ...input.extraFields,
    };

    const updatedLead = await prisma.lead.update({
      where: { id: matchedExisting.id },
      data: {
        ...(matchedExisting.name ? {} : input.name?.trim() ? { name: input.name.trim() } : {}),
        ...(matchedExisting.email ? {} : cleanEmail ? { email: cleanEmail } : {}),
        ...(matchedExisting.city ? {} : input.city?.trim() ? { city: input.city.trim() } : {}),
        ...(matchedExisting.erpProjectName
          ? {}
          : resolvedProject
            ? { erpProjectName: resolvedProject }
            : {}),
        ...(input.incomingStatus?.trim() ? { erpStatus: input.incomingStatus.trim() } : {}),
        customFields: mergedCustomFields,
        erpStatusUpdatedAt: new Date(),
      },
    });

    await prisma.leadEvent.create({
      data: {
        leadId: matchedExisting.id,
        eventType: "PROVIDER_WEBHOOK_UPDATED",
        source: `PROVIDER:${providerConfig.displayName}`,
        payload: {
          action: "UPDATED",
          matchedBy: explicitProject ? "mobile+project" : "mobile",
          incomingSource: input.erpSource ?? null,
          sourceName: input.erpSourceName ?? null,
          projectName: explicitProject ?? resolvedProject,
          extraFields: input.extraFields,
        },
      },
    });

    return {
      accepted: true as const,
      action: "UPDATED" as const,
      reason: `Matched existing lead by mobile${explicitProject ? " & project" : ""} and updated.`,
      lead: updatedLead,
      providerConfig,
      erpResult: { synced: false, skipped: true } as {
        synced: boolean;
        erpLeadId?: string | null;
        error?: string;
        skipped?: boolean;
      },
      autoCrossPitch: { attempted: false, reason: "Existing lead updated" },
    };
  }

  // Digital Marketing source: Update-only (do NOT create a new lead when no match found)
  if (isDigitalMarketingSource) {
    return {
      accepted: true as const,
      action: "SKIPPED_NO_MATCH" as const,
      reason: `Source "${input.erpSource}" create nahi hoti — Mobile (${tenDigit ?? "N/A"}) & Project (${explicitProject ?? "Any"}) se koi existing lead match nahi hui.`,
      lead: null,
      providerConfig,
      erpResult: { synced: false, skipped: true } as {
        synced: boolean;
        erpLeadId?: string | null;
        error?: string;
        skipped?: boolean;
      },
      autoCrossPitch: { attempted: false, reason: "Digital Marketing skipped create" },
    };
  }

  // mcube or any non-Digital-Marketing source when not matched -> CREATE new lead
  const fallbackSeed = JSON.stringify(input.rawPayload ?? {});
  const externalKey = input.externalId?.trim()
    ? input.externalId.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)
    : crypto
        .createHash("sha256")
        .update(
          `${providerConfig.providerKey}|${tenDigit ?? cleanEmail ?? input.name?.trim() ?? fallbackSeed}|${resolvedProject ?? ""}|${Date.now()}|${Math.random()}`
        )
        .digest("hex")
        .slice(0, 16);

  const leadgenId = `prov_${providerConfig.providerKey}_${externalKey}`;
  const platformTag = `PROVIDER:${providerConfig.providerKey}`;

  const customFields: Record<string, string> = {
    provider: providerConfig.displayName,
    provider_key: providerConfig.providerKey,
    ...(input.erpSource?.trim() ? { source: input.erpSource.trim() } : {}),
    ...(input.erpSourceName?.trim() ? { source_name: input.erpSourceName.trim() } : {}),
    ...(input.erpSourceDescription?.trim()
      ? { source_description: input.erpSourceDescription.trim() }
      : {}),
    ...(input.incomingStatus?.trim() ? { status: input.incomingStatus.trim() } : {}),
    ...(input.receivedDateTime?.trim()
      ? { received_date_time: input.receivedDateTime.trim() }
      : {}),
    ...(input.comments?.trim() ? { comments: input.comments.trim() } : {}),
    ...input.extraFields,
  };

  const leadSourceLabel = input.erpSource?.trim()
    ? `Provider • ${providerConfig.displayName} (${input.erpSource.trim()})`
    : `Provider • ${providerConfig.displayName}`;

  const lead = await prisma.lead.upsert({
    where: { leadgenId },
    create: {
      leadgenId,
      name: input.name?.trim() || null,
      email: cleanEmail,
      phone: e164 ?? (input.mobile?.trim() || null),
      phone10Digit: tenDigit,
      city: input.city?.trim() || null,
      platform: platformTag,
      source: leadSourceLabel,
      campaignName:
        input.campaignName?.trim() ||
        input.erpSourceName?.trim() ||
        providerConfig.displayName,
      erpProjectName: resolvedProject,
      customFields,
      rawFieldData: [
        { name: "provider", values: [providerConfig.displayName] },
        ...Object.entries(customFields).map(([k, v]) => ({ name: k, values: [v] })),
      ],
      metaCreatedTime: parseOptionalProviderDate(input.receivedDateTime),
      ...(input.incomingStatus?.trim() ? { erpStatus: input.incomingStatus.trim() } : {}),
      status: "RAW",
      leadStage: "DRAFT",
      erpSyncStatus: providerConfig.autoPushErp && (tenDigit || cleanEmail) ? "PENDING" : "SKIPPED",
      capiSyncStatus: "SKIPPED",
    },
    update: {
      name: input.name?.trim() || undefined,
      email: cleanEmail ?? undefined,
      phone: e164 ?? (input.mobile?.trim() || undefined),
      phone10Digit: tenDigit ?? undefined,
      city: input.city?.trim() || undefined,
      erpProjectName: resolvedProject ?? undefined,
      source: leadSourceLabel,
      customFields,
    },
  });

  await prisma.leadEvent.create({
    data: {
      leadId: lead.id,
      eventType: "PROVIDER_WEBHOOK_RECEIVED",
      source: `PROVIDER:${providerConfig.displayName}`,
      payload: {
        provider: providerConfig.displayName,
        providerKey: providerConfig.providerKey,
        projectName: resolvedProject,
        extraFields: input.extraFields,
      },
    },
  });

  let erpResult: { synced: boolean; erpLeadId?: string | null; error?: string; skipped?: boolean } =
    { synced: false, skipped: true };

  if (providerConfig.autoPushErp) {
    if (!tenDigit && !cleanEmail) {
      await prisma.lead.update({
        where: { id: lead.id },
        data: {
          erpSyncStatus: "SKIPPED",
          erpLastError: "Auto-ERP skipped: optional payload did not include mobile/email.",
        },
      });
      erpResult = { synced: false, skipped: true };
    } else if (!resolvedProject) {
      const errMsg = "Auto-ERP Push ON hai par Default Project / project_name missing hai.";
      await prisma.lead.update({
        where: { id: lead.id },
        data: { erpSyncStatus: "FAILED", erpLastError: errMsg },
      });
      erpResult = { synced: false, error: errMsg };
    } else {
      erpResult = await pushProviderLeadToStrategicErp(lead.id, {
        projectName: resolvedProject,
        erpSource: input.erpSource?.trim() || providerConfig.erpSource || "Digital Marketing",
        erpSourceName:
          input.erpSourceName?.trim() ||
          providerConfig.erpSourceName?.trim() ||
          providerConfig.displayName,
        erpSourceDescription:
          input.erpSourceDescription?.trim() ||
          providerConfig.erpSourceDescription ||
          providerConfig.displayName,
      });
    }
  }

  const autoCrossPitch = await maybeAutoCrossPitchCrmLead(lead.id);

  return {
    accepted: true as const,
    action: "CREATED" as const,
    reason: "New provider lead created.",
    lead,
    providerConfig,
    erpResult,
    autoCrossPitch,
  };
}

export async function pushProviderLeadToStrategicErp(
  leadId: string,
  mapping: {
    projectName: string;
    erpSource: string;
    erpSourceName: string;
    erpSourceDescription: string;
  }
): Promise<{ synced: boolean; erpLeadId?: string | null; error?: string }> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return { synced: false, error: "Lead not found" };

  const env = getEnv();
  const endpoint =
    env.ERP_SYNC_ENDPOINT && !env.ERP_SYNC_ENDPOINT.includes("erp.example.com")
      ? env.ERP_SYNC_ENDPOINT
      : "https://24.strategicerpcloud.com/strategicerp/SaveFormField.do";
  const isStrategicErp =
    endpoint.includes("strategicerpcloud.com") || endpoint.includes("SaveFormField.do");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.ERP_SYNC_TIMEOUT_MS);

  try {
    let res: Response;
    if (isStrategicErp) {
      const targetUrl = buildStrategicErpUrl(endpoint, lead, {
        projectName: mapping.projectName,
        erpSource: mapping.erpSource,
        erpSourceName: mapping.erpSourceName,
        erpSourceDescription: mapping.erpSourceDescription,
      });
      res = await fetch(targetUrl, { method: "GET", signal: controller.signal });
    } else {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(env.ERP_API_KEY ? { Authorization: `Bearer ${env.ERP_API_KEY}` } : {}),
          "X-Idempotency-Key": lead.leadgenId,
        },
        body: JSON.stringify({
          leadgen_id: lead.leadgenId,
          name: lead.name,
          email: lead.email,
          phone: lead.phone,
          phone_10_digit: lead.phone10Digit,
          city: lead.city,
          project_name: mapping.projectName,
          erp_source: mapping.erpSource,
          erp_source_name: mapping.erpSourceName,
          erp_source_description: mapping.erpSourceDescription,
          custom_fields: lead.customFields ?? {},
        }),
        signal: controller.signal,
      });
    }

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`ERP HTTP ${res.status}: ${text.slice(0, 260)}`);
    }
    const explicitSuccess = isStrategicErp ? parseStrategicErpExplicitSuccess(text) : true;
    if (explicitSuccess === false) {
      throw new Error(`StrategicERP returned Success:false — ${text.slice(0, 260)}`);
    }
    const refMatch = text.match(/Reference:\s*([A-Za-z0-9_-]+)/i)?.[1] ?? null;

    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: {
          erpSyncStatus: "SYNCED",
          erpInDlq: false,
          erpLeadId: refMatch ?? lead.erpLeadId,
          erpSyncAttempts: { increment: 1 },
          erpLastError: null,
          erpSyncedAt: new Date(),
        },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: "ERP_SYNCED",
          source: "PROVIDER_WEBHOOK",
          payload: {
            projectName: mapping.projectName,
            erpSource: mapping.erpSource,
            erpSourceName: mapping.erpSourceName,
            erpLeadId: refMatch,
          },
        },
      }),
    ]);

    return { synced: true, erpLeadId: refMatch };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Provider ERP push failed";
    await prisma.$transaction([
      prisma.lead.update({
        where: { id: lead.id },
        data: {
          erpSyncStatus: "FAILED",
          erpSyncAttempts: { increment: 1 },
          erpLastError: errMsg,
        },
      }),
      prisma.leadEvent.create({
        data: {
          leadId: lead.id,
          eventType: "ERP_FAILED",
          source: "PROVIDER_WEBHOOK",
          errorMessage: errMsg,
        },
      }),
    ]);
    logger.warn({ leadId: lead.id, errMsg }, "Provider lead ERP push failed");
    return { synced: false, error: errMsg };
  } finally {
    clearTimeout(timeout);
  }
}
