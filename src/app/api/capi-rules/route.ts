import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import { prisma } from "@/lib/db";
import {
  deriveCrmStageFromFlags,
  ensureDefaultErpStatusRules,
  listErpStatusRulesWithFlags,
  saveErpStatusRuleSafe,
} from "@/lib/erp-return";

const ruleSchema = z.object({
  id: z.string().optional(),
  erpStatus: z.string().min(1).max(120),
  ruleType: z.enum(["STATUS", "ANALYSIS_PARAMETER"]).default("ANALYSIS_PARAMETER"),
  checkAnalysisParam: z.boolean().default(false),
  crmStage: z.enum(["RAW", "QUALIFIED", "CONVERTED", "DISQUALIFIED"]).default("RAW"),
  leadStage: z
    .enum([
      "DRAFT",
      "IN_PROGRESS",
      "META_QUALIFIED",
      "PROJECT_QUALIFIED",
      "JUNK",
      "SITE_VISITED",
      "BOOKED",
      "NOT_INTERESTED",
    ])
    .optional(),
  metaQualify: z.boolean().default(false),
  projectQualify: z.boolean().default(false),
  isJunk: z.boolean().default(false),
  sendToCapi: z.boolean(),
  capiEventName: z.string().min(1).max(80).default("QualifiedLead"),
  description: z.string().max(300).optional().nullable(),
  isActive: z.boolean().default(true),
});

export async function GET() {
  await ensureDefaultErpStatusRules();
  const rules = await listErpStatusRulesWithFlags();
  return NextResponse.json({ rules });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = ruleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;
  const cleanedStatus = data.erpStatus.trim();
  const isCheckParamMode = data.ruleType === "STATUS" && data.checkAnalysisParam;
  const isNotInterestedCheck =
    isCheckParamMode &&
    ["not interested", "ni"].includes(cleanedStatus.toLowerCase());
  const effectiveJunk = !isCheckParamMode && (data.isJunk || data.leadStage === "JUNK");
  const effectiveProjectQualify =
    !isCheckParamMode &&
    !effectiveJunk &&
    (data.projectQualify ||
      data.leadStage === "PROJECT_QUALIFIED" ||
      data.leadStage === "SITE_VISITED" ||
      data.leadStage === "BOOKED");
  const effectiveMetaQualify =
    !isCheckParamMode &&
    !effectiveJunk &&
    !effectiveProjectQualify &&
    (data.metaQualify || data.leadStage === "META_QUALIFIED");
  const resolvedStage = isCheckParamMode
    ? isNotInterestedCheck
      ? "DISQUALIFIED"
      : "RAW"
    : deriveCrmStageFromFlags({
        metaQualify: effectiveMetaQualify,
        projectQualify: effectiveProjectQualify,
        isJunk: effectiveJunk,
        leadStage: data.leadStage,
        currentStage: data.crmStage,
      });
  const resolvedSendToCapi =
    !isCheckParamMode && !effectiveJunk && (effectiveMetaQualify || effectiveProjectQualify);

  try {
    const rule = await saveErpStatusRuleSafe({
      id: data.id,
      erpStatus: cleanedStatus,
      ruleType: data.ruleType,
      checkAnalysisParam: isCheckParamMode,
      crmStage: resolvedStage,
      leadStage: isCheckParamMode
        ? isNotInterestedCheck
          ? "NOT_INTERESTED"
          : "IN_PROGRESS"
        : data.leadStage,
      metaQualify: effectiveMetaQualify,
      projectQualify: effectiveProjectQualify,
      isJunk: effectiveJunk,
      sendToCapi: resolvedSendToCapi,
      capiEventName: data.capiEventName.trim(),
      description: data.description?.trim() ?? null,
      isActive: data.isActive,
    });

    invalidateAllDashboardCaches();
    return NextResponse.json({ ok: true, rule });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save ERP rule";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }
  await prisma.erpStatusRule.delete({ where: { id } });
  invalidateAllDashboardCaches();
  return NextResponse.json({ ok: true });
}
