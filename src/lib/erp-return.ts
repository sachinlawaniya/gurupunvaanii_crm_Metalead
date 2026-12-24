import { randomUUID } from "crypto";
import { Lead, LeadStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { enqueueCapiSync } from "@/lib/queues";
import { pingRedisOnce } from "@/lib/redis";
import { deliverCapiEventForLead } from "@/lib/capi-sync";
import { logger } from "@/lib/logger";

export const CAPI_PAUSE_SETTING_KEY = "capi_auto_push_paused";
export const ERP_WEBHOOK_KEY_SETTING_KEY = "erp_webhook_require_key";

export async function isCapiAutoPushPaused(): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({
    where: { key: CAPI_PAUSE_SETTING_KEY },
  });
  // Default to PAUSED (true) until explicitly resumed for manual review safety
  return row ? row.value !== "false" : true;
}

export async function setCapiAutoPushPaused(paused: boolean): Promise<boolean> {
  await prisma.appSetting.upsert({
    where: { key: CAPI_PAUSE_SETTING_KEY },
    create: { key: CAPI_PAUSE_SETTING_KEY, value: paused ? "true" : "false" },
    update: { value: paused ? "true" : "false" },
  });
  return paused;
}

export async function isErpWebhookKeyRequired(): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({
    where: { key: ERP_WEBHOOK_KEY_SETTING_KEY },
  });
  // Default to false (accepts both keyed & key-free calls) until strict toggle is enabled
  return row ? row.value === "true" : false;
}

export async function setErpWebhookKeyRequired(required: boolean): Promise<boolean> {
  await prisma.appSetting.upsert({
    where: { key: ERP_WEBHOOK_KEY_SETTING_KEY },
    create: { key: ERP_WEBHOOK_KEY_SETTING_KEY, value: required ? "true" : "false" },
    update: { value: required ? "true" : "false" },
  });
  return required;
}

export interface IncomingErpReturnPayload {
  name?: string | null;
  projectName?: string | null;
  sourceName?: string | null;
  mobile?: string | null;
  erpStatus?: string | null;
  analysisParameter?: string | null;
  value?: number | null;
  currency?: string | null;
  rawPayload?: unknown;
}

export function deriveCrmStageFromFlags(input: {
  metaQualify: boolean;
  projectQualify: boolean;
  isJunk: boolean;
  currentStage?: LeadStatus;
}): LeadStatus {
  if (input.isJunk) return "DISQUALIFIED";
  if (input.currentStage === "CONVERTED" && (input.metaQualify || input.projectQualify)) {
    return "CONVERTED";
  }
  if (input.metaQualify || input.projectQualify) return "QUALIFIED";
  return "RAW";
}

const CROSS_PROJECT_OR_MISMATCH_PARAMS = new Set([
  "cross pitched to other gpp project",
  "booked in other project",
  "booked in other gpp project",
  "price mismatch",
  "property mismatch",
]);

export function defaultFlagsForRule(erpStatus: string, crmStage: LeadStatus, sendToCapi: boolean) {
  if (crmStage === "DISQUALIFIED") {
    return { metaQualify: false, projectQualify: false, isJunk: true };
  }
  if (crmStage === "CONVERTED") {
    return { metaQualify: true, projectQualify: true, isJunk: false };
  }
  if (crmStage === "QUALIFIED") {
    const isCrossOrMismatch = CROSS_PROJECT_OR_MISMATCH_PARAMS.has(erpStatus.trim().toLowerCase());
    return {
      metaQualify: sendToCapi || true,
      projectQualify: !isCrossOrMismatch,
      isJunk: false,
    };
  }
  return { metaQualify: false, projectQualify: false, isJunk: false };
}

export const DEFAULT_ERP_STATUS_RULES: Array<{
  erpStatus: string;
  crmStage: LeadStatus;
  sendToCapi: boolean;
  capiEventName: string;
  description: string;
}> = [
  // Exact StrategicERP Analysis Parameter Master (Qualified = TRUE & Pushed to Meta = TRUE)
  {
    erpStatus: "Just Exploring",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Re-Open",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Site Visited",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Plan Dropped",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Looking for commercial property",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Cross Pitched to Other GPP Project",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Immediate Possession",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Booked in other project",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Investment",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Pre Launch",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Inventory Issue",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Booked In Other GPP Project",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Price mismatch",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Property Mismatch",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter (Inactive in ERP) • Qualified: TRUE • Push to Meta: TRUE",
  },

  // Exact StrategicERP Analysis Parameter Master (Pushed to Meta = FALSE)
  {
    erpStatus: "Call Disconnected",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "1st RNR",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "2nd RNR",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "3rd RNR",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "RNR",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter (Inactive in ERP) • Push to Meta: FALSE",
  },
  {
    erpStatus: "Continues RNR",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "Didn't Disclose",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "In Progress",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "Channel Partner Enquiry",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "Duplicate Lead",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "Marketing Enquiry",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "Junk Lead",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "Not Interested",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter (Inactive in ERP) • Push to Meta: FALSE",
  },
  {
    erpStatus: "Location Mismatch",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "Wrong Number",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },

  // Standard ERP Lead Stages & Conversions
  {
    erpStatus: "Interested",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Open ERP follow-up bucket (includes RNR) — wait for Analysis Parameter or Milestone Status",
  },
  {
    erpStatus: "Site Visit Scheduled",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Site visit booked in StrategicERP",
  },
  {
    erpStatus: "Site Visit Done",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Customer visited the project site",
  },
  {
    erpStatus: "Qualified",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Explicitly marked Qualified in ERP",
  },
  {
    erpStatus: "Booked",
    crmStage: "CONVERTED",
    sendToCapi: true,
    capiEventName: "Purchase",
    description: "Unit booked / converted in ERP",
  },
  {
    erpStatus: "Converted",
    crmStage: "CONVERTED",
    sendToCapi: true,
    capiEventName: "Purchase",
    description: "Explicitly marked Converted in ERP",
  },
  {
    erpStatus: "Won",
    crmStage: "CONVERTED",
    sendToCapi: true,
    capiEventName: "Purchase",
    description: "Deal closed / won in ERP",
  },
  {
    erpStatus: "Follow Up",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Ongoing follow-up — not yet qualified for CAPI",
  },
  {
    erpStatus: "Draft",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Draft entry in ERP — exclude from CAPI",
  },
  {
    erpStatus: "Site Visit Pending",
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Site Visit Pending in ERP",
  },
  {
    erpStatus: "Send to Enquiry",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Send to Enquiry — pending qualification review",
  },
];

export async function ensureDefaultErpStatusRules() {
  const existing = await prisma.erpStatusRule.findMany({
    select: { erpStatus: true },
  });
  const existingLower = new Set(existing.map((r) => r.erpStatus.trim().toLowerCase()));
  const missing = DEFAULT_ERP_STATUS_RULES.filter(
    (r) => !existingLower.has(r.erpStatus.trim().toLowerCase())
  ).map((r) => ({
    ...r,
    ...defaultFlagsForRule(r.erpStatus, r.crmStage, r.sendToCapi),
  }));
  if (missing.length === 0) return;

  try {
    await prisma.erpStatusRule.createMany({
      data: missing,
      skipDuplicates: true,
    });
  } catch {
    // Fallback when long-lived dev server has pre-migration PrismaClient cached in globalThis
    await prisma.erpStatusRule.createMany({
      data: missing.map(({ metaQualify: _m, projectQualify: _p, isJunk: _j, ...rest }) => rest),
      skipDuplicates: true,
    });
  }
}

export type ErpStatusRuleWithFlags = {
  id: string;
  erpStatus: string;
  crmStage: LeadStatus;
  metaQualify: boolean;
  projectQualify: boolean;
  isJunk: boolean;
  sendToCapi: boolean;
  capiEventName: string;
  description: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Loads ERP status rules including the boolean flags even if a dev server's
 * globalThis PrismaClient was cached before the 3 new columns were generated.
 */
export async function listErpStatusRulesWithFlags(): Promise<ErpStatusRuleWithFlags[]> {
  const rules = await prisma.erpStatusRule.findMany({
    orderBy: [{ sendToCapi: "desc" }, { erpStatus: "asc" }],
  });

  const needsRawFlags = rules.some(
    (r) => typeof (r as unknown as Record<string, unknown>).metaQualify !== "boolean"
  );
  if (!needsRawFlags) {
    return rules as unknown as ErpStatusRuleWithFlags[];
  }

  const rawRows = await prisma.$queryRaw<
    Array<{ id: string; metaQualify: boolean; projectQualify: boolean; isJunk: boolean }>
  >`SELECT "id", "metaQualify", "projectQualify", "isJunk" FROM "erp_status_rules"`;

  const flagMap = new Map(rawRows.map((row) => [row.id, row]));
  return rules.map((r) => {
    const flags = flagMap.get(r.id);
    return {
      ...(r as unknown as ErpStatusRuleWithFlags),
      metaQualify: Boolean(flags?.metaQualify),
      projectQualify: Boolean(flags?.projectQualify),
      isJunk: Boolean(flags?.isJunk),
    };
  });
}

/**
 * Persists an ERP status rule via Prisma and falls back to parameterized SQL
 * when dev HMR holds a stale PrismaClient schema in memory.
 */
export async function saveErpStatusRuleSafe(input: {
  id?: string;
  erpStatus: string;
  crmStage: LeadStatus;
  metaQualify: boolean;
  projectQualify: boolean;
  isJunk: boolean;
  sendToCapi: boolean;
  capiEventName: string;
  description: string | null;
  isActive: boolean;
}): Promise<ErpStatusRuleWithFlags> {
  const payload = {
    erpStatus: input.erpStatus,
    crmStage: input.crmStage,
    metaQualify: input.metaQualify,
    projectQualify: input.projectQualify,
    isJunk: input.isJunk,
    sendToCapi: input.sendToCapi,
    capiEventName: input.capiEventName,
    description: input.description,
    isActive: input.isActive,
  };

  try {
    const saved = input.id
      ? await prisma.erpStatusRule.update({
          where: { id: input.id },
          data: payload,
        })
      : await prisma.erpStatusRule.upsert({
          where: { erpStatus: input.erpStatus },
          update: payload,
          create: payload,
        });
    return {
      ...(saved as unknown as ErpStatusRuleWithFlags),
      metaQualify: Boolean((saved as unknown as Record<string, unknown>).metaQualify ?? input.metaQualify),
      projectQualify: Boolean((saved as unknown as Record<string, unknown>).projectQualify ?? input.projectQualify),
      isJunk: Boolean((saved as unknown as Record<string, unknown>).isJunk ?? input.isJunk),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isStaleDmmf =
      msg.includes("metaQualify") ||
      msg.includes("projectQualify") ||
      msg.includes("isJunk") ||
      msg.includes("Unknown argument");
    if (!isStaleDmmf) throw err;

    if (input.id) {
      const rows = await prisma.$queryRaw<ErpStatusRuleWithFlags[]>`
        UPDATE "erp_status_rules"
        SET
          "erpStatus" = ${input.erpStatus},
          "crmStage" = ${input.crmStage}::"LeadStatus",
          "metaQualify" = ${input.metaQualify},
          "projectQualify" = ${input.projectQualify},
          "isJunk" = ${input.isJunk},
          "sendToCapi" = ${input.sendToCapi},
          "capiEventName" = ${input.capiEventName},
          "description" = ${input.description},
          "isActive" = ${input.isActive},
          "updatedAt" = NOW()
        WHERE "id" = ${input.id}
        RETURNING "id", "erpStatus", "crmStage", "metaQualify", "projectQualify", "isJunk", "sendToCapi", "capiEventName", "description", "isActive", "createdAt", "updatedAt"
      `;
      if (rows[0]) return rows[0];
      throw new Error(`Rule id ${input.id} not found`);
    }

    const newId = `c${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    const rows = await prisma.$queryRaw<ErpStatusRuleWithFlags[]>`
      INSERT INTO "erp_status_rules" (
        "id", "erpStatus", "crmStage", "metaQualify", "projectQualify", "isJunk",
        "sendToCapi", "capiEventName", "description", "isActive", "createdAt", "updatedAt"
      )
      VALUES (
        ${newId}, ${input.erpStatus}, ${input.crmStage}::"LeadStatus",
        ${input.metaQualify}, ${input.projectQualify}, ${input.isJunk},
        ${input.sendToCapi}, ${input.capiEventName}, ${input.description}, ${input.isActive},
        NOW(), NOW()
      )
      ON CONFLICT ("erpStatus") DO UPDATE SET
        "crmStage" = EXCLUDED."crmStage",
        "metaQualify" = EXCLUDED."metaQualify",
        "projectQualify" = EXCLUDED."projectQualify",
        "isJunk" = EXCLUDED."isJunk",
        "sendToCapi" = EXCLUDED."sendToCapi",
        "capiEventName" = EXCLUDED."capiEventName",
        "description" = EXCLUDED."description",
        "isActive" = EXCLUDED."isActive",
        "updatedAt" = NOW()
      RETURNING "id", "erpStatus", "crmStage", "metaQualify", "projectQualify", "isJunk", "sendToCapi", "capiEventName", "description", "isActive", "createdAt", "updatedAt"
    `;
    if (rows[0]) return rows[0];
    throw new Error(`Failed to upsert ERP status rule "${input.erpStatus}"`);
  }
}

function normalizeProjectToken(input?: string | null): string {
  return (input ?? "")
    .toLowerCase()
    .replace(/guru\s*punvaanii/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function projectsMatch(incomingProject: string | null | undefined, leadProject: string | null | undefined, campaignName: string | null | undefined): boolean {
  const inc = normalizeProjectToken(incomingProject);
  if (!inc) return false;

  const targetProj = normalizeProjectToken(leadProject);
  const targetCamp = normalizeProjectToken(campaignName);

  if (targetProj && (targetProj.includes(inc) || inc.includes(targetProj))) {
    return true;
  }

  const incWords = inc.split(/\s+/).filter((w) => w.length >= 3);
  if (incWords.length > 0 && targetCamp) {
    return incWords.some((w) => targetCamp.includes(w));
  }

  return false;
}

function namesLookSimilar(a?: string | null, b?: string | null): boolean {
  const clean = (s?: string | null) =>
    (s ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const na = clean(a);
  const nb = clean(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const firstA = na.split(" ")[0];
  const firstB = nb.split(" ")[0];
  return Boolean(firstA && firstA.length >= 3 && firstA === firstB);
}

function sourcesMatch(
  incomingSource: string | null | undefined,
  erpSourceName: string | null | undefined,
  campaignName: string | null | undefined
): boolean {
  const inc = (incomingSource ?? "").trim().toLowerCase();
  if (!inc) return false;
  const clean = (s?: string | null) =>
    (s ?? "")
      .trim()
      .toLowerCase()
      .replace(/^meta_/, "")
      .replace(/[^a-z0-9]+/g, "");
  const cInc = clean(inc);
  if (!cInc) return false;
  const cSrc = clean(erpSourceName);
  const cCamp = clean(campaignName);
  return Boolean(
    (cSrc && (cSrc.includes(cInc) || cInc.includes(cSrc))) ||
      (cCamp && (cCamp.includes(cInc) || cInc.includes(cCamp)))
  );
}

export async function matchLeadForErpReturn(input: IncomingErpReturnPayload): Promise<{
  lead: Lead | null;
  verificationStatus: "VERIFIED" | "PARTIAL" | "AMBIGUOUS" | "UNMATCHED";
  verificationNotes: string;
}> {
  const { tenDigit } = normalizePhone(input.mobile);

  // Strict requirement: BOTH valid 10-digit mobile AND project_name are required
  const hasProjectInput = Boolean(normalizeProjectToken(input.projectName));
  if (!tenDigit || !hasProjectInput) {
    return {
      lead: null,
      verificationStatus: "UNMATCHED",
      verificationNotes: !tenDigit
        ? "Missing valid 10-digit mobile number"
        : "Rejected: project_name is required alongside mobile to prevent cross-project confusion",
    };
  }

  const candidates = await prisma.lead.findMany({
    where: { phone10Digit: tenDigit },
    orderBy: [{ metaCreatedTime: "desc" }, { createdAt: "desc" }],
    take: 25,
  });

  if (candidates.length === 0) {
    return {
      lead: null,
      verificationStatus: "UNMATCHED",
      verificationNotes: `No captured lead found for mobile ${tenDigit}`,
    };
  }

  const formIds = Array.from(
    new Set(candidates.map((c) => c.formId).filter((v): v is string => Boolean(v)))
  );
  const mappings = formIds.length
    ? await prisma.metaFormMapping.findMany({
        where: { formId: { in: formIds } },
        select: { formId: true, projectName: true, erpSourceName: true },
      })
    : [];
  const formMap = new Map(mappings.map((m) => [m.formId, m]));

  // Filter strictly to candidates matching the requested project
  const projectMatches = candidates.filter((cand) => {
    const mapped = cand.formId ? formMap.get(cand.formId) : undefined;
    return projectsMatch(
      input.projectName,
      mapped?.projectName ?? cand.erpProjectName,
      cand.campaignName
    );
  });

  if (projectMatches.length === 0) {
    return {
      lead: null,
      verificationStatus: "UNMATCHED",
      verificationNotes: `Mobile ${tenDigit} found (${candidates.length} lead(s)), but none matched project "${input.projectName}"`,
    };
  }

  let narrowed = projectMatches;
  const hasSourceInput = Boolean(input.sourceName?.trim());
  if (hasSourceInput) {
    const sourceFiltered = projectMatches.filter((cand) => {
      const mapped = cand.formId ? formMap.get(cand.formId) : undefined;
      return sourcesMatch(input.sourceName, mapped?.erpSourceName, cand.campaignName);
    });
    if (sourceFiltered.length > 0) {
      narrowed = sourceFiltered;
    }
  }

  // If the same mobile + same project has multiple leads from different campaigns and source_name did not narrow it to 1
  if (narrowed.length > 1) {
    const distinctCampaigns = new Set(
      narrowed.map((c) => c.campaignId ?? c.formId ?? c.id)
    );
    if (distinctCampaigns.size > 1) {
      return {
        lead: null,
        verificationStatus: "AMBIGUOUS",
        verificationNotes: `Mobile ${tenDigit} has ${distinctCampaigns.size} different campaigns/forms for project "${input.projectName}". Pass source_name (campaign/source) to identify the exact campaign.`,
      };
    }
  }

  const bestLead = narrowed[0];
  const mapped = bestLead.formId ? formMap.get(bestLead.formId) : undefined;
  const reasons = [
    `Mobile ${tenDigit} matched`,
    `Project verified (${mapped?.projectName ?? input.projectName})`,
  ];
  if (hasSourceInput) reasons.push(`Source verified (${input.sourceName})`);
  const matchedName = namesLookSimilar(input.name, bestLead.name);
  if (matchedName) reasons.push("Name verified");

  const isFullyVerified = !input.name?.trim() || matchedName;

  return {
    lead: bestLead,
    verificationStatus: isFullyVerified ? "VERIFIED" : "PARTIAL",
    verificationNotes: reasons.join(" • "),
  };
}

/**
 * Direct ERP `status` values allowed to qualify/convert a lead without needing
 * a qualifying `analysis_parameter` (sales reps put RNR leads in "Interested").
 */
const DIRECT_MILESTONE_STATUSES = new Set([
  "send to enquiry",
  "send to inquiry",
  "send to inquriy",
  "booked",
  "converted",
  "won",
  "site visit scheduled",
  "site schedule visit",
  "site visit pending",
  "site visit done",
  "site visited",
]);

const HARD_BOOKING_STATUSES = new Set(["booked", "converted", "won"]);

function isDirectMilestoneStatus(erpStatus?: string | null): boolean {
  const key = (erpStatus ?? "").trim().toLowerCase();
  return DIRECT_MILESTONE_STATUSES.has(key);
}

function isHardBookingStatus(erpStatus?: string | null): boolean {
  const key = (erpStatus ?? "").trim().toLowerCase();
  return HARD_BOOKING_STATUSES.has(key);
}

/**
 * Resolves the winning ERP rule with Analysis Parameter priority:
 * 1. Explicit Booked / Converted / Won conversion wins
 * 2. Active Analysis Parameter (Disqualified/RNR/Junk or Meta/Project Qualified) decides
 * 3. Direct Status only qualifies for concrete milestones (Send to Enquiry, Booked, Site Visit Scheduled/Done/Visited)
 * 4. Open statuses like "Interested" stay IN PROCESS (RAW) with CAPI OFF
 */
export function resolveWinningErpRule(
  statusRule: ErpStatusRuleWithFlags | null,
  paramRule: ErpStatusRuleWithFlags | null
): ErpStatusRuleWithFlags | null {
  if (statusRule?.isActive && isHardBookingStatus(statusRule.erpStatus)) {
    return statusRule;
  }
  if (paramRule?.isActive && paramRule.crmStage === "CONVERTED") {
    return paramRule;
  }
  if (
    paramRule?.isActive &&
    (paramRule.isJunk ||
      paramRule.crmStage === "DISQUALIFIED" ||
      paramRule.metaQualify ||
      paramRule.projectQualify ||
      paramRule.crmStage === "QUALIFIED")
  ) {
    return paramRule;
  }
  if (
    statusRule?.isActive &&
    isDirectMilestoneStatus(statusRule.erpStatus) &&
    (statusRule.metaQualify ||
      statusRule.projectQualify ||
      statusRule.crmStage === "QUALIFIED" ||
      statusRule.crmStage === "CONVERTED")
  ) {
    return statusRule;
  }
  if (
    statusRule?.isActive &&
    (statusRule.isJunk || statusRule.crmStage === "DISQUALIFIED")
  ) {
    return statusRule;
  }

  const fallback = paramRule ?? statusRule;
  if (!fallback) return null;
  return {
    ...fallback,
    crmStage: "RAW",
    sendToCapi: false,
  };
}

export async function processIncomingErpStatus(input: IncomingErpReturnPayload) {
  await ensureDefaultErpStatusRules();

  const cleanedStatus = input.erpStatus?.trim() || null;
  const cleanedParam = input.analysisParameter?.trim() || null;
  const match = await matchLeadForErpReturn(input);

  // Lookup or auto-discover rules for both incoming status and analysis_parameter (CAPI OFF by default)
  const existingRules = await listErpStatusRulesWithFlags();
  const findOrCreateRule = async (
    label: string | null,
    kind: "Status" | "Analysis Parameter"
  ): Promise<ErpStatusRuleWithFlags | null> => {
    if (!label) return null;
    const found = existingRules.find(
      (r) => r.erpStatus.trim().toLowerCase() === label.toLowerCase()
    );
    if (found) return found;
    const created = await saveErpStatusRuleSafe({
      erpStatus: label,
      crmStage: "RAW",
      metaQualify: false,
      projectQualify: false,
      isJunk: false,
      sendToCapi: false,
      capiEventName: "QualifiedLead",
      description: `Auto-discovered ${kind} from ERP webhook (configure stage & CAPI rule)`,
      isActive: true,
    });
    existingRules.push(created);
    return created;
  };

  const statusRule = await findOrCreateRule(cleanedStatus, "Status");
  const paramRule = await findOrCreateRule(cleanedParam, "Analysis Parameter");
  const winningRule = resolveWinningErpRule(statusRule, paramRule);

  const capiAutoPaused = await isCapiAutoPushPaused();

  if (!match.lead) {
    return {
      matched: false,
      verificationStatus: match.verificationStatus,
      verificationNotes: match.verificationNotes,
      rule: winningRule,
      statusRule,
      paramRule,
      capiPaused: capiAutoPaused,
      capiTriggered: false,
      capiResult: null as null | { synced?: boolean; queued?: boolean; paused?: boolean; reason?: string; error?: string },
    };
  }

  const lead = match.lead;
  const nextStage: LeadStatus = winningRule?.isActive ? winningRule.crmStage : lead.status;
  const eligibleForCapi =
    Boolean(winningRule?.isActive && winningRule?.sendToCapi) &&
    (nextStage === "QUALIFIED" || nextStage === "CONVERTED");

  const combinedErpLabel =
    [cleanedStatus, cleanedParam].filter(Boolean).join(" • ") || lead.erpStatus || null;

  // Avoid duplicate CAPI fire if lead already sent this exact stage/status
  const alreadySyncedSameStage =
    lead.capiSyncStatus === "SYNCED" &&
    lead.status === nextStage &&
    lead.erpStatus?.toLowerCase() === (combinedErpLabel ?? "").toLowerCase();

  const shouldAutoDispatchCapi = !capiAutoPaused && eligibleForCapi && !alreadySyncedSameStage;

  await prisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: nextStage,
        erpStatus: combinedErpLabel,
        erpLeadStage: cleanedStatus ?? lead.erpLeadStage,
        erpAnalysisParam: cleanedParam ?? lead.erpAnalysisParam,
        erpProjectName: input.projectName?.trim() || lead.erpProjectName,
        erpStatusUpdatedAt: new Date(),
        erpVerificationStatus: match.verificationStatus,
        erpVerificationNotes: match.verificationNotes,
        conversionValue:
          input.value !== null && input.value !== undefined ? input.value : lead.conversionValue,
        currency: input.currency?.trim() || lead.currency,
        capiSyncStatus:
          eligibleForCapi && lead.capiSyncStatus !== "SYNCED"
            ? "PENDING"
            : !eligibleForCapi && lead.capiSyncStatus === "PENDING"
              ? "SKIPPED"
              : lead.capiSyncStatus,
      },
    });

    await tx.leadEvent.create({
      data: {
        leadId: lead.id,
        eventType: "ERP_STATUS_RETURN",
        source: "ERP_WEBHOOK",
        payload: {
          erpStatus: cleanedStatus,
          analysisParameter: cleanedParam,
          combinedErpLabel,
          erpProjectName: input.projectName ?? null,
          erpSourceName: input.sourceName ?? null,
          erpName: input.name ?? null,
          erpMobile: input.mobile ?? null,
          verificationStatus: match.verificationStatus,
          verificationNotes: match.verificationNotes,
          mappedStage: nextStage,
          sendToCapi: winningRule?.sendToCapi ?? false,
          capiAutoPaused,
          capiEventName: winningRule?.capiEventName ?? "QualifiedLead",
        },
      },
    });
  });

  let capiResult: {
    synced?: boolean;
    queued?: boolean;
    paused?: boolean;
    reason?: string;
    error?: string;
  } | null = null;

  if (capiAutoPaused && eligibleForCapi) {
    capiResult = {
      paused: true,
      reason:
        "Meta CAPI auto-push is PAUSED for manual review. Approve & click Send CAPI from LeadFlow dashboard when ready.",
    };
  } else if (
    shouldAutoDispatchCapi &&
    (nextStage === "QUALIFIED" || nextStage === "CONVERTED")
  ) {
    const redisUp = await pingRedisOnce();
    if (redisUp) {
      await enqueueCapiSync({
        leadId: lead.id,
        leadgenId: lead.leadgenId,
        status: nextStage,
      });
      capiResult = { queued: true };
    } else {
      try {
        const res = await deliverCapiEventForLead({
          leadId: lead.id,
          leadgenId: lead.leadgenId,
          status: nextStage,
          eventNameOverride: winningRule?.capiEventName ?? "QualifiedLead",
          source: "ERP_WEBHOOK",
        });
        capiResult = { synced: res.synced, error: res.error };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : "CAPI delivery failed";
        capiResult = { synced: false, error: errMsg };
        logger.error({ err, leadId: lead.id }, "Direct CAPI delivery failed on ERP return webhook");
      }
    }
  }

  return {
    matched: true,
    leadId: lead.id,
    leadgenId: lead.leadgenId,
    verificationStatus: match.verificationStatus,
    verificationNotes: match.verificationNotes,
    mappedStage: nextStage,
    rule: winningRule,
    statusRule,
    paramRule,
    capiPaused: capiAutoPaused,
    capiTriggered: shouldAutoDispatchCapi,
    alreadySyncedSameStage,
    capiResult,
  };
}
