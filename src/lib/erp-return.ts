import { Lead, LeadStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { enqueueCapiSync } from "@/lib/queues";
import { pingRedisOnce } from "@/lib/redis";
import { deliverCapiEventForLead } from "@/lib/capi-sync";
import { logger } from "@/lib/logger";

export const CAPI_PAUSE_SETTING_KEY = "capi_auto_push_paused";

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
    crmStage: "QUALIFIED",
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Prospect marked Interested in ERP",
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
  );
  if (missing.length === 0) return;

  await prisma.erpStatusRule.createMany({
    data: missing,
    skipDuplicates: true,
  });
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

export async function processIncomingErpStatus(input: IncomingErpReturnPayload) {
  await ensureDefaultErpStatusRules();

  const cleanedStatus = input.erpStatus?.trim() || null;
  const cleanedParam = input.analysisParameter?.trim() || null;
  const match = await matchLeadForErpReturn(input);

  // Lookup or auto-discover rules for both incoming status and analysis_parameter (CAPI OFF by default)
  const existingRules = await prisma.erpStatusRule.findMany();
  const findOrCreateRule = async (label: string | null, kind: "Status" | "Analysis Parameter") => {
    if (!label) return null;
    const found = existingRules.find(
      (r) => r.erpStatus.trim().toLowerCase() === label.toLowerCase()
    );
    if (found) return found;
    const created = await prisma.erpStatusRule.create({
      data: {
        erpStatus: label,
        crmStage: "RAW",
        sendToCapi: false,
        capiEventName: "QualifiedLead",
        description: `Auto-discovered ${kind} from ERP webhook (configure stage & CAPI rule)`,
      },
    });
    existingRules.push(created);
    return created;
  };

  const statusRule = await findOrCreateRule(cleanedStatus, "Status");
  const paramRule = await findOrCreateRule(cleanedParam, "Analysis Parameter");

  // Precedence: CONVERTED > DISQUALIFIED > QUALIFIED (Analysis Parameter) > QUALIFIED (Direct Status) > RAW
  const activeCandidates = [paramRule, statusRule].filter(
    (r): r is NonNullable<typeof r> => Boolean(r && r.isActive)
  );
  const winningRule =
    activeCandidates.find((r) => r.crmStage === "CONVERTED") ??
    activeCandidates.find((r) => r.crmStage === "DISQUALIFIED") ??
    (paramRule?.isActive && paramRule.crmStage === "QUALIFIED" ? paramRule : undefined) ??
    (statusRule?.isActive && statusRule.crmStage === "QUALIFIED" ? statusRule : undefined) ??
    paramRule ??
    statusRule;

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
