import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import {
  ensureCrossPitchTables,
  inferProjectLabel,
  normalizeProjectKey,
} from "@/lib/cross-pitch";
import { deliverCrossPitchToErp } from "@/lib/erp-sync";
import { logger } from "@/lib/logger";
import type { NormalizedWebsiteLead } from "@/lib/website-mysql";

export const AUTO_CROSS_PITCH_MASTER_KEY = "auto_cross_pitch_enabled";
export const ALL_SOURCE_PROJECTS = "ALL";

export interface AutoCrossPitchRuleRow {
  id: string;
  platformKey: string;
  sourceProject: string;
  targetProject: string;
  isEnabled: boolean;
  enabledAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export function normalizeSourceProjectValue(sourceProject?: string | null): string {
  const trimmed = (sourceProject ?? "").trim();
  if (!trimmed || trimmed.toUpperCase() === ALL_SOURCE_PROJECTS) {
    return ALL_SOURCE_PROJECTS;
  }
  return trimmed;
}

function selectMatchingAutoRule(
  rules: AutoCrossPitchRuleRow[],
  platformKey: string,
  fromProject?: string | null
): AutoCrossPitchRuleRow | undefined {
  const pKey = platformKey.trim().toUpperCase();
  const candidates = rules.filter(
    (r) => r.isEnabled && r.platformKey.trim().toUpperCase() === pKey
  );
  if (candidates.length === 0) return undefined;

  const fromNorm = normalizeProjectKey(fromProject);
  if (fromNorm && fromNorm !== "unmapped project") {
    const exactMatch = candidates.find(
      (r) =>
        r.sourceProject.toUpperCase() !== ALL_SOURCE_PROJECTS &&
        normalizeProjectKey(r.sourceProject) === fromNorm
    );
    if (exactMatch) return exactMatch;
  }

  return candidates.find((r) => r.sourceProject.toUpperCase() === ALL_SOURCE_PROJECTS);
}

let autoTableEnsured = false;

export async function ensureAutoCrossPitchTable(): Promise<void> {
  await ensureCrossPitchTables();
  if (autoTableEnsured) return;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "auto_cross_pitch_rules" (
        "id" TEXT NOT NULL,
        "platformKey" TEXT NOT NULL,
        "sourceProject" TEXT NOT NULL DEFAULT 'ALL',
        "targetProject" TEXT NOT NULL,
        "isEnabled" BOOLEAN NOT NULL DEFAULT true,
        "enabledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "auto_cross_pitch_rules_pkey" PRIMARY KEY ("id")
      );
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "auto_cross_pitch_rules"
      ADD COLUMN IF NOT EXISTS "sourceProject" TEXT NOT NULL DEFAULT 'ALL';
    `);
    await prisma.$executeRawUnsafe(`
      DROP INDEX IF EXISTS "auto_cross_pitch_rules_platformKey_key";
    `);
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "auto_cross_pitch_rules_platformKey_sourceProject_key"
      ON "auto_cross_pitch_rules"("platformKey", "sourceProject");
    `);
    autoTableEnsured = true;
  } catch {
    // Let callers surface genuine DB connectivity errors
  }
}

export async function isAutoCrossPitchMasterEnabled(): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({
    where: { key: AUTO_CROSS_PITCH_MASTER_KEY },
  });
  return row ? row.value !== "false" : true;
}

export async function setAutoCrossPitchMasterEnabled(enabled: boolean): Promise<boolean> {
  await prisma.appSetting.upsert({
    where: { key: AUTO_CROSS_PITCH_MASTER_KEY },
    create: { key: AUTO_CROSS_PITCH_MASTER_KEY, value: enabled ? "true" : "false" },
    update: { value: enabled ? "true" : "false" },
  });
  return enabled;
}

export async function listAutoCrossPitchRules(): Promise<AutoCrossPitchRuleRow[]> {
  await ensureAutoCrossPitchTable();
  return prisma.$queryRaw<AutoCrossPitchRuleRow[]>`
    SELECT "id", "platformKey", "sourceProject", "targetProject", "isEnabled", "enabledAt", "createdAt", "updatedAt"
    FROM "auto_cross_pitch_rules"
    ORDER BY "createdAt" ASC
  `;
}

export async function upsertAutoCrossPitchRule(params: {
  platformKey: string;
  sourceProject?: string;
  targetProject: string;
  isEnabled?: boolean;
}): Promise<AutoCrossPitchRuleRow> {
  await ensureAutoCrossPitchTable();
  const key = params.platformKey.trim();
  const source = normalizeSourceProjectValue(params.sourceProject);
  const target = params.targetProject.trim();
  const enabled = params.isEnabled ?? true;
  const newId = `c${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;

  const rows = await prisma.$queryRaw<AutoCrossPitchRuleRow[]>`
    INSERT INTO "auto_cross_pitch_rules" (
      "id", "platformKey", "sourceProject", "targetProject", "isEnabled", "enabledAt", "createdAt", "updatedAt"
    )
    VALUES (
      ${newId}, ${key}, ${source}, ${target}, ${enabled}, NOW(), NOW(), NOW()
    )
    ON CONFLICT ("platformKey", "sourceProject") DO UPDATE SET
      "targetProject" = EXCLUDED."targetProject",
      "isEnabled" = EXCLUDED."isEnabled",
      "enabledAt" = CASE
        WHEN "auto_cross_pitch_rules"."isEnabled" = false AND EXCLUDED."isEnabled" = true
        THEN NOW()
        WHEN "auto_cross_pitch_rules"."targetProject" <> EXCLUDED."targetProject" AND EXCLUDED."isEnabled" = true
        THEN NOW()
        ELSE "auto_cross_pitch_rules"."enabledAt"
      END,
      "updatedAt" = NOW()
    RETURNING "id", "platformKey", "sourceProject", "targetProject", "isEnabled", "enabledAt", "createdAt", "updatedAt"
  `;
  return rows[0];
}

export async function updateAutoCrossPitchRuleTarget(
  id: string,
  targetProject: string
): Promise<AutoCrossPitchRuleRow | null> {
  await ensureAutoCrossPitchTable();
  const target = targetProject.trim();
  const rows = await prisma.$queryRaw<AutoCrossPitchRuleRow[]>`
    UPDATE "auto_cross_pitch_rules"
    SET
      "targetProject" = ${target},
      "enabledAt" = CASE
        WHEN "targetProject" <> ${target} AND "isEnabled" = true THEN NOW()
        ELSE "enabledAt"
      END,
      "updatedAt" = NOW()
    WHERE "id" = ${id}
    RETURNING "id", "platformKey", "sourceProject", "targetProject", "isEnabled", "enabledAt", "createdAt", "updatedAt"
  `;
  return rows[0] ?? null;
}

export async function setAutoCrossPitchRuleToggle(
  id: string,
  isEnabled: boolean
): Promise<AutoCrossPitchRuleRow | null> {
  await ensureAutoCrossPitchTable();
  const rows = await prisma.$queryRaw<AutoCrossPitchRuleRow[]>`
    UPDATE "auto_cross_pitch_rules"
    SET
      "isEnabled" = ${isEnabled},
      "enabledAt" = CASE
        WHEN ${isEnabled} = true AND "isEnabled" = false THEN NOW()
        ELSE "enabledAt"
      END,
      "updatedAt" = NOW()
    WHERE "id" = ${id}
    RETURNING "id", "platformKey", "sourceProject", "targetProject", "isEnabled", "enabledAt", "createdAt", "updatedAt"
  `;
  return rows[0] ?? null;
}

export async function deleteAutoCrossPitchRule(id: string): Promise<void> {
  await ensureAutoCrossPitchTable();
  await prisma.$executeRaw`DELETE FROM "auto_cross_pitch_rules" WHERE "id" = ${id}`;
}

/**
 * Automatically cross-pitches a newly ingested Meta Lead Ad or External Provider lead
 * when an active platform rule + target Cross-Pitch mapping exist.
 * Enforces the strict 1-time Cross-Pitch lock and same-project guard.
 */
export async function maybeAutoCrossPitchCrmLead(leadId: string): Promise<{
  attempted: boolean;
  status?: "SYNCED" | "FAILED" | "SKIPPED";
  reason?: string;
}> {
  try {
    const masterEnabled = await isAutoCrossPitchMasterEnabled();
    if (!masterEnabled) {
      return { attempted: false, reason: "Master auto cross-pitch is OFF" };
    }

    const rules = await listAutoCrossPitchRules();
    const activeRules = rules.filter((r) => r.isEnabled);
    if (activeRules.length === 0) {
      return { attempted: false, reason: "No enabled platform rules" };
    }

    const lead = await prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead) return { attempted: false, reason: "Lead not found" };

    const plat = (lead.platform ?? "").trim();
    const platformKey = plat.startsWith("PROVIDER:") ? plat : "META_LEAD_ADS";

    const formMapping = lead.formId
      ? await prisma.metaFormMapping.findUnique({
          where: { formId: lead.formId },
          select: { formName: true, projectName: true },
        })
      : null;

    const fromProject = inferProjectLabel(
      formMapping?.projectName,
      lead.erpProjectName,
      lead.campaignName,
      formMapping?.formName
    );

    const matchingRule = selectMatchingAutoRule(activeRules, platformKey, fromProject);
    if (!matchingRule) {
      return {
        attempted: false,
        reason: `No active auto rule for ${platformKey} (${fromProject})`,
      };
    }

    // Only auto-pitch leads captured at/after the rule was enabled
    const leadTs = (lead.metaCreatedTime ?? lead.createdAt).getTime();
    if (leadTs < matchingRule.enabledAt.getTime() - 60_000) {
      return { attempted: false, reason: "Historical lead before rule activation" };
    }

    const existingCp = await prisma.crossPitchRecord.findUnique({
      where: { leadKey: lead.id },
    });
    if (existingCp?.crossPitchedAt && existingCp.erpStatus === "SYNCED") {
      return { attempted: false, status: "SKIPPED", reason: "Already one-time cross-pitched" };
    }

    const mapping = await prisma.crossPitchMapping.findFirst({
      where: {
        targetProject: { equals: matchingRule.targetProject, mode: "insensitive" },
        isActive: true,
      },
    });
    if (!mapping) {
      return { attempted: false, reason: "Target Cross-Pitch mapping missing or inactive" };
    }

    if (
      fromProject !== "Unmapped Project" &&
      normalizeProjectKey(fromProject) === normalizeProjectKey(mapping.targetProject)
    ) {
      return { attempted: false, status: "SKIPPED", reason: "Lead already in target project" };
    }

    const pushRes = await deliverCrossPitchToErp({
      leadKey: lead.id,
      leadgenId: lead.leadgenId,
      recordOrigin: "META_CRM",
      leadData: {
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        phone10Digit: lead.phone10Digit,
        city: lead.city,
        platform: lead.platform,
        customFields: lead.customFields,
      },
      fromProject,
      mapping: {
        targetProject: mapping.targetProject,
        erpSource: mapping.erpSource,
        erpSourceName: mapping.erpSourceName,
        erpSourceDescription: mapping.erpSourceDescription,
      },
    });

    if (pushRes.status === "SYNCED") {
      invalidateAllDashboardCaches();
    }

    return { attempted: true, status: pushRes.status, reason: pushRes.error };
  } catch (err) {
    logger.warn({ err, leadId }, "Auto cross-pitch failed non-blocking");
    return { attempted: false, reason: err instanceof Error ? err.message : "Error" };
  }
}

let sweepInFlight: Promise<void> | null = null;
let lastSweepAt = 0;

/**
 * Checks newly captured Website MySQL leads (`SEO`, `GOOGLE_ADS`, `META_WEBSITE`)
 * against enabled platform rules (respecting `enabledAt` cutoff & 1-time lock).
 */
export async function sweepAutoCrossPitchWebsiteLeads(
  websiteLeads: NormalizedWebsiteLead[]
): Promise<void> {
  const now = Date.now();
  if (sweepInFlight || now - lastSweepAt < 15_000 || websiteLeads.length === 0) {
    return;
  }

  sweepInFlight = (async () => {
    try {
      lastSweepAt = Date.now();
      const masterEnabled = await isAutoCrossPitchMasterEnabled();
      if (!masterEnabled) return;

      const rules = await listAutoCrossPitchRules();
      const webRules = rules.filter(
        (r) =>
          r.isEnabled &&
          (r.platformKey === "SEO" ||
            r.platformKey === "GOOGLE_ADS" ||
            r.platformKey === "META_WEBSITE")
      );
      if (webRules.length === 0) return;

      const recentWindowMs = Date.now() - 72 * 3600_000;

      const candidates = websiteLeads.filter((w) => {
        const rule = selectMatchingAutoRule(webRules, w.platform, w.mappedProjectName);
        if (!rule) return false;
        const createdMs = new Date(w.metaCreatedTime).getTime();
        if (Number.isNaN(createdMs)) return false;
        return createdMs >= Math.max(rule.enabledAt.getTime() - 60_000, recentWindowMs);
      });

      if (candidates.length === 0) return;

      const candidateKeys = candidates.map((c) => c.id);
      const [existingRecords, mappings] = await Promise.all([
        prisma.crossPitchRecord.findMany({
          where: { leadKey: { in: candidateKeys } },
          select: { leadKey: true, crossPitchedAt: true, erpStatus: true },
        }),
        prisma.crossPitchMapping.findMany({ where: { isActive: true } }),
      ]);

      const alreadyLocked = new Set(
        existingRecords
          .filter((r) => r.crossPitchedAt && r.erpStatus === "SYNCED")
          .map((r) => r.leadKey)
      );
      const mappingByProject = new Map(
        mappings.map((m) => [normalizeProjectKey(m.targetProject), m])
      );

      let pushedAny = false;
      let processed = 0;

      for (const lead of candidates) {
        if (processed >= 10) break;
        if (alreadyLocked.has(lead.id)) continue;

        const rule = selectMatchingAutoRule(webRules, lead.platform, lead.mappedProjectName);
        if (!rule) continue;
        const mapping = mappingByProject.get(normalizeProjectKey(rule.targetProject));
        if (!mapping) continue;

        if (
          lead.mappedProjectName !== "Unmapped Project" &&
          normalizeProjectKey(lead.mappedProjectName) ===
            normalizeProjectKey(mapping.targetProject)
        ) {
          continue;
        }

        processed += 1;
        const res = await deliverCrossPitchToErp({
          leadKey: lead.id,
          leadgenId: lead.leadgenId,
          recordOrigin: "WEBSITE_MYSQL",
          leadData: {
            name: lead.name,
            email: lead.email,
            phone: lead.phone,
            phone10Digit: lead.phone10Digit,
            city: lead.city,
            platform: lead.platform,
            customFields: lead.customFields,
          },
          fromProject: lead.mappedProjectName,
          mapping: {
            targetProject: mapping.targetProject,
            erpSource: mapping.erpSource,
            erpSourceName: mapping.erpSourceName,
            erpSourceDescription: mapping.erpSourceDescription,
          },
        });
        if (res.status === "SYNCED") {
          pushedAny = true;
        }
      }

      if (pushedAny) {
        invalidateAllDashboardCaches();
      }
    } catch (err) {
      logger.warn({ err }, "Website leads auto cross-pitch sweep failed");
    } finally {
      sweepInFlight = null;
    }
  })();

  await sweepInFlight;
}
