import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { processIncomingErpStatus } from "@/lib/erp-return";
import { logger } from "@/lib/logger";

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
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

function sanitizePayloadForLog(rawObj: Record<string, unknown>): Record<string, unknown> {
  const redactedKeys = new Set(["key", "secret", "token", "api_key", "apikey"]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    out[k] = redactedKeys.has(k.toLowerCase()) ? "***" : v;
  }
  return out;
}

async function handleErpWebhook(
  request: NextRequest,
  rawObj: Record<string, unknown>
) {
  const startedAt = Date.now();
  const rawSecret = getEnv().ERP_RETURN_WEBHOOK_SECRET;
  const expectedSecret =
    rawSecret && !rawSecret.startsWith("your_") ? rawSecret.trim() : undefined;

  if (!expectedSecret) {
    return NextResponse.json(
      { error: "ERP_RETURN_WEBHOOK_SECRET is not configured on the server." },
      { status: 503 }
    );
  }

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
    urlParams.get("token");

  if (!safeSecretMatch(providedSecret, expectedSecret)) {
    return NextResponse.json(
      { error: "Unauthorized: invalid or missing webhook key." },
      { status: 401 }
    );
  }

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

  const safeRawPayload = sanitizePayloadForLog(rawObj);
  const parsed = normalizedErpSchema.safeParse(candidate);
  if (!parsed.success) {
    const errText =
      "Rejected: mobile, project_name, and at least one of status or analysis_parameter are required.";
    await prisma.webhookLog
      .create({
        data: {
          source: "ERP",
          eventType: "erp_validation_failed",
          leadgenId: candidate.mobile ?? candidate.projectName ?? null,
          signatureValid: true,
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
      signatureValid: true,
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
    },
    "Processed StrategicERP return webhook"
  );

  return NextResponse.json(
    {
      ok: result.matched,
      ...result,
    },
    { status: httpStatus }
  );
}

/**
 * StrategicERP Return Webhook (POST JSON/form or GET query params)
 * Receives Name, Project Name, Source Name, Mobile No, and ERP Status -> verifies parameters -> updates stage -> sends CAPI per configurable rules.
 */
export async function POST(request: NextRequest) {
  const contentType = request.headers.get("content-type") ?? "";
  let rawObj: Record<string, unknown> = {};

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const text = await request.text();
    const params = new URLSearchParams(text);
    rawObj = Object.fromEntries(params.entries());
  } else {
    try {
      rawObj = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Invalid JSON or form payload" }, { status: 400 });
    }
  }

  return handleErpWebhook(request, rawObj);
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawObj = Object.fromEntries(searchParams.entries());
  return handleErpWebhook(request, rawObj);
}
