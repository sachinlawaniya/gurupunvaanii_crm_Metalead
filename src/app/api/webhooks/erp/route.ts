import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { isErpWebhookKeyRequired, processIncomingErpStatus } from "@/lib/erp-return";
import { logger } from "@/lib/logger";

function normalizeKeyName(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  const byExact = obj;
  for (const key of keys) {
    const val = byExact[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
    if (typeof val === "number") return String(val);
  }
  const normalizedTarget = new Set(keys.map(normalizeKeyName));
  for (const [k, val] of Object.entries(obj)) {
    if (k.startsWith("_")) continue;
    if (!normalizedTarget.has(normalizeKeyName(k))) continue;
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
    if (typeof val === "number") return String(val);
  }
  return undefined;
}

const normalizedErpSchema = z
  .object({
    name: z.string().optional(),
    projectName: z.string().min(1, "project_name is required"),
    sourceName: z.string().optional(),
    mobile: z.string().min(1, "mobile is required"),
    erpStatus: z.string().optional(),
    analysisParameter: z.string().optional(),
    value: z.number().nonnegative().optional(),
    currency: z.string().length(3).optional(),
  })
  .refine(
    (d) => Boolean(d.erpStatus?.trim() || d.analysisParameter?.trim()),
    "At least one of status or analysis_parameter is required"
  );

function safeSecretMatch(provided: string | null | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided.trim(), "utf8");
  const b = Buffer.from(expected.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sanitizePayloadForLog(
  rawObj: Record<string, unknown>,
  meta?: {
    method: string;
    contentType: string;
    contentLength?: string | null;
    rawBodyLength: number;
    userAgent?: string | null;
    queryKeys?: string[];
    bodyKeys?: string[];
    authMode?: string;
    keyProvided?: boolean;
    keyRequired?: boolean;
  }
): Record<string, unknown> {
  const redactedKeys = new Set(["key", "secret", "token", "api_key", "apikey"]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    out[k] = redactedKeys.has(k.toLowerCase()) ? "***" : v;
  }
  if (meta) {
    out._request = meta;
  }
  return out;
}

function unwrapNestedObject(val: unknown, depth = 0): Record<string, unknown> {
  if (depth > 3) return {};
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return unwrapNestedObject(JSON.parse(trimmed), depth + 1);
      } catch {
        // ignore nested JSON parse failure
      }
    }
    return trimmed ? { _rawText: trimmed.slice(0, 1000) } : {};
  }
  if (Array.isArray(val) && val.length > 0) {
    return unwrapNestedObject(val[0], depth + 1);
  }
  if (!val || typeof val !== "object") return {};
  const obj = val as Record<string, unknown>;
  for (const wrapperKey of ["data", "lead", "payload", "body"]) {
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

async function parseIncomingRequestPayload(request: NextRequest): Promise<{
  merged: Record<string, unknown>;
  queryKeys: string[];
  bodyKeys: string[];
  rawBodyLength: number;
}> {
  const url = new URL(request.url);
  const queryObj: Record<string, unknown> = Object.fromEntries(url.searchParams.entries());
  const queryKeys = Object.keys(queryObj);
  if (request.method === "GET") {
    return { merged: queryObj, queryKeys, bodyKeys: [], rawBodyLength: 0 };
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  let bodyObj: Record<string, unknown> = {};
  let rawBodyLength = 0;

  if (contentType.includes("multipart/form-data")) {
    try {
      const fd = await request.formData();
      const entries: Record<string, unknown> = {};
      fd.forEach((v, k) => {
        entries[k] = typeof v === "string" ? v : v.name;
      });
      bodyObj = entries;
      rawBodyLength = Object.keys(entries).length;
    } catch {
      bodyObj = { _parseError: "Failed to parse multipart/form-data" };
    }
  } else {
    const text = (await request.text().catch(() => "")).trim();
    rawBodyLength = text.length;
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
      if (Object.keys(bodyObj).length === 0) {
        bodyObj = { _rawBodyPreview: text.slice(0, 1000) };
      }
    }
  }

  return {
    merged: { ...queryObj, ...bodyObj },
    queryKeys,
    bodyKeys: Object.keys(bodyObj),
    rawBodyLength,
  };
}

async function handleErpWebhook(
  request: NextRequest,
  rawObj: Record<string, unknown>,
  requestMeta: { queryKeys: string[]; bodyKeys: string[]; rawBodyLength: number }
) {
  const startedAt = Date.now();
  const rawSecret = getEnv().ERP_RETURN_WEBHOOK_SECRET;
  const expectedSecret =
    rawSecret && !rawSecret.startsWith("your_") ? rawSecret.trim() : undefined;

  const urlParams = new URL(request.url).searchParams;
  const bearerHeader = request.headers.get("authorization");
  const bearerToken = bearerHeader?.toLowerCase().startsWith("bearer ")
    ? bearerHeader.slice(7).trim()
    : null;

  const providedSecret =
    request.headers.get("x-erp-webhook-secret") ??
    request.headers.get("x-api-key") ??
    bearerToken ??
    urlParams.get("secret") ??
    urlParams.get("key") ??
    urlParams.get("token") ??
    pickString(rawObj, ["key", "secret", "token", "api_key"]);

  const keyRequired = await isErpWebhookKeyRequired();
  const hasValidKey = Boolean(
    providedSecret && expectedSecret && safeSecretMatch(providedSecret, expectedSecret)
  );
  const authMode = providedSecret
    ? hasValidKey
      ? "Key Verified"
      : "Invalid Key"
    : "No Key";

  const safeRawPayload = sanitizePayloadForLog(rawObj, {
    method: request.method,
    contentType: request.headers.get("content-type") ?? "none",
    contentLength: request.headers.get("content-length"),
    rawBodyLength: requestMeta.rawBodyLength,
    userAgent: request.headers.get("user-agent"),
    queryKeys: requestMeta.queryKeys,
    bodyKeys: requestMeta.bodyKeys,
    authMode,
    keyProvided: Boolean(providedSecret),
    keyRequired,
  });

  if (keyRequired && !hasValidKey) {
    const authErr = providedSecret
      ? "Unauthorized: invalid webhook secret key."
      : "Unauthorized: webhook secret key is required (strict mode ON).";
    await prisma.webhookLog
      .create({
        data: {
          source: "ERP",
          eventType: "erp_unauthorized",
          signatureValid: false,
          status: "REJECTED",
          httpStatus: 401,
          latencyMs: Date.now() - startedAt,
          errorMessage: authErr,
          rawPayload: safeRawPayload as object,
        },
      })
      .catch(() => {});

    return NextResponse.json(
      { ok: false, error: authErr, authMode },
      { status: 401 }
    );
  }

  const keyVerified = hasValidKey;

  const candidate = {
    name: pickString(rawObj, ["name", "clientname", "client_name", "lead_name", "full_name"]),
    projectName: pickString(rawObj, ["project_name", "projectName", "projectname", "project"]),
    sourceName: pickString(rawObj, [
      "source_name",
      "erp_source_name",
      "sourcename",
      "campaign",
      "campaign_name",
    ]),
    mobile: pickString(rawObj, ["mobile", "mobile_no", "mobilenumber", "phone", "phone_number"]),
    erpStatus: pickString(rawObj, ["status", "erp_status", "erpStatus", "lead_status", "stage"]),
    analysisParameter: pickString(rawObj, [
      "analysis_parameter",
      "analysisParameter",
      "parameter",
    ]),
    value:
      typeof rawObj.value === "number"
        ? rawObj.value
        : typeof rawObj.value === "string" && rawObj.value.trim()
          ? Number(rawObj.value)
          : undefined,
    currency: pickString(rawObj, ["currency"]),
  };

  const parsed = normalizedErpSchema.safeParse(candidate);
  if (!parsed.success) {
    const missingFields: string[] = [];
    if (!candidate.mobile) missingFields.push("mobile");
    if (!candidate.projectName) missingFields.push("project_name");
    if (!candidate.erpStatus && !candidate.analysisParameter) {
      missingFields.push("status or analysis_parameter");
    }
    const receivedKeys = Object.keys(safeRawPayload).filter((k) => k !== "_request");
    const errText = `Rejected: Missing [${missingFields.join(", ")}]. Received keys: [${receivedKeys.join(", ") || "none"}] via ${request.method} (${request.headers.get("content-type") ?? "no content-type"}).`;

    await prisma.webhookLog
      .create({
        data: {
          source: "ERP",
          eventType: "erp_validation_failed",
          leadgenId: candidate.mobile ?? candidate.projectName ?? null,
          signatureValid: keyVerified,
          status: "REJECTED",
          httpStatus: 400,
          latencyMs: Date.now() - startedAt,
          errorMessage: errText,
          rawPayload: safeRawPayload as object,
        },
      })
      .catch(() => {});

    return NextResponse.json(
      {
        ok: false,
        error: errText,
        missingFields,
        receivedKeys,
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const eventLabel = (parsed.data.erpStatus ?? parsed.data.analysisParameter ?? "update")
    .toLowerCase()
    .slice(0, 40);

  const webhookLog = await prisma.webhookLog.create({
    data: {
      source: "ERP",
      eventType: `erp_status_${eventLabel}`,
      leadgenId: parsed.data.mobile,
      signatureValid: keyVerified,
      status: "QUEUED",
      httpStatus: 200,
      rawPayload: safeRawPayload as object,
    },
  });

  const result = await processIncomingErpStatus({
    ...parsed.data,
    rawPayload: rawObj,
  });

  const httpStatus = result.matched
    ? 200
    : result.verificationStatus === "AMBIGUOUS"
      ? 409
      : 404;

  await prisma.webhookLog.update({
    where: { id: webhookLog.id },
    data: {
      leadgenId: result.leadgenId ?? webhookLog.leadgenId,
      status: result.matched ? "PROCESSED" : "FAILED",
      httpStatus,
      latencyMs: Date.now() - startedAt,
      errorMessage: result.matched ? null : result.verificationNotes,
    },
  });

  logger.info(
    {
      matched: result.matched,
      leadgenId: result.leadgenId,
      erpStatus: parsed.data.erpStatus,
      analysisParameter: parsed.data.analysisParameter,
      verificationStatus: result.verificationStatus,
      capiPaused: result.capiPaused,
      capiTriggered: result.capiTriggered,
      authMode,
      keyRequired,
    },
    "Processed StrategicERP return webhook"
  );

  invalidateAllDashboardCaches();

  return NextResponse.json(
    {
      ok: result.matched,
      authMode,
      keyRequired,
      ...result,
    },
    { status: httpStatus }
  );
}

/**
 * StrategicERP Return Webhook (POST JSON / form-urlencoded / multipart / raw or GET query params)
 * Receives Name, Project Name, Source Name, Mobile No, Status, and Analysis Parameter -> verifies parameters -> updates stage.
 */
export async function POST(request: NextRequest) {
  const { merged, queryKeys, bodyKeys, rawBodyLength } = await parseIncomingRequestPayload(request);
  return handleErpWebhook(request, merged, { queryKeys, bodyKeys, rawBodyLength });
}

export async function GET(request: NextRequest) {
  const { merged, queryKeys, bodyKeys, rawBodyLength } = await parseIncomingRequestPayload(request);
  return handleErpWebhook(request, merged, { queryKeys, bodyKeys, rawBodyLength });
}
