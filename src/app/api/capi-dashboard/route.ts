import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  ensureDefaultErpStatusRules,
  isCapiAutoPushPaused,
  isErpWebhookKeyRequired,
  listErpStatusRulesWithFlags,
  setCapiAutoPushPaused,
  setErpWebhookKeyRequired,
} from "@/lib/erp-return";
import { getSessionConnectionId } from "@/lib/session";

export async function GET(request: NextRequest) {
  await ensureDefaultErpStatusRules();
  const [capiAutoPushPaused, erpWebhookRequireKey] = await Promise.all([
    isCapiAutoPushPaused(),
    isErpWebhookKeyRequired(),
  ]);

  const { searchParams } = new URL(request.url);
  const search = searchParams.get("search")?.trim() ?? "";
  const erpStatusFilter = searchParams.get("erpStatus")?.trim() ?? "";
  const verificationFilter = searchParams.get("verification")?.trim() ?? "";
  const capiFilter = searchParams.get("capiStatus")?.trim() ?? "";
  const onlyErpUpdated = searchParams.get("onlyErpUpdated") === "true";

  const sessionConnectionId = await getSessionConnectionId();
  const nonProviderScope = {
    OR: [{ platform: null }, { NOT: { platform: { startsWith: "PROVIDER:" } } }],
  };
  const scopeWhere = sessionConnectionId
    ? { connectionId: sessionConnectionId, ...nonProviderScope }
    : nonProviderScope;

  const andConditions: Array<Record<string, unknown>> = [];
  if (onlyErpUpdated) {
    andConditions.push({ erpStatus: { not: null } });
  }
  if (erpStatusFilter) {
    andConditions.push({ erpStatus: erpStatusFilter });
  }
  if (verificationFilter) {
    andConditions.push({ erpVerificationStatus: verificationFilter });
  }
  if (capiFilter) {
    andConditions.push({ capiSyncStatus: capiFilter });
  }
  if (search) {
    andConditions.push({
      OR: [
        { name: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
        { phone10Digit: { contains: search } },
        { leadgenId: { contains: search } },
        { erpLeadId: { contains: search, mode: "insensitive" } },
        { erpProjectName: { contains: search, mode: "insensitive" } },
        { erpStatus: { contains: search, mode: "insensitive" } },
        { erpLeadStage: { contains: search, mode: "insensitive" } },
        { erpAnalysisParam: { contains: search, mode: "insensitive" } },
        { campaignName: { contains: search, mode: "insensitive" } },
      ],
    });
  }

  const [leads, rules, formMappings, recentErpWebhooks, erpUpdatedCount, verifiedCount, capiSyncedCount, capiFailedCount] =
    await Promise.all([
      prisma.lead.findMany({
        where: {
          AND: [scopeWhere, ...andConditions],
        },
        orderBy: [{ erpStatusUpdatedAt: "desc" }, { metaCreatedTime: "desc" }, { createdAt: "desc" }],
        take: 100,
        select: {
          id: true,
          leadgenId: true,
          name: true,
          phone: true,
          phone10Digit: true,
          email: true,
          formId: true,
          campaignName: true,
          platform: true,
          status: true,
          erpLeadId: true,
          erpStatus: true,
          erpLeadStage: true,
          erpAnalysisParam: true,
          erpProjectName: true,
          erpStatusUpdatedAt: true,
          erpVerificationStatus: true,
          erpVerificationNotes: true,
          capiSyncStatus: true,
          capiInDlq: true,
          capiLastError: true,
          capiSyncedAt: true,
          capiEventsSent: true,
          metaCreatedTime: true,
          createdAt: true,
        },
      }),
      listErpStatusRulesWithFlags(),
      prisma.metaFormMapping.findMany({
        select: { formId: true, projectName: true, formName: true },
      }),
      prisma.webhookLog.findMany({
        where: { source: "ERP" },
        orderBy: { receivedAt: "desc" },
        take: 50,
      }),
      prisma.lead.count({
        where: { AND: [scopeWhere, { erpStatus: { not: null } }] },
      }),
      prisma.lead.count({
        where: { AND: [scopeWhere, { erpVerificationStatus: "VERIFIED" }] },
      }),
      prisma.lead.count({
        where: { AND: [scopeWhere, { capiSyncStatus: "SYNCED" }] },
      }),
      prisma.lead.count({
        where: { AND: [scopeWhere, { capiSyncStatus: "FAILED" }] },
      }),
    ]);

  const formProjectMap = new Map(
    formMappings.map((m) => [m.formId, { projectName: m.projectName, formName: m.formName }])
  );
  const ruleByStatus = new Map(rules.map((r) => [r.erpStatus.toLowerCase(), r]));

  const enrichedLeads = leads.map((l) => {
    const mappedForm = l.formId ? formProjectMap.get(l.formId) : null;
    const ruleKey = l.erpAnalysisParam ?? l.erpLeadStage ?? l.erpStatus;
    const rule = ruleKey ? ruleByStatus.get(ruleKey.toLowerCase()) ?? null : null;
    return {
      ...l,
      mappedProjectName: mappedForm?.projectName ?? l.erpProjectName ?? null,
      mappedFormName: mappedForm?.formName ?? null,
      ruleMatched: rule
        ? {
            erpStatus: rule.erpStatus,
            crmStage: rule.crmStage,
            sendToCapi: rule.sendToCapi,
            capiEventName: rule.capiEventName,
          }
        : null,
    };
  });

  const unmatchedWebhooks = recentErpWebhooks.filter(
    (w) => w.status === "FAILED" || w.status === "REJECTED"
  );

  return NextResponse.json({
    summary: {
      erpUpdatedCount,
      verifiedCount,
      capiSyncedCount,
      capiFailedCount,
      activeCapiRulesCount: rules.filter((r) => r.isActive && r.sendToCapi).length,
      unmatchedWebhookCount: unmatchedWebhooks.length,
      capiAutoPushPaused,
      erpWebhookRequireKey,
    },
    leads: enrichedLeads,
    rules,
    recentErpWebhooks,
  });
}

export async function PATCH(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    capiAutoPushPaused?: boolean;
    erpWebhookRequireKey?: boolean;
  };
  if (
    typeof body.capiAutoPushPaused !== "boolean" &&
    typeof body.erpWebhookRequireKey !== "boolean"
  ) {
    return NextResponse.json(
      { error: "Provide capiAutoPushPaused or erpWebhookRequireKey boolean" },
      { status: 400 }
    );
  }

  const out: {
    ok: boolean;
    capiAutoPushPaused?: boolean;
    erpWebhookRequireKey?: boolean;
  } = { ok: true };

  if (typeof body.capiAutoPushPaused === "boolean") {
    out.capiAutoPushPaused = await setCapiAutoPushPaused(body.capiAutoPushPaused);
  }
  if (typeof body.erpWebhookRequireKey === "boolean") {
    out.erpWebhookRequireKey = await setErpWebhookKeyRequired(body.erpWebhookRequireKey);
  }

  return NextResponse.json(out);
}
