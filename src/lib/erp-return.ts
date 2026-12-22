import { Lead, LeadStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { enqueueCapiSync } from "@/lib/queues";
import { pingRedisOnce } from "@/lib/redis";
import { deliverCapiEventForLead } from "@/lib/capi-sync";
import { logger } from "@/lib/logger";

export interface IncomingErpReturnPayload {
  name?: string | null;
  projectName?: string | null;
  mobile?: string | null;
  erpStatus: string;
  erpLeadId?: string | null;
  leadgenId?: string | null;
  remarks?: string | null;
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
    description: "Draft entry in ERP — exclude from CAPI",
  },
];

export async function ensureDefaultErpStatusRules() {
  const count = await prisma.erpStatusRule.count();
  if (count > 0) return;

  for (const rule of DEFAULT_ERP_STATUS_RULES) {
    await prisma.erpStatusRule.upsert({
      where: { erpStatus: rule.erpStatus },
      update: {},
      create: rule,
    });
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

export async function matchLeadForErpReturn(input: IncomingErpReturnPayload): Promise<{
  lead: Lead | null;
  verificationStatus: "VERIFIED" | "PARTIAL" | "UNMATCHED";
  verificationNotes: string;
}> {
  const { tenDigit } = normalizePhone(input.mobile);

  // 1. Direct leadgenId match
  if (input.leadgenId?.trim()) {
    const byLeadgen = await prisma.lead.findUnique({
      where: { leadgenId: input.leadgenId.trim() },
    });
    if (byLeadgen) {
      const checks = ["Leadgen ID matched"];
      if (tenDigit && byLeadgen.phone10Digit === tenDigit) checks.push("Mobile verified");
      if (namesLookSimilar(input.name, byLeadgen.name)) checks.push("Name verified");
      return {
        lead: byLeadgen,
        verificationStatus: "VERIFIED",
        verificationNotes: checks.join(" • "),
      };
    }
  }

  // 2. Direct erpLeadId match
  if (input.erpLeadId?.trim()) {
    const byErpId = await prisma.lead.findFirst({
      where: { erpLeadId: input.erpLeadId.trim() },
      orderBy: { createdAt: "desc" },
    });
    if (byErpId) {
      const checks = ["ERP Lead ID matched"];
      if (tenDigit && byErpId.phone10Digit === tenDigit) checks.push("Mobile verified");
      if (namesLookSimilar(input.name, byErpId.name)) checks.push("Name verified");
      return {
        lead: byErpId,
        verificationStatus: "VERIFIED",
        verificationNotes: checks.join(" • "),
      };
    }
  }

  // 3. Parameter verification via 10-digit Mobile + Project Name + Name
  if (!tenDigit) {
    return {
      lead: null,
      verificationStatus: "UNMATCHED",
      verificationNotes: "Missing valid 10-digit mobile number and lead ID",
    };
  }

  const candidates = await prisma.lead.findMany({
    where: { phone10Digit: tenDigit },
    orderBy: [{ metaCreatedTime: "desc" }, { createdAt: "desc" }],
    take: 15,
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
        select: { formId: true, projectName: true },
      })
    : [];
  const formProjectMap = new Map(mappings.map((m) => [m.formId, m.projectName]));

  let bestLead: Lead | null = null;
  let bestScore = -1;
  let bestReasons: string[] = [];

  for (const cand of candidates) {
    const mappedProject = cand.formId ? formProjectMap.get(cand.formId) ?? null : null;
    const projOk = projectsMatch(input.projectName, mappedProject ?? cand.erpProjectName, cand.campaignName);
    const nameOk = namesLookSimilar(input.name, cand.name);

    let score = 1; // Mobile matched
    const reasons = [`Mobile ${tenDigit} matched`];
    if (projOk) {
      score += 4;
      reasons.push(`Project verified (${mappedProject ?? input.projectName})`);
    }
    if (nameOk) {
      score += 2;
      reasons.push("Name verified");
    }

    if (score > bestScore) {
      bestScore = score;
      bestLead = cand;
      bestReasons = reasons;
    }
  }

  if (!bestLead) {
    return {
      lead: null,
      verificationStatus: "UNMATCHED",
      verificationNotes: `Mobile ${tenDigit} did not match project/name criteria`,
    };
  }

  const hasProjectInput = Boolean(normalizeProjectToken(input.projectName));
  const matchedProject = bestReasons.some((r) => r.startsWith("Project verified"));
  const matchedName = bestReasons.some((r) => r.startsWith("Name verified"));

  // Strict check: if ERP supplied a Project Name and there are multiple leads or project mismatch
  if (hasProjectInput && !matchedProject && candidates.length > 1) {
    return {
      lead: null,
      verificationStatus: "UNMATCHED",
      verificationNotes: `Mobile ${tenDigit} has ${candidates.length} leads across projects, none matched "${input.projectName}"`,
    };
  }

  const isFullyVerified =
    (!hasProjectInput || matchedProject) && (!input.name?.trim() || matchedName);

  return {
    lead: bestLead,
    verificationStatus: isFullyVerified ? "VERIFIED" : "PARTIAL",
    verificationNotes: bestReasons.join(" • "),
  };
}

export async function processIncomingErpStatus(input: IncomingErpReturnPayload) {
  await ensureDefaultErpStatusRules();

  const cleanedStatus = input.erpStatus.trim();
  const match = await matchLeadForErpReturn(input);

  // Lookup rule case-insensitively or auto-discover new ERP status (CAPI OFF by default)
  const existingRules = await prisma.erpStatusRule.findMany();
  let rule = existingRules.find(
    (r) => r.erpStatus.trim().toLowerCase() === cleanedStatus.toLowerCase()
  );

  if (!rule) {
    rule = await prisma.erpStatusRule.create({
      data: {
        erpStatus: cleanedStatus,
        crmStage: "RAW",
        sendToCapi: false,
        capiEventName: "QualifiedLead",
        description: "Auto-discovered from ERP webhook (configure stage & CAPI rule)",
      },
    });
  }

  if (!match.lead) {
    return {
      matched: false,
      verificationStatus: match.verificationStatus,
      verificationNotes: match.verificationNotes,
      rule,
      capiTriggered: false,
      capiResult: null as null | { synced?: boolean; queued?: boolean; error?: string },
    };
  }

  const lead = match.lead;
  const nextStage: LeadStatus = rule.isActive ? rule.crmStage : lead.status;
  const shouldSendCapi =
    rule.isActive &&
    rule.sendToCapi &&
    (nextStage === "QUALIFIED" || nextStage === "CONVERTED");

  // Avoid duplicate CAPI fire if lead already sent this exact ERP status or already synced at same stage
  const alreadySyncedSameStage =
    lead.capiSyncStatus === "SYNCED" &&
    lead.status === nextStage &&
    lead.erpStatus?.toLowerCase() === cleanedStatus.toLowerCase();

  const willTriggerCapi = shouldSendCapi && !alreadySyncedSameStage;

  await prisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: nextStage,
        erpLeadId: input.erpLeadId?.trim() || lead.erpLeadId,
        erpStatus: cleanedStatus,
        erpProjectName: input.projectName?.trim() || lead.erpProjectName,
        erpStatusUpdatedAt: new Date(),
        erpVerificationStatus: match.verificationStatus,
        erpVerificationNotes: match.verificationNotes,
        conversionValue:
          input.value !== null && input.value !== undefined ? input.value : lead.conversionValue,
        currency: input.currency?.trim() || lead.currency,
        capiSyncStatus: willTriggerCapi ? "PENDING" : lead.capiSyncStatus,
      },
    });

    await tx.leadEvent.create({
      data: {
        leadId: lead.id,
        eventType: "ERP_STATUS_RETURN",
        source: "ERP_WEBHOOK",
        payload: {
          erpStatus: cleanedStatus,
          erpProjectName: input.projectName ?? null,
          erpName: input.name ?? null,
          erpMobile: input.mobile ?? null,
          erpLeadId: input.erpLeadId ?? null,
          verificationStatus: match.verificationStatus,
          verificationNotes: match.verificationNotes,
          mappedStage: nextStage,
          sendToCapi: rule.sendToCapi,
          capiEventName: rule.capiEventName,
          remarks: input.remarks ?? null,
        },
      },
    });
  });

  let capiResult: { synced?: boolean; queued?: boolean; error?: string } | null = null;

  if (willTriggerCapi && (nextStage === "QUALIFIED" || nextStage === "CONVERTED")) {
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
          eventNameOverride: rule.capiEventName,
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
    rule,
    capiTriggered: willTriggerCapi,
    alreadySyncedSameStage,
    capiResult,
  };
}
