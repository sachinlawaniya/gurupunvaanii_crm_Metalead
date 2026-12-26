import { randomUUID } from "crypto";
import { Lead, LeadStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { enqueueCapiSync } from "@/lib/queues";
import { pingRedisOnce } from "@/lib/redis";
import { deliverCapiEventForLead } from "@/lib/capi-sync";
import {
  isValidLeadStage,
  type LeadStageValue,
  stageToMacroStatus,
} from "@/lib/lead-stage";
import { logger } from "@/lib/logger";

export const CAPI_PAUSE_SETTING_KEY = "capi_auto_push_paused";
export const ERP_WEBHOOK_KEY_SETTING_KEY = "erp_webhook_require_key";
export type ErpRuleType = "STATUS" | "ANALYSIS_PARAMETER";

const STATUS_ALIASES: Record<string, string[]> = {
  draft: ["draft", "new lead"],
  interested: ["interested"],
  "not interested": ["ni", "not interested"],
  "site visit schedule": [
    "svs",
    "sbs",
    "site visit schedule",
    "site visit scheduled",
    "site schedule visit",
  ],
  "site visit pending": ["svp", "site visit pending"],
  "site visit cancel": [
    "svc",
    "site visit cancel",
    "site visit cancelled",
    "site visit canceled",
  ],
  "sent to inquiry": [
    "ste",
    "site to enquiry",
    "site to inquiry",
    "site enquiry",
    "sent to inquiry",
    "send to enquiry",
    "send to inquiry",
    "sent to enquiry",
    "site visit done",
  ],
  booked: ["booked", "converted", "won"],
};

const PARAM_ALIASES: Record<string, string[]> = {
  "1st rnr": ["rnr", "1st rnr", "rnr 1", "rnr1"],
  "2nd rnr": ["2nd rnr", "rnr 2", "rnr2"],
  "3rd rnr": ["3rd rnr", "rnr 3", "rnr3"],
  "price mismatch": ["pm", "price mismatch", "property mismatch"],
  "location mismatch": ["lm", "location mismatch"],
  "junk lead": ["junk", "junk lead"],
  "booked in other gpp project": [
    "booked in other gpp project",
    "booked in other project",
  ],
  "site visit schedule": [
    "svs",
    "sbs",
    "site visit schedule",
    "site visit scheduled",
    "site schedule visit",
  ],
  "inventory issue": ["inventory issue", "inventory mismatch"],
  "wrong number": ["wrong number", "wrong no", "wrong no.", "invalid number"],
};

export function findErpRuleInList(
  rules: ErpStatusRuleWithFlags[],
  label: string,
  ruleType: ErpRuleType
): ErpStatusRuleWithFlags | null {
  const clean = label.trim().toLowerCase().replace(/\s+/g, " ");
  if (!clean) return null;

  const exact = rules.find(
    (r) =>
      r.ruleType === ruleType &&
      r.erpStatus.trim().toLowerCase().replace(/\s+/g, " ") === clean
  );
  if (exact) return exact;

  const aliasTable = ruleType === "STATUS" ? STATUS_ALIASES : PARAM_ALIASES;
  for (const variants of Object.values(aliasTable)) {
    if (variants.includes(clean)) {
      const aliasHit = rules.find(
        (r) =>
          r.ruleType === ruleType &&
          variants.includes(r.erpStatus.trim().toLowerCase().replace(/\s+/g, " "))
      );
      if (aliasHit) return aliasHit;
    }
  }
  return null;
}

const DIRECT_STATUS_DEFAULT_NAMES = new Set([
  "interested",
  "not interested",
  "draft",
  "site visit schedule",
  "site visit scheduled",
  "site visit pending",
  "site visit cancel",
  "site visit cancelled",
  "site visit done",
  "sent to inquiry",
  "send to enquiry",
  "qualified",
  "booked",
  "converted",
  "won",
  "follow up",
]);

let erpRulesMigrated = false;

export async function ensureErpStatusRuleColumns(): Promise<void> {
  if (erpRulesMigrated) return;
  try {
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "erp_status_rules"
      ADD COLUMN IF NOT EXISTS "ruleType" TEXT NOT NULL DEFAULT 'ANALYSIS_PARAMETER';
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "erp_status_rules"
      ADD COLUMN IF NOT EXISTS "checkAnalysisParam" BOOLEAN NOT NULL DEFAULT false;
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "erp_status_rules"
      ADD COLUMN IF NOT EXISTS "leadStage" TEXT;
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "leads"
      ADD COLUMN IF NOT EXISTS "leadStage" TEXT;
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "erp_status_rules"
      DROP CONSTRAINT IF EXISTS "erp_status_rules_erpStatus_key";
    `);
    await prisma.$executeRawUnsafe(`
      DROP INDEX IF EXISTS "erp_status_rules_erpStatus_key";
    `);
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "erp_status_rules_erpStatus_ruleType_key"
      ON "erp_status_rules"("erpStatus", "ruleType");
    `);

    const migrationKey = "erp_rules_split_v2";
    const existingMig = await prisma.appSetting.findUnique({
      where: { key: migrationKey },
    });
    if (!existingMig) {
      const existingRows = await prisma.$queryRaw<
        Array<{ id: string; erpStatus: string; description: string | null }>
      >`SELECT "id", "erpStatus", "description" FROM "erp_status_rules"`;

      // Move old direct statuses out of ANALYSIS_PARAMETER unless clearly marked as Analysis Parameter
      for (const row of existingRows) {
        const lower = row.erpStatus.trim().toLowerCase();
        const desc = row.description ?? "";
        const isParamDesc = desc.includes("Analysis Parameter");
        const isDirect =
          !isParamDesc &&
          (DIRECT_STATUS_DEFAULT_NAMES.has(lower) ||
            desc.startsWith("Direct Status") ||
            desc.startsWith("Open ERP") ||
            desc.startsWith("Auto-discovered Status") ||
            desc.includes("Site visit") ||
            desc.includes("Unit booked") ||
            desc.includes("Explicitly marked") ||
            desc.includes("Deal closed") ||
            desc.includes("Ongoing follow-up") ||
            desc.includes("Customer visited"));

        if (isDirect) {
          const checkParam = lower === "interested" || lower === "not interested" || lower === "follow up";
          await prisma.$executeRaw`
            UPDATE "erp_status_rules"
            SET "ruleType" = 'STATUS', "checkAnalysisParam" = ${checkParam}
            WHERE "id" = ${row.id}
          `;
        }
      }

      // Sync exact business rules requested for Direct Statuses & key Analysis Parameters
      const syncRule = async (r: {
        erpStatus: string;
        ruleType: ErpRuleType;
        checkAnalysisParam: boolean;
        crmStage: LeadStatus;
        metaQualify: boolean;
        projectQualify: boolean;
        isJunk: boolean;
        sendToCapi: boolean;
        capiEventName: string;
        description: string;
      }) => {
        const newId = `c${randomUUID().replace(/-/g, "").slice(0, 24)}`;
        await prisma.$executeRaw`
          INSERT INTO "erp_status_rules" (
            "id", "erpStatus", "ruleType", "checkAnalysisParam", "crmStage",
            "metaQualify", "projectQualify", "isJunk", "sendToCapi",
            "capiEventName", "description", "isActive", "createdAt", "updatedAt"
          )
          VALUES (
            ${newId}, ${r.erpStatus}, ${r.ruleType}, ${r.checkAnalysisParam},
            ${r.crmStage}::"LeadStatus", ${r.metaQualify}, ${r.projectQualify},
            ${r.isJunk}, ${r.sendToCapi}, ${r.capiEventName}, ${r.description},
            true, NOW(), NOW()
          )
          ON CONFLICT ("erpStatus", "ruleType") DO UPDATE SET
            "checkAnalysisParam" = EXCLUDED."checkAnalysisParam",
            "crmStage" = EXCLUDED."crmStage",
            "metaQualify" = EXCLUDED."metaQualify",
            "projectQualify" = EXCLUDED."projectQualify",
            "isJunk" = EXCLUDED."isJunk",
            "sendToCapi" = EXCLUDED."sendToCapi",
            "capiEventName" = EXCLUDED."capiEventName",
            "description" = EXCLUDED."description",
            "updatedAt" = NOW()
        `;
      };

      const authoritativeRules: Array<Parameters<typeof syncRule>[0]> = [
        {
          erpStatus: "Draft",
          ruleType: "STATUS",
          checkAnalysisParam: false,
          crmStage: "RAW",
          metaQualify: false,
          projectQualify: false,
          isJunk: false,
          sendToCapi: false,
          capiEventName: "QualifiedLead",
          description: "Direct Status: Draft — stays IN PROGRESS, CAPI OFF",
        },
        {
          erpStatus: "Interested",
          ruleType: "STATUS",
          checkAnalysisParam: true,
          crmStage: "RAW",
          metaQualify: false,
          projectQualify: false,
          isJunk: false,
          sendToCapi: false,
          capiEventName: "QualifiedLead",
          description: "Direct Status: Checks Analysis Parameter (RNR / Interest / Mismatch)",
        },
        {
          erpStatus: "Site Visit Schedule",
          ruleType: "STATUS",
          checkAnalysisParam: false,
          crmStage: "QUALIFIED",
          metaQualify: false,
          projectQualify: true,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "QualifiedLead",
          description: "Direct Status: Site Visit Schedule — Meta Qualify + Project Qualify",
        },
        {
          erpStatus: "Site Visit Scheduled",
          ruleType: "STATUS",
          checkAnalysisParam: false,
          crmStage: "QUALIFIED",
          metaQualify: false,
          projectQualify: true,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "QualifiedLead",
          description: "Direct Status: Site Visit Scheduled — Meta Qualify + Project Qualify",
        },
        {
          erpStatus: "Site Visit Pending",
          ruleType: "STATUS",
          checkAnalysisParam: false,
          crmStage: "QUALIFIED",
          metaQualify: false,
          projectQualify: true,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "QualifiedLead",
          description: "Direct Status: Site Visit Pending (SVP) — Project Qualified",
        },
        {
          erpStatus: "Site Visit Cancel",
          ruleType: "STATUS",
          checkAnalysisParam: false,
          crmStage: "QUALIFIED",
          metaQualify: false,
          projectQualify: true,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "QualifiedLead",
          description: "Direct Status: Site Visit Cancelled (SVC) — Project Qualified",
        },
        {
          erpStatus: "Not Interested",
          ruleType: "STATUS",
          checkAnalysisParam: true,
          crmStage: "DISQUALIFIED",
          metaQualify: false,
          projectQualify: false,
          isJunk: false,
          sendToCapi: false,
          capiEventName: "QualifiedLead",
          description: "Direct Status: Checks Analysis Parameter; if none of 3 flags set, marks Not Interested",
        },
        {
          erpStatus: "Sent to Inquiry",
          ruleType: "STATUS",
          checkAnalysisParam: false,
          crmStage: "CONVERTED",
          metaQualify: false,
          projectQualify: true,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "Purchase",
          description: "Direct Status: Sent to Inquiry — Direct CONVERTED (Purchase)",
        },
        {
          erpStatus: "Send to Enquiry",
          ruleType: "STATUS",
          checkAnalysisParam: false,
          crmStage: "CONVERTED",
          metaQualify: false,
          projectQualify: true,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "Purchase",
          description: "Direct Status: Send to Enquiry — Direct CONVERTED (Purchase)",
        },
        {
          erpStatus: "Interested",
          ruleType: "ANALYSIS_PARAMETER",
          checkAnalysisParam: false,
          crmStage: "QUALIFIED",
          metaQualify: false,
          projectQualify: true,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "QualifiedLead",
          description: "Analysis Parameter: Interested — Qualified",
        },
        {
          erpStatus: "Site Visit Schedule",
          ruleType: "ANALYSIS_PARAMETER",
          checkAnalysisParam: false,
          crmStage: "QUALIFIED",
          metaQualify: false,
          projectQualify: true,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "QualifiedLead",
          description: "Analysis Parameter: Site Visit Schedule — Meta Qualify + Project Qualify",
        },
        {
          erpStatus: "Inventory Issue",
          ruleType: "ANALYSIS_PARAMETER",
          checkAnalysisParam: false,
          crmStage: "QUALIFIED",
          metaQualify: true,
          projectQualify: false,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "QualifiedLead",
          description: "Analysis Parameter: Inventory Issue/Mismatch — Meta Qualify only",
        },
        {
          erpStatus: "Location Mismatch",
          ruleType: "ANALYSIS_PARAMETER",
          checkAnalysisParam: false,
          crmStage: "QUALIFIED",
          metaQualify: true,
          projectQualify: false,
          isJunk: false,
          sendToCapi: true,
          capiEventName: "QualifiedLead",
          description: "Analysis Parameter: Location Mismatch — Meta Qualify only",
        },
      ];

      for (const item of authoritativeRules) {
        await syncRule(item);
      }

      await prisma.appSetting.upsert({
        where: { key: migrationKey },
        create: { key: migrationKey, value: "true" },
        update: { value: "true" },
      });
    }

      const migrationKeyV3 = "erp_rules_auto_meta_capi_v3";
      const existingV3 = await prisma.appSetting.findUnique({
        where: { key: migrationKeyV3 },
      });
      if (!existingV3) {
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules"
          SET "sendToCapi" = true, "updatedAt" = NOW()
          WHERE ("metaQualify" = true OR "projectQualify" = true)
            AND "isJunk" = false AND "checkAnalysisParam" = false AND "sendToCapi" = false;
        `);
        await prisma.appSetting.upsert({
          where: { key: migrationKeyV3 },
          create: { key: migrationKeyV3, value: "true" },
          update: { value: "true" },
        });
      }

      // Enforce single-checkbox dashboard view: Project Qualify rules keep Meta Qualify empty in UI while CAPI stays ON
      const migrationKeyV4 = "erp_rules_single_check_v4";
      const existingV4 = await prisma.appSetting.findUnique({
        where: { key: migrationKeyV4 },
      });
      if (!existingV4) {
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules"
          SET "metaQualify" = false, "sendToCapi" = true, "updatedAt" = NOW()
          WHERE "projectQualify" = true AND "isJunk" = false AND "checkAnalysisParam" = false;
        `);
        await prisma.appSetting.upsert({
          where: { key: migrationKeyV4 },
          create: { key: migrationKeyV4, value: "true" },
          update: { value: "true" },
        });
      }

      // Enforce 8-status configuration (SVS/SVP/SVC -> PQ, STE -> Site Visited, Booked -> Booked) on rule table only
      const migrationKeyV5 = "erp_rules_8_stage_v5";
      const existingV5 = await prisma.appSetting.findUnique({
        where: { key: migrationKeyV5 },
      });
      if (!existingV5) {
        await prisma.$executeRawUnsafe(`
          INSERT INTO "erp_status_rules" (
            "id", "erpStatus", "ruleType", "checkAnalysisParam", "crmStage", "leadStage",
            "metaQualify", "projectQualify", "isJunk", "sendToCapi",
            "capiEventName", "description", "isActive", "createdAt", "updatedAt"
          )
          VALUES (
            'c8stgsiteenquiry00001', 'Site Enquiry', 'STATUS', false, 'CONVERTED'::"LeadStatus", 'SITE_VISITED',
            false, true, false, true,
            'Purchase', 'Direct Status: STE (Site to Enquiry) — Site Visited (Meta Push Yes)', true, NOW(), NOW()
          )
          ON CONFLICT ("erpStatus", "ruleType") DO UPDATE SET
            "checkAnalysisParam" = false,
            "crmStage" = 'CONVERTED'::"LeadStatus",
            "leadStage" = 'SITE_VISITED',
            "projectQualify" = true,
            "metaQualify" = false,
            "isJunk" = false,
            "sendToCapi" = true,
            "capiEventName" = 'Purchase',
            "updatedAt" = NOW();
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET "leadStage" = 'DRAFT', "crmStage" = 'RAW'::"LeadStatus", "sendToCapi" = false, "updatedAt" = NOW()
          WHERE "ruleType" = 'STATUS' AND LOWER("erpStatus") IN ('draft', 'new lead');
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET "leadStage" = 'IN_PROGRESS', "checkAnalysisParam" = true, "crmStage" = 'RAW'::"LeadStatus", "sendToCapi" = false, "updatedAt" = NOW()
          WHERE "ruleType" = 'STATUS' AND LOWER("erpStatus") IN ('interested', 'follow up');
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET "leadStage" = 'NOT_INTERESTED', "checkAnalysisParam" = true, "crmStage" = 'DISQUALIFIED'::"LeadStatus", "sendToCapi" = false, "updatedAt" = NOW()
          WHERE "ruleType" = 'STATUS' AND LOWER("erpStatus") IN ('not interested', 'ni');
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET
            "checkAnalysisParam" = false,
            "crmStage" = 'QUALIFIED'::"LeadStatus",
            "leadStage" = 'PROJECT_QUALIFIED',
            "metaQualify" = false,
            "projectQualify" = true,
            "isJunk" = false,
            "sendToCapi" = true,
            "capiEventName" = 'QualifiedLead',
            "updatedAt" = NOW()
          WHERE "ruleType" = 'STATUS'
            AND LOWER("erpStatus") IN (
              'svs', 'sbs', 'svp', 'svc',
              'site visit schedule', 'site visit scheduled',
              'site visit pending', 'site visit cancel', 'site visit cancelled'
            );
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET
            "checkAnalysisParam" = false,
            "crmStage" = 'CONVERTED'::"LeadStatus",
            "leadStage" = 'SITE_VISITED',
            "metaQualify" = false,
            "projectQualify" = true,
            "isJunk" = false,
            "sendToCapi" = true,
            "capiEventName" = 'Purchase',
            "updatedAt" = NOW()
          WHERE "ruleType" = 'STATUS'
            AND LOWER("erpStatus") IN ('ste', 'site to enquiry', 'site to inquiry', 'site enquiry', 'sent to inquiry', 'send to enquiry', 'site visit done');
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET
            "checkAnalysisParam" = false,
            "crmStage" = 'CONVERTED'::"LeadStatus",
            "leadStage" = 'BOOKED',
            "metaQualify" = false,
            "projectQualify" = true,
            "isJunk" = false,
            "sendToCapi" = true,
            "capiEventName" = 'Purchase',
            "updatedAt" = NOW()
          WHERE "ruleType" = 'STATUS'
            AND LOWER("erpStatus") IN ('booked', 'converted', 'won');
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET
            "leadStage" = CASE
              WHEN "isJunk" = true OR "crmStage" = 'DISQUALIFIED'::"LeadStatus" THEN 'JUNK'
              WHEN "crmStage" = 'CONVERTED'::"LeadStatus" THEN 'SITE_VISITED'
              WHEN "metaQualify" = true THEN 'META_QUALIFIED'
              WHEN "projectQualify" = true OR "crmStage" = 'QUALIFIED'::"LeadStatus" THEN 'PROJECT_QUALIFIED'
              ELSE 'IN_PROGRESS'
            END,
            "updatedAt" = NOW()
          WHERE "ruleType" = 'ANALYSIS_PARAMETER' AND "leadStage" IS NULL;
        `);
        await prisma.appSetting.upsert({
          where: { key: migrationKeyV5 },
          create: { key: migrationKeyV5, value: "true" },
          update: { value: "true" },
        });
      }

      const migrationKeyV6 = "erp_rules_8_stage_v6";
      const existingV6 = await prisma.appSetting.findUnique({
        where: { key: migrationKeyV6 },
      });
      if (!existingV6) {
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET
            "checkAnalysisParam" = false,
            "crmStage" = 'QUALIFIED'::"LeadStatus",
            "leadStage" = 'PROJECT_QUALIFIED',
            "metaQualify" = false,
            "projectQualify" = true,
            "isJunk" = false,
            "sendToCapi" = true,
            "capiEventName" = 'QualifiedLead',
            "updatedAt" = NOW()
          WHERE "ruleType" = 'STATUS'
            AND LOWER("erpStatus") IN (
              'svs', 'sbs', 'svp', 'svc',
              'site visit schedule', 'site visit scheduled',
              'site visit pending', 'site visit cancel', 'site visit cancelled'
            );
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET
            "checkAnalysisParam" = false,
            "crmStage" = 'CONVERTED'::"LeadStatus",
            "leadStage" = 'SITE_VISITED',
            "metaQualify" = false,
            "projectQualify" = true,
            "isJunk" = false,
            "sendToCapi" = true,
            "capiEventName" = 'Purchase',
            "updatedAt" = NOW()
          WHERE "ruleType" = 'STATUS'
            AND LOWER("erpStatus") IN ('ste', 'site to enquiry', 'site to inquiry', 'site enquiry', 'sent to inquiry', 'send to enquiry', 'site visit done');
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET
            "checkAnalysisParam" = false,
            "crmStage" = 'CONVERTED'::"LeadStatus",
            "leadStage" = 'BOOKED',
            "metaQualify" = false,
            "projectQualify" = true,
            "isJunk" = false,
            "sendToCapi" = true,
            "capiEventName" = 'Purchase',
            "updatedAt" = NOW()
          WHERE "ruleType" = 'STATUS'
            AND LOWER("erpStatus") IN ('booked', 'converted', 'won');
        `);
        await prisma.$executeRawUnsafe(`
          UPDATE "erp_status_rules" SET
            "crmStage" = 'QUALIFIED'::"LeadStatus",
            "leadStage" = 'META_QUALIFIED',
            "metaQualify" = true,
            "projectQualify" = false,
            "isJunk" = false,
            "sendToCapi" = true,
            "capiEventName" = 'QualifiedLead',
            "updatedAt" = NOW()
          WHERE "ruleType" = 'ANALYSIS_PARAMETER'
            AND LOWER("erpStatus") IN (
              'pm', 'lm', 'price mismatch', 'location mismatch', 'property mismatch',
              'inventory issue', 'inventory mismatch',
              'booked in other gpp project', 'booked in other project',
              'cross pitched to other gpp project'
            );
        `);
        await prisma.appSetting.upsert({
          where: { key: migrationKeyV6 },
          create: { key: migrationKeyV6, value: "true" },
          update: { value: "true" },
        });
      }

    erpRulesMigrated = true;
  } catch {
    // Allow callers to surface DB connectivity issues cleanly
  }
}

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

export function resolveRuleLeadStage(rule: {
  leadStage?: string | null;
  crmStage: LeadStatus;
  metaQualify: boolean;
  projectQualify: boolean;
  isJunk: boolean;
  erpStatus?: string;
}): LeadStageValue {
  if (isValidLeadStage(rule.leadStage)) {
    return rule.leadStage;
  }
  if (rule.isJunk) return "JUNK";
  if (rule.crmStage === "DISQUALIFIED") return "NOT_INTERESTED";
  if (rule.crmStage === "CONVERTED") {
    const lower = (rule.erpStatus ?? "").trim().toLowerCase();
    return lower === "booked" || lower === "won" || lower === "converted"
      ? "BOOKED"
      : "SITE_VISITED";
  }
  if (rule.crmStage === "QUALIFIED" || rule.metaQualify || rule.projectQualify) {
    return rule.projectQualify ? "PROJECT_QUALIFIED" : "META_QUALIFIED";
  }
  const lower = (rule.erpStatus ?? "").trim().toLowerCase();
  return lower === "draft" || lower === "new lead" ? "DRAFT" : "IN_PROGRESS";
}

export function deriveCrmStageFromFlags(input: {
  metaQualify: boolean;
  projectQualify: boolean;
  isJunk: boolean;
  leadStage?: string | null;
  currentStage?: LeadStatus;
}): LeadStatus {
  if (isValidLeadStage(input.leadStage)) {
    return stageToMacroStatus(input.leadStage);
  }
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

export function defaultFlagsForRule(erpStatus: string, crmStage: LeadStatus, _sendToCapi: boolean) {
  if (crmStage === "DISQUALIFIED") {
    return { metaQualify: false, projectQualify: false, isJunk: true };
  }
  if (crmStage === "CONVERTED") {
    return { metaQualify: false, projectQualify: true, isJunk: false };
  }
  if (crmStage === "QUALIFIED") {
    const isCrossOrMismatch = CROSS_PROJECT_OR_MISMATCH_PARAMS.has(erpStatus.trim().toLowerCase());
    return {
      metaQualify: isCrossOrMismatch,
      projectQualify: !isCrossOrMismatch,
      isJunk: false,
    };
  }
  return { metaQualify: false, projectQualify: false, isJunk: false };
}

export const DEFAULT_ERP_STATUS_RULES: Array<{
  erpStatus: string;
  ruleType: ErpRuleType;
  checkAnalysisParam?: boolean;
  crmStage: LeadStatus;
  metaQualify?: boolean;
  projectQualify?: boolean;
  isJunk?: boolean;
  sendToCapi: boolean;
  capiEventName: string;
  description: string;
}> = [
  // StrategicERP Analysis Parameters
  {
    erpStatus: "Just Exploring",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Re-Open",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Site Visit Schedule",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter: Site Visit Schedule — Meta Qualify + Project Qualify",
  },
  {
    erpStatus: "Site Visited",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Interested",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter: Interested — Qualified",
  },
  {
    erpStatus: "Plan Dropped",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Looking for commercial property",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Cross Pitched to Other GPP Project",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Immediate Possession",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Booked in other project",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Investment",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Pre Launch",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Inventory Issue",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter: Inventory Issue/Mismatch — Meta Qualify only",
  },
  {
    erpStatus: "Booked In Other GPP Project",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Price mismatch",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Qualified: TRUE • Push to Meta: TRUE",
  },
  {
    erpStatus: "Property Mismatch",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter (Inactive in ERP) • Meta Qualify only",
  },
  {
    erpStatus: "Location Mismatch",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter: Location Mismatch — Meta Qualify only",
  },

  // RNR / Follow-Up Analysis Parameters (Push to Meta = FALSE)
  {
    erpStatus: "Call Disconnected",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "1st RNR",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "2nd RNR",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "3rd RNR",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "RNR",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter (Inactive in ERP) • Push to Meta: FALSE",
  },
  {
    erpStatus: "Continues RNR",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "Didn't Disclose",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "In Progress",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "RAW",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Push to Meta: FALSE",
  },
  {
    erpStatus: "Channel Partner Enquiry",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Junk • Push to Meta: FALSE",
  },
  {
    erpStatus: "Duplicate Lead",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Junk • Push to Meta: FALSE",
  },
  {
    erpStatus: "Marketing Enquiry",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Junk • Push to Meta: FALSE",
  },
  {
    erpStatus: "Junk Lead",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Junk • Push to Meta: FALSE",
  },
  {
    erpStatus: "Not Interested",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "DISQUALIFIED",
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter (Inactive in ERP) • Junk • Push to Meta: FALSE",
  },
  {
    erpStatus: "Wrong Number",
    ruleType: "ANALYSIS_PARAMETER",
    crmStage: "DISQUALIFIED",
    isJunk: true,
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Analysis Parameter • Junk • Push to Meta: FALSE",
  },

  // Authoritative StrategicERP Direct Statuses
  {
    erpStatus: "Draft",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "RAW",
    metaQualify: false,
    projectQualify: false,
    isJunk: false,
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Draft — stays IN PROGRESS, CAPI OFF",
  },
  {
    erpStatus: "Interested",
    ruleType: "STATUS",
    checkAnalysisParam: true,
    crmStage: "RAW",
    metaQualify: false,
    projectQualify: false,
    isJunk: false,
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Checks Analysis Parameter (RNR / Interest / Mismatch)",
  },
  {
    erpStatus: "Site Visit Schedule",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Site Visit Schedule — Meta Qualify + Project Qualify",
  },
  {
    erpStatus: "Site Visit Scheduled",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Site Visit Scheduled — Meta Qualify + Project Qualify",
  },
  {
    erpStatus: "Site Visit Pending",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Site Visit Pending — Meta Qualify only (not Project Qualify)",
  },
  {
    erpStatus: "Site Visit Cancel",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "QUALIFIED",
    metaQualify: true,
    projectQualify: false,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Site Visit Cancel — Meta Qualify only (not Project Qualify)",
  },
  {
    erpStatus: "Not Interested",
    ruleType: "STATUS",
    checkAnalysisParam: true,
    crmStage: "DISQUALIFIED",
    metaQualify: false,
    projectQualify: false,
    isJunk: false,
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Checks Analysis Parameter; if none of 3 flags set, marks Not Interested",
  },
  {
    erpStatus: "Sent to Inquiry",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "CONVERTED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "Purchase",
    description: "Direct Status: Sent to Inquiry — Direct CONVERTED (Purchase)",
  },
  {
    erpStatus: "Send to Enquiry",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "CONVERTED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "Purchase",
    description: "Direct Status: Send to Enquiry — Direct CONVERTED (Purchase)",
  },
  {
    erpStatus: "Site Visit Done",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Customer visited the project site",
  },
  {
    erpStatus: "Qualified",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "QUALIFIED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Explicitly marked Qualified in ERP",
  },
  {
    erpStatus: "Booked",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "CONVERTED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "Purchase",
    description: "Direct Status: Unit booked / converted in ERP",
  },
  {
    erpStatus: "Converted",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "CONVERTED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "Purchase",
    description: "Direct Status: Explicitly marked Converted in ERP",
  },
  {
    erpStatus: "Won",
    ruleType: "STATUS",
    checkAnalysisParam: false,
    crmStage: "CONVERTED",
    metaQualify: false,
    projectQualify: true,
    isJunk: false,
    sendToCapi: true,
    capiEventName: "Purchase",
    description: "Direct Status: Deal closed / won in ERP",
  },
  {
    erpStatus: "Follow Up",
    ruleType: "STATUS",
    checkAnalysisParam: true,
    crmStage: "RAW",
    metaQualify: false,
    projectQualify: false,
    isJunk: false,
    sendToCapi: false,
    capiEventName: "QualifiedLead",
    description: "Direct Status: Checks Analysis Parameter — ongoing follow-up",
  },
];

export async function ensureDefaultErpStatusRules() {
  await ensureErpStatusRuleColumns();
  const existing = await prisma.$queryRaw<Array<{ erpStatus: string; ruleType: string }>>`
    SELECT "erpStatus", "ruleType" FROM "erp_status_rules"
  `;
  const existingKeys = new Set(
    existing.map((r) => `${r.ruleType}::${r.erpStatus.trim().toLowerCase()}`)
  );

  const missing = DEFAULT_ERP_STATUS_RULES.filter(
    (r) => !existingKeys.has(`${r.ruleType}::${r.erpStatus.trim().toLowerCase()}`)
  ).map((r) => {
    const defaults = defaultFlagsForRule(r.erpStatus, r.crmStage, r.sendToCapi);
    return {
      erpStatus: r.erpStatus,
      ruleType: r.ruleType,
      checkAnalysisParam: Boolean(r.checkAnalysisParam),
      crmStage: r.crmStage,
      leadStage: resolveRuleLeadStage({
        crmStage: r.crmStage,
        metaQualify: r.metaQualify ?? defaults.metaQualify,
        projectQualify: r.projectQualify ?? defaults.projectQualify,
        isJunk: r.isJunk ?? defaults.isJunk,
        erpStatus: r.erpStatus,
      }),
      metaQualify: r.metaQualify ?? defaults.metaQualify,
      projectQualify: r.projectQualify ?? defaults.projectQualify,
      isJunk: r.isJunk ?? defaults.isJunk,
      sendToCapi: r.sendToCapi,
      capiEventName: r.capiEventName,
      description: r.description,
    };
  });

  if (missing.length === 0) return;

  for (const item of missing) {
    const newId = `c${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    await prisma.$executeRaw`
      INSERT INTO "erp_status_rules" (
        "id", "erpStatus", "ruleType", "checkAnalysisParam", "crmStage", "leadStage",
        "metaQualify", "projectQualify", "isJunk", "sendToCapi",
        "capiEventName", "description", "isActive", "createdAt", "updatedAt"
      )
      VALUES (
        ${newId}, ${item.erpStatus}, ${item.ruleType}, ${item.checkAnalysisParam},
        ${item.crmStage}::"LeadStatus", ${item.leadStage}, ${item.metaQualify}, ${item.projectQualify},
        ${item.isJunk}, ${item.sendToCapi}, ${item.capiEventName}, ${item.description},
        true, NOW(), NOW()
      )
      ON CONFLICT ("erpStatus", "ruleType") DO NOTHING
    `;
  }
}

export type ErpStatusRuleWithFlags = {
  id: string;
  erpStatus: string;
  ruleType: ErpRuleType;
  checkAnalysisParam: boolean;
  crmStage: LeadStatus;
  leadStage: LeadStageValue;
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
 * Loads all ERP rules with separated ruleType ("STATUS" | "ANALYSIS_PARAMETER")
 * and checkAnalysisParam flag directly via SQL so cached dev PrismaClients always stay synced.
 */
export async function listErpStatusRulesWithFlags(): Promise<ErpStatusRuleWithFlags[]> {
  await ensureErpStatusRuleColumns();
  const rows = await prisma.$queryRaw<
    Array<Omit<ErpStatusRuleWithFlags, "leadStage"> & { leadStage: string | null }>
  >`
    SELECT "id", "erpStatus", "ruleType", "checkAnalysisParam", "crmStage", "leadStage",
           "metaQualify", "projectQualify", "isJunk", "sendToCapi",
           "capiEventName", "description", "isActive", "createdAt", "updatedAt"
    FROM "erp_status_rules"
    ORDER BY "ruleType" DESC, "sendToCapi" DESC, "erpStatus" ASC
  `;
  return rows.map((r) => {
    const metaQualify = Boolean(r.metaQualify);
    const projectQualify = Boolean(r.projectQualify);
    const isJunk = Boolean(r.isJunk);
    return {
      ...r,
      ruleType: r.ruleType === "STATUS" ? "STATUS" : "ANALYSIS_PARAMETER",
      checkAnalysisParam: Boolean(r.checkAnalysisParam),
      metaQualify,
      projectQualify,
      isJunk,
      leadStage: resolveRuleLeadStage({
        leadStage: r.leadStage,
        crmStage: r.crmStage,
        metaQualify,
        projectQualify,
        isJunk,
        erpStatus: r.erpStatus,
      }),
    };
  });
}

/**
 * Persists an ERP status or analysis parameter rule safely across HMR restarts.
 */
export async function saveErpStatusRuleSafe(input: {
  id?: string;
  erpStatus: string;
  ruleType?: ErpRuleType;
  checkAnalysisParam?: boolean;
  crmStage: LeadStatus;
  leadStage?: LeadStageValue;
  metaQualify: boolean;
  projectQualify: boolean;
  isJunk: boolean;
  sendToCapi: boolean;
  capiEventName: string;
  description: string | null;
  isActive: boolean;
}): Promise<ErpStatusRuleWithFlags> {
  await ensureErpStatusRuleColumns();
  const ruleType: ErpRuleType = input.ruleType === "STATUS" ? "STATUS" : "ANALYSIS_PARAMETER";
  const checkAnalysisParam = ruleType === "STATUS" ? Boolean(input.checkAnalysisParam) : false;

  let leadStage: LeadStageValue;
  let crmStage: LeadStatus;
  let metaQualify: boolean;
  let projectQualify: boolean;
  let isJunk: boolean;
  let sendToCapi: boolean;

  if (checkAnalysisParam) {
    const lowerStatus = input.erpStatus.trim().toLowerCase();
    const isNotInt = lowerStatus === "not interested" || lowerStatus === "ni";
    leadStage = isNotInt ? "NOT_INTERESTED" : "IN_PROGRESS";
    crmStage = isNotInt ? "DISQUALIFIED" : "RAW";
    metaQualify = false;
    projectQualify = false;
    isJunk = false;
    sendToCapi = false;
  } else if (input.leadStage && isValidLeadStage(input.leadStage)) {
    leadStage = input.leadStage;
    crmStage = stageToMacroStatus(leadStage);
    metaQualify = leadStage === "META_QUALIFIED";
    projectQualify =
      leadStage === "PROJECT_QUALIFIED" ||
      leadStage === "SITE_VISITED" ||
      leadStage === "BOOKED";
    isJunk = leadStage === "JUNK";
    sendToCapi =
      leadStage === "META_QUALIFIED" ||
      leadStage === "PROJECT_QUALIFIED" ||
      leadStage === "SITE_VISITED" ||
      leadStage === "BOOKED";
  } else {
    isJunk = Boolean(input.isJunk);
    projectQualify = isJunk ? false : Boolean(input.projectQualify);
    metaQualify = isJunk || projectQualify ? false : Boolean(input.metaQualify);
    sendToCapi = !isJunk && (metaQualify || projectQualify);
    crmStage = isJunk
      ? "DISQUALIFIED"
      : metaQualify || projectQualify
        ? input.crmStage === "CONVERTED"
          ? "CONVERTED"
          : "QUALIFIED"
        : "RAW";
    leadStage = resolveRuleLeadStage({
      crmStage,
      metaQualify,
      projectQualify,
      isJunk,
      erpStatus: input.erpStatus,
    });
  }

  if (input.id) {
    const rows = await prisma.$queryRaw<
      Array<Omit<ErpStatusRuleWithFlags, "leadStage"> & { leadStage: string | null }>
    >`
      UPDATE "erp_status_rules"
      SET
        "erpStatus" = ${input.erpStatus},
        "ruleType" = ${ruleType},
        "checkAnalysisParam" = ${checkAnalysisParam},
        "crmStage" = ${crmStage}::"LeadStatus",
        "leadStage" = ${leadStage},
        "metaQualify" = ${metaQualify},
        "projectQualify" = ${projectQualify},
        "isJunk" = ${isJunk},
        "sendToCapi" = ${sendToCapi},
        "capiEventName" = ${input.capiEventName},
        "description" = ${input.description},
        "isActive" = ${input.isActive},
        "updatedAt" = NOW()
      WHERE "id" = ${input.id}
      RETURNING "id", "erpStatus", "ruleType", "checkAnalysisParam", "crmStage", "leadStage",
                "metaQualify", "projectQualify", "isJunk", "sendToCapi",
                "capiEventName", "description", "isActive", "createdAt", "updatedAt"
    `;
    if (rows[0]) {
      return {
        ...rows[0],
        ruleType: rows[0].ruleType === "STATUS" ? "STATUS" : "ANALYSIS_PARAMETER",
        checkAnalysisParam: Boolean(rows[0].checkAnalysisParam),
        leadStage: resolveRuleLeadStage({
          leadStage: rows[0].leadStage,
          crmStage: rows[0].crmStage,
          metaQualify: Boolean(rows[0].metaQualify),
          projectQualify: Boolean(rows[0].projectQualify),
          isJunk: Boolean(rows[0].isJunk),
          erpStatus: rows[0].erpStatus,
        }),
      };
    }
    throw new Error(`Rule id ${input.id} not found`);
  }

  const newId = `c${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const rows = await prisma.$queryRaw<
    Array<Omit<ErpStatusRuleWithFlags, "leadStage"> & { leadStage: string | null }>
  >`
    INSERT INTO "erp_status_rules" (
      "id", "erpStatus", "ruleType", "checkAnalysisParam", "crmStage", "leadStage",
      "metaQualify", "projectQualify", "isJunk", "sendToCapi",
      "capiEventName", "description", "isActive", "createdAt", "updatedAt"
    )
    VALUES (
      ${newId}, ${input.erpStatus}, ${ruleType}, ${checkAnalysisParam},
      ${crmStage}::"LeadStatus", ${leadStage}, ${metaQualify}, ${projectQualify},
      ${isJunk}, ${sendToCapi}, ${input.capiEventName}, ${input.description},
      ${input.isActive}, NOW(), NOW()
    )
    ON CONFLICT ("erpStatus", "ruleType") DO UPDATE SET
      "checkAnalysisParam" = EXCLUDED."checkAnalysisParam",
      "crmStage" = EXCLUDED."crmStage",
      "leadStage" = EXCLUDED."leadStage",
      "metaQualify" = EXCLUDED."metaQualify",
      "projectQualify" = EXCLUDED."projectQualify",
      "isJunk" = EXCLUDED."isJunk",
      "sendToCapi" = EXCLUDED."sendToCapi",
      "capiEventName" = EXCLUDED."capiEventName",
      "description" = EXCLUDED."description",
      "isActive" = EXCLUDED."isActive",
      "updatedAt" = NOW()
    RETURNING "id", "erpStatus", "ruleType", "checkAnalysisParam", "crmStage", "leadStage",
              "metaQualify", "projectQualify", "isJunk", "sendToCapi",
              "capiEventName", "description", "isActive", "createdAt", "updatedAt"
  `;
  if (rows[0]) {
    return {
      ...rows[0],
      ruleType: rows[0].ruleType === "STATUS" ? "STATUS" : "ANALYSIS_PARAMETER",
      checkAnalysisParam: Boolean(rows[0].checkAnalysisParam),
      leadStage: resolveRuleLeadStage({
        leadStage: rows[0].leadStage,
        crmStage: rows[0].crmStage,
        metaQualify: Boolean(rows[0].metaQualify),
        projectQualify: Boolean(rows[0].projectQualify),
        isJunk: Boolean(rows[0].isJunk),
        erpStatus: rows[0].erpStatus,
      }),
    };
  }
  throw new Error(`Failed to upsert ERP status rule "${input.erpStatus}"`);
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
 * Resolves the winning ERP rule with separated STATUS vs ANALYSIS_PARAMETER logic:
 * 1. Direct ERP Status with `checkAnalysisParam = false` & active decides immediately
 *    (Draft, Sent to Inquiry, Site Visit Schedule, Site Visit Pending, Site Visit Cancel, Booked).
 * 2. Direct ERP Status with `checkAnalysisParam = true` (e.g. "Interested", "Not Interested")
 *    looks up the Analysis Parameter table:
 *    - If parameter has Meta Qualify / Project Qualify / Junk -> Analysis Parameter decides.
 *    - If parameter has NONE of the 3 flags checked (or no parameter sent):
 *      • Direct Status "Not Interested" -> DISQUALIFIED (Not Interested, CAPI OFF)
 *      • Direct Status "Interested" / "Follow Up" -> RAW (IN PROCESS, CAPI OFF)
 */
export function resolveWinningErpRule(
  statusRule: ErpStatusRuleWithFlags | null,
  paramRule: ErpStatusRuleWithFlags | null
): ErpStatusRuleWithFlags | null {
  // 1. Direct ERP Status without AP check (Draft, SVS/SVP/SVC -> PQ, STE -> Site Visited, Booked -> Booked)
  if (statusRule?.isActive && !statusRule.checkAnalysisParam) {
    return {
      ...statusRule,
      leadStage: resolveRuleLeadStage(statusRule),
    };
  }

  const statusIsNotInterested = Boolean(
    statusRule?.isActive &&
      statusRule.checkAnalysisParam &&
      (resolveRuleLeadStage(statusRule) === "NOT_INTERESTED" ||
        statusRule.crmStage === "DISQUALIFIED" ||
        ["ni", "not interested"].includes(statusRule.erpStatus.trim().toLowerCase()))
  );

  // 2. Interested / NI checks Analysis Parameter (AP)
  if (paramRule?.isActive) {
    const paramStage = resolveRuleLeadStage(paramRule);

    // AP explicitly qualifies for MQ, PQ, Site Visited, Booked, Junk, or NI
    if (paramStage !== "IN_PROGRESS" && paramStage !== "DRAFT") {
      return {
        ...paramRule,
        leadStage: paramStage,
        crmStage: stageToMacroStatus(paramStage),
      };
    }

    // AP evaluates to In Progress (e.g. RNR):
    // Rule Sheet Row 10 + Row 24: NI + In Progress AP => override Lead Status to NI (Not Interested)
    if (statusIsNotInterested) {
      return {
        ...statusRule!,
        leadStage: "NOT_INTERESTED",
        crmStage: "DISQUALIFIED",
        sendToCapi: false,
      };
    }

    return {
      ...paramRule,
      leadStage: "IN_PROGRESS",
      crmStage: "RAW",
      sendToCapi: false,
    };
  }

  // 3. AP is Empty
  if (statusRule?.isActive && statusRule.checkAnalysisParam) {
    if (statusIsNotInterested) {
      return {
        ...statusRule,
        leadStage: "NOT_INTERESTED",
        crmStage: "DISQUALIFIED",
        sendToCapi: false,
      };
    }
    return {
      ...statusRule,
      leadStage: "IN_PROGRESS",
      crmStage: "RAW",
      sendToCapi: false,
    };
  }

  const fallback = paramRule ?? statusRule;
  if (!fallback) return null;
  const fallbackStage = resolveRuleLeadStage(fallback);
  return {
    ...fallback,
    leadStage: fallbackStage,
    crmStage: stageToMacroStatus(fallbackStage),
    sendToCapi:
      fallbackStage === "META_QUALIFIED" ||
      fallbackStage === "PROJECT_QUALIFIED" ||
      fallbackStage === "SITE_VISITED" ||
      fallbackStage === "BOOKED",
  };
}

export async function processIncomingErpStatus(input: IncomingErpReturnPayload) {
  await ensureDefaultErpStatusRules();

  const cleanedStatus = input.erpStatus?.trim() || null;
  const cleanedParam = input.analysisParameter?.trim() || null;
  const match = await matchLeadForErpReturn(input);

  // Lookup or auto-discover rules separately for STATUS vs ANALYSIS_PARAMETER
  const existingRules = await listErpStatusRulesWithFlags();
  const findOrCreateRule = async (
    label: string | null,
    ruleType: ErpRuleType
  ): Promise<ErpStatusRuleWithFlags | null> => {
    if (!label) return null;
    const found = findErpRuleInList(existingRules, label, ruleType);
    if (found) return found;
    const isStatus = ruleType === "STATUS";
    const created = await saveErpStatusRuleSafe({
      erpStatus: label,
      ruleType,
      checkAnalysisParam: isStatus,
      crmStage: "RAW",
      metaQualify: false,
      projectQualify: false,
      isJunk: false,
      sendToCapi: false,
      capiEventName: "QualifiedLead",
      description: isStatus
        ? "Auto-discovered ERP Status (Checks Analysis Parameter by default)"
        : "Auto-discovered Analysis Parameter (configure Meta/Project Qualify & CAPI rule)",
      isActive: true,
    });
    existingRules.push(created);
    return created;
  };

  const statusRule = await findOrCreateRule(cleanedStatus, "STATUS");
  const paramRule = await findOrCreateRule(cleanedParam, "ANALYSIS_PARAMETER");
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
  const nextLeadStage: LeadStageValue = winningRule?.isActive
    ? resolveRuleLeadStage(winningRule)
    : isValidLeadStage(lead.leadStage)
      ? lead.leadStage
      : "DRAFT";
  const eligibleForCapi =
    Boolean(winningRule?.isActive && winningRule?.sendToCapi) &&
    (nextStage === "QUALIFIED" || nextStage === "CONVERTED");

  // ERP Status stores the exact ERP Lead Status value (separate from Analysis Parameter)
  const erpStatusDisplayValue = cleanedStatus || lead.erpStatus || null;

  // Avoid duplicate CAPI fire if lead already sent this exact stage/status
  const alreadySyncedSameStage =
    lead.capiSyncStatus === "SYNCED" &&
    lead.leadStage === nextLeadStage &&
    lead.status === nextStage &&
    (lead.erpStatus ?? "").toLowerCase() === (erpStatusDisplayValue ?? "").toLowerCase();

  const shouldAutoDispatchCapi = !capiAutoPaused && eligibleForCapi && !alreadySyncedSameStage;

  // If StrategicERP confirms this exact lead (mobile + project + source) via return webhook,
  // any earlier timeout/abort failure is reconciled to SYNCED so users don't see false FAILED or duplicate-retry.
  const verifiedSyncPatch =
    match.verificationStatus === "VERIFIED" && lead.erpSyncStatus !== "SYNCED"
      ? {
          erpSyncStatus: "SYNCED" as const,
          erpInDlq: false,
          erpLastError: null,
          erpSyncedAt: lead.erpSyncedAt ?? new Date(),
        }
      : {};

  await prisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: nextStage,
        leadStage: nextLeadStage,
        erpStatus: erpStatusDisplayValue,
        erpLeadStage: cleanedStatus ?? lead.erpLeadStage,
        erpAnalysisParam: cleanedParam ?? lead.erpAnalysisParam,
        erpProjectName: input.projectName?.trim() || lead.erpProjectName,
        erpStatusUpdatedAt: new Date(),
        erpVerificationStatus: match.verificationStatus,
        erpVerificationNotes: match.verificationNotes,
        ...verifiedSyncPatch,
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
          erpProjectName: input.projectName ?? null,
          erpSourceName: input.sourceName ?? null,
          erpName: input.name ?? null,
          erpMobile: input.mobile ?? null,
          verificationStatus: match.verificationStatus,
          verificationNotes: match.verificationNotes,
          mappedStage: nextStage,
          leadStage: nextLeadStage,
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
