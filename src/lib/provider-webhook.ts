import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { maybeAutoCrossPitchCrmLead } from "@/lib/auto-cross-pitch";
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
  return cleaned || "unknown_provider";
}

export function formatProviderDisplayName(raw: string, normalizedKey: string): string {
  if (normalizedKey === "kenyt") return "Kenyt";
  if (normalizedKey === "mcube") return "MCube";
  if (normalizedKey === "channel_partner") return "Channel Partner";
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
  extraFields: Record<string, string>;
  rawPayload: unknown;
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
  if (!tenDigit && !cleanEmail) {
    return {
      accepted: false as const,
      reason: "A valid 10-digit mobile/phone or email is required.",
      providerConfig,
    };
  }

  const resolvedProject =
    input.projectName?.trim() || providerConfig.defaultProject?.trim() || null;
  const externalKey = input.externalId?.trim()
    ? input.externalId.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)
    : crypto
        .createHash("sha256")
        .update(
          `${providerConfig.providerKey}|${tenDigit ?? cleanEmail ?? ""}|${resolvedProject ?? ""}|${Date.now()}`
        )
        .digest("hex")
        .slice(0, 16);

  const leadgenId = `prov_${providerConfig.providerKey}_${externalKey}`;
  const platformTag = `PROVIDER:${providerConfig.providerKey}`;

  const customFields: Record<string, string> = {
    provider: providerConfig.displayName,
    provider_key: providerConfig.providerKey,
    ...(input.comments ? { comments: input.comments } : {}),
    ...input.extraFields,
  };

  const lead = await prisma.lead.upsert({
    where: { leadgenId },
    create: {
      leadgenId,
      name: input.name?.trim() || null,
      email: cleanEmail,
      phone: e164 ?? input.mobile?.trim() ?? null,
      phone10Digit: tenDigit,
      city: input.city?.trim() || null,
      platform: platformTag,
      source: `Provider • ${providerConfig.displayName}`,
      campaignName: input.campaignName?.trim() || providerConfig.displayName,
      erpProjectName: resolvedProject,
      customFields,
      rawFieldData: [
        { name: "provider", values: [providerConfig.displayName] },
        ...Object.entries(input.extraFields).map(([k, v]) => ({ name: k, values: [v] })),
      ],
      metaCreatedTime: new Date(),
      status: "RAW",
      erpSyncStatus: providerConfig.autoPushErp ? "PENDING" : "SKIPPED",
      capiSyncStatus: "SKIPPED",
    },
    update: {
      name: input.name?.trim() || undefined,
      email: cleanEmail ?? undefined,
      phone: e164 ?? input.mobile?.trim() ?? undefined,
      phone10Digit: tenDigit ?? undefined,
      city: input.city?.trim() || undefined,
      erpProjectName: resolvedProject ?? undefined,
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
    if (!resolvedProject || !(providerConfig.erpSourceName?.trim())) {
      const errMsg = "Auto-ERP Push ON hai par Default Project / ERP Source Name missing hai.";
      await prisma.lead.update({
        where: { id: lead.id },
        data: { erpSyncStatus: "FAILED", erpLastError: errMsg },
      });
      erpResult = { synced: false, error: errMsg };
    } else {
      erpResult = await pushProviderLeadToStrategicErp(lead.id, {
        projectName: resolvedProject,
        erpSource: providerConfig.erpSource,
        erpSourceName: providerConfig.erpSourceName.trim(),
        erpSourceDescription: providerConfig.erpSourceDescription || providerConfig.displayName,
      });
    }
  }

  const autoCrossPitch = await maybeAutoCrossPitchCrmLead(lead.id);

  return {
    accepted: true as const,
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
