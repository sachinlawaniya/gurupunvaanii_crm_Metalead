import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import { getEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  isProviderWebhookKeyRequired,
  logProviderWebhookHit,
  processIncomingProviderLead,
} from "@/lib/provider-webhook";

function normalizeKeyName(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
    if (typeof val === "number") return String(val);
  }
  const targets = new Set(keys.map(normalizeKeyName));
  for (const [k, val] of Object.entries(obj)) {
    if (k.startsWith("_")) continue;
    if (!targets.has(normalizeKeyName(k))) continue;
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
    if (typeof val === "number") return String(val);
  }
  return undefined;
}

function safeSecretMatch(provided: string | null | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided.trim(), "utf8");
  const b = Buffer.from(expected.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function unwrapNestedObject(val: unknown, depth = 0): Record<string, unknown> {
  if (depth > 3) return {};
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return unwrapNestedObject(JSON.parse(trimmed), depth + 1);
      } catch {
        // ignore nested JSON parse error
      }
    }
    return trimmed ? { _rawText: trimmed.slice(0, 1000) } : {};
  }
  if (Array.isArray(val) && val.length > 0) {
    return unwrapNestedObject(val[0], depth + 1);
  }
  if (!val || typeof val !== "object") return {};
  const obj = val as Record<string, unknown>;
  for (const wrapperKey of ["data", "lead", "payload", "body", "call_details"]) {
    const inner = obj[wrapperKey];
    if (inner && (typeof inner === "object" || typeof inner === "string")) {
      const unwrapped = unwrapNestedObject(inner, depth + 1);
      if (Object.keys(unwrapped).length > 0) {
        return { ...obj, ...unwrapped };
      }
    }
  }
  return obj;
}

async function parsePayload(request: NextRequest): Promise<{
  merged: Record<string, unknown>;
  queryKeys: string[];
  bodyKeys: string[];
}> {
  const url = new URL(request.url);
  const queryObj: Record<string, unknown> = Object.fromEntries(url.searchParams.entries());
  const queryKeys = Object.keys(queryObj);
  if (request.method === "GET") {
    return { merged: queryObj, queryKeys, bodyKeys: [] };
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  let bodyObj: Record<string, unknown> = {};

  if (contentType.includes("multipart/form-data")) {
    try {
      const fd = await request.formData();
      const entries: Record<string, unknown> = {};
      fd.forEach((v, k) => {
        entries[k] = typeof v === "string" ? v : v.name;
      });
      bodyObj = entries;
    } catch {
      bodyObj = { _parseError: "Failed to parse multipart/form-data" };
    }
  } else {
    const text = (await request.text().catch(() => "")).trim();
    if (text) {
      if (contentType.includes("application/x-www-form-urlencoded")) {
        bodyObj = Object.fromEntries(new URLSearchParams(text).entries());
      } else {
        try {
          bodyObj = unwrapNestedObject(JSON.parse(text));
        } catch {
          if (text.includes("=")) {
            bodyObj = Object.fromEntries(new URLSearchParams(text).entries());
          } else {
            bodyObj = { _rawText: text.slice(0, 1000) };
          }
        }
      }
    }
  }

  return {
    merged: { ...queryObj, ...bodyObj },
    queryKeys,
    bodyKeys: Object.keys(bodyObj),
  };
}

function sanitizeRawPayload(rawObj: Record<string, unknown>): Record<string, unknown> {
  const redacted = new Set(["key", "secret", "token", "api_key", "apikey"]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    out[k] = redacted.has(k.toLowerCase()) ? "***" : v;
  }
  return out;
}

async function handleProviderWebhook(request: NextRequest) {
  const startedAt = Date.now();
  const env = getEnv();
  const url = new URL(request.url);
  const { merged, queryKeys, bodyKeys } = await parsePayload(request);

  // If GET request has no provider/lead payload params, return endpoint health info
  if (request.method === "GET" && Object.keys(merged).length === 0) {
    return NextResponse.json({
      ok: true,
      endpoint: "/api/webhooks/providers",
      message:
        "Unified Provider Webhook is active. Pass provider (kenyt / mcube / channel_partner / custom) along with mobile/phone & name.",
    });
  }

  const keyRequired = await isProviderWebhookKeyRequired();
  const querySecret = url.searchParams.get("key") ?? url.searchParams.get("secret");
  const headerSecret = request.headers.get("x-webhook-secret") ?? request.headers.get("x-api-key");
  const expectedSecret = env.ERP_RETURN_WEBHOOK_SECRET;

  const hasValidSecret = Boolean(
    expectedSecret &&
      (safeSecretMatch(querySecret, expectedSecret) || safeSecretMatch(headerSecret, expectedSecret))
  );

  const sanitizedLogPayload = {
    ...sanitizeRawPayload(merged),
    _request: {
      method: request.method,
      queryKeys,
      bodyKeys,
      contentType: request.headers.get("content-type") ?? "",
    },
  };

  if (keyRequired && !hasValidSecret) {
    await logProviderWebhookHit({
      eventType: "PROVIDER_WEBHOOK_REJECTED",
      signatureValid: false,
      status: "REJECTED",
      httpStatus: 401,
      latencyMs: Date.now() - startedAt,
      rawPayload: sanitizedLogPayload,
      errorMessage: "Invalid or missing webhook secret key",
    });
    return NextResponse.json({ error: "Invalid webhook key" }, { status: 401 });
  }

  const providerName =
    pickString(merged, [
      "provider",
      "provider_name",
      "source_provider",
      "vendor",
      "partner",
    ]) ??
    pickString(merged, ["source"]) ??
    "strategicerp";
  const mobile = pickString(merged, [
    "mobile",
    "phone",
    "phone_number",
    "caller_number",
    "callernumber",
    "customer_number",
    "contact",
    "contact_number",
    "whatsapp",
  ]);
  const email = pickString(merged, ["email", "email_id", "customer_email"]);
  const name = pickString(merged, [
    "name",
    "full_name",
    "customer_name",
    "caller_name",
    "lead_name",
  ]);
  const projectName = pickString(merged, [
    "project_name",
    "project",
    "property",
    "property_name",
  ]);
  const campaignName = pickString(merged, ["campaign_name", "campaign"]);
  const erpSource = pickString(merged, ["source", "erp_source", "erpsource", "lead_source"]);
  const erpSourceName = pickString(merged, [
    "Source Name",
    "source_name",
    "erp_source_name",
    "erpsourcename",
  ]);
  const erpSourceDescription = pickString(merged, [
    "source_description",
    "souurce_description",
    "sourc_description",
    "erp_source_description",
    "erpsourcedescription",
    "source_desc",
    "souurce_desc",
    "description",
  ]);
  const receivedDateTime = pickString(merged, [
    "createdAt_time",
    "created_at_time",
    "date_time",
    "datetime",
    "created_at",
    "call_time",
    "call_date",
    "date",
    "time",
    "timestamp",
    "submitted_at",
  ]);
  const incomingStatus = pickString(merged, ["status", "erp_status", "lead_status"]);
  const city = pickString(merged, ["city", "location"]);
  const comments = pickString(merged, ["comments", "remarks", "notes", "message", "summary"]);
  const externalId = pickString(merged, [
    "external_id",
    "lead_id",
    "call_id",
    "callid",
    "chat_id",
    "session_id",
    "id",
  ]);

  const skipExtraKeys = new Set([
    "key",
    "secret",
    "token",
    "api_key",
    "apikey",
    "provider",
    "provider_name",
    "source_provider",
    "vendor",
    "partner",
    "mobile",
    "phone",
    "phone_number",
    "caller_number",
    "callernumber",
    "customer_number",
    "contact",
    "contact_number",
    "whatsapp",
    "email",
    "email_id",
    "customer_email",
    "name",
    "full_name",
    "customer_name",
    "caller_name",
    "lead_name",
    "project_name",
    "project",
    "property",
    "property_name",
    "city",
    "location",
    "comments",
    "remarks",
    "notes",
    "message",
    "summary",
  ]);

  const extraFields: Record<string, string> = {};
  for (const [k, v] of Object.entries(merged)) {
    if (k.startsWith("_") || skipExtraKeys.has(k.toLowerCase())) continue;
    if (v !== null && v !== undefined && String(v).trim() !== "") {
      extraFields[k] = typeof v === "object" ? JSON.stringify(v) : String(v).trim();
    }
  }

  try {
    const result = await processIncomingProviderLead({
      provider: providerName,
      externalId,
      name,
      mobile,
      email,
      projectName,
      campaignName,
      city,
      comments,
      erpSource: erpSource,
      erpSourceName: erpSourceName,
      erpSourceDescription: erpSourceDescription,
      incomingStatus,
      receivedDateTime,
      extraFields,
      rawPayload: sanitizedLogPayload,
    });

    if (!result.accepted) {
      await logProviderWebhookHit({
        eventType: "PROVIDER_WEBHOOK_REJECTED",
        pageId: result.providerConfig.providerKey,
        signatureValid: hasValidSecret || !keyRequired,
        status: "REJECTED",
        httpStatus: 400,
        latencyMs: Date.now() - startedAt,
        rawPayload: sanitizedLogPayload,
        errorMessage: result.reason,
      });
      return NextResponse.json({ error: result.reason }, { status: 400 });
    }

    await logProviderWebhookHit({
      eventType:
        result.action === "SKIPPED_NO_MATCH"
          ? "PROVIDER_DM_NO_MATCH"
          : `PROVIDER_${result.providerConfig.providerKey.toUpperCase()}_${result.action}`,
      leadgenId: result.lead?.leadgenId ?? null,
      pageId: result.providerConfig.providerKey,
      signatureValid: hasValidSecret || !keyRequired,
      status: "PROCESSED",
      httpStatus: 200,
      latencyMs: Date.now() - startedAt,
      rawPayload: sanitizedLogPayload,
      errorMessage: result.action === "SKIPPED_NO_MATCH" ? result.reason : null,
    });

    invalidateAllDashboardCaches();

    return NextResponse.json({
      ok: true,
      action: result.action,
      message: result.reason,
      provider: result.providerConfig.displayName,
      providerKey: result.providerConfig.providerKey,
      leadId: result.lead?.id ?? null,
      leadgenId: result.lead?.leadgenId ?? null,
      erpSyncStatus: result.erpResult.synced
        ? "SYNCED"
        : result.erpResult.error
          ? "FAILED"
          : "SKIPPED",
      erpLeadId: result.erpResult.erpLeadId ?? null,
      erpError: result.erpResult.error ?? null,
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Failed to process provider webhook";
    logger.error({ err }, "Provider webhook error");
    await logProviderWebhookHit({
      eventType: "PROVIDER_WEBHOOK_ERROR",
      signatureValid: hasValidSecret || !keyRequired,
      status: "FAILED",
      httpStatus: 500,
      latencyMs: Date.now() - startedAt,
      rawPayload: sanitizedLogPayload,
      errorMessage: errMsg,
    });
    return NextResponse.json({ error: errMsg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return handleProviderWebhook(request);
}

export async function GET(request: NextRequest) {
  return handleProviderWebhook(request);
}
