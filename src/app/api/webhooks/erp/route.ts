import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { extractLeadIdFromRemarks, processIncomingErpStatus } from "@/lib/erp-return";
import { logger } from "@/lib/logger";

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
    if (typeof val === "number") return String(val);
  }
  return undefined;
}

const normalizedErpSchema = z.object({
  name: z.string().optional(),
  projectName: z.string().optional(),
  sourceName: z.string().optional(),
  mobile: z.string().optional(),
  erpStatus: z.string().min(1, "ERP status / analysis_parameter is required"),
  erpLeadId: z.string().optional(),
  leadgenId: z.string().optional(),
  remarks: z.string().optional(),
  value: z.number().nonnegative().optional(),
  currency: z.string().length(3).optional(),
});

function safeSecretMatch(provided: string | null | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided.trim(), "utf8");
  const b = Buffer.from(expected.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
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
    erpStatus: pickString(rawObj, [
      "analysis_parameter",
      "analysisParameter",
      "parameter",
      "status",
      "erp_status",
      "erpStatus",
      "stage",
      "lead_status",
    ]),
    erpLeadId: pickString(rawObj, ["erp_lead_id", "erpLeadId", "lead_id", "ref_no", "id"]),
    leadgenId: pickString(rawObj, ["leadgen_id", "leadgenId", "meta_lead_id"]),
    remarks: pickString(rawObj, ["remarks", "notes", "comments", "customercomments"]),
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
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  // Strict guard: block posts that omit BOTH unique Lead ID AND project_name
  const hasUniqueId = Boolean(
    parsed.data.leadgenId?.trim() ||
      parsed.data.erpLeadId?.trim() ||
      extractLeadIdFromRemarks(parsed.data.remarks)
  );
  if (!hasUniqueId && (!parsed.data.mobile?.trim() || !parsed.data.projectName?.trim())) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Rejected: Send (mobile + project_name) or a unique identifier (erp_lead_id / leadgen_id). Posts without project_name or unique ID are blocked to prevent cross-project/campaign confusion.",
      },
      { status: 400 }
    );
  }

  const webhookLog = await prisma.webhookLog.create({
    data: {
      source: "ERP",
      eventType: `erp_status_${parsed.data.erpStatus.toLowerCase().slice(0, 40)}`,
      leadgenId: parsed.data.leadgenId ?? parsed.data.erpLeadId ?? parsed.data.mobile ?? null,
      signatureValid: true,
      status: "QUEUED",
      httpStatus: 200,
      rawPayload: rawObj as object,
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
      verificationStatus: result.verificationStatus,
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
 * Receives Name, Project Name, Mobile No, and ERP Status -> verifies parameters -> updates stage -> sends CAPI per configurable rules.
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
