import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import { ensureCrossPitchTables, normalizeProjectKey } from "@/lib/cross-pitch";
import {
  ALL_SOURCE_PROJECTS,
  deleteAutoCrossPitchRule,
  isAutoCrossPitchMasterEnabled,
  listAutoCrossPitchRules,
  normalizeSourceProjectValue,
  setAutoCrossPitchMasterEnabled,
  setAutoCrossPitchRuleToggle,
  updateAutoCrossPitchRuleTarget,
  upsertAutoCrossPitchRule,
} from "@/lib/auto-cross-pitch";
import { listProviderConfigs } from "@/lib/provider-webhook";

const upsertAutoRuleSchema = z.object({
  action: z.literal("upsert_auto_rule"),
  platformKey: z.string().trim().min(1, "Platform is required").max(120),
  sourceProject: z.string().trim().min(1).max(120).optional().default(ALL_SOURCE_PROJECTS),
  targetProject: z.string().trim().min(1, "Target project is required").max(120),
  isEnabled: z.boolean().optional().default(true),
});

const toggleMasterSchema = z.object({
  action: z.literal("toggle_master"),
  enabled: z.boolean(),
});

const toggleAutoRuleSchema = z.object({
  action: z.literal("toggle_auto_rule"),
  id: z.string().trim().min(1, "id is required"),
  isEnabled: z.boolean(),
});

const updateAutoRuleTargetSchema = z.object({
  action: z.literal("update_auto_rule"),
  id: z.string().trim().min(1, "id is required"),
  targetProject: z.string().trim().min(1, "Target project is required").max(120),
});

const createMappingSchema = z.object({
  targetProject: z.string().trim().min(1, "Target project is required").max(120),
  erpSource: z.string().trim().min(1, "ERP Source is required").max(120).default("Digital Marketing"),
  erpSourceName: z.string().trim().min(1, "ERP Source Name is required").max(160),
  erpSourceDescription: z.string().trim().max(300).optional().default(""),
  isActive: z.boolean().optional().default(true),
});

const updateMappingSchema = z.object({
  id: z.string().trim().min(1, "id is required"),
  targetProject: z.string().trim().min(1, "Target project is required").max(120).optional(),
  erpSource: z.string().trim().min(1, "ERP Source is required").max(120).optional(),
  erpSourceName: z.string().trim().min(1, "ERP Source Name is required").max(160).optional(),
  erpSourceDescription: z.string().trim().max(300).optional(),
  isActive: z.boolean().optional(),
});

export async function GET() {
  try {
    await ensureCrossPitchTables();
    const [mappings, projects, sentCounts, recentRecords, autoRules, autoMasterEnabled, providers] =
      await Promise.all([
        prisma.crossPitchMapping.findMany({
          orderBy: { targetProject: "asc" },
        }),
        prisma.erpProject.findMany({
          where: { isActive: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true },
        }),
        prisma.crossPitchRecord.groupBy({
          by: ["targetProject", "erpStatus"],
          _count: { _all: true },
        }),
        prisma.crossPitchRecord.findMany({
          orderBy: { updatedAt: "desc" },
          take: 30,
        }),
        listAutoCrossPitchRules(),
        isAutoCrossPitchMasterEnabled(),
        listProviderConfigs(),
      ]);

    const platformOptions = [
      { key: "META_LEAD_ADS", label: "Meta — Lead Ads (FB & IG)" },
      { key: "SEO", label: "SEO — Website" },
      { key: "META_WEBSITE", label: "Meta — Website (UTM)" },
      { key: "GOOGLE_ADS", label: "Google Ads — Website" },
      ...providers.map((p) => ({
        key: `PROVIDER:${p.providerKey}`,
        label: `Provider — ${p.displayName}${p.isActive ? "" : " (Paused)"}`,
      })),
    ];

    const statsByProject = new Map<string, { synced: number; failed: number }>();
    for (const row of sentCounts) {
      const prev = statsByProject.get(row.targetProject) ?? { synced: 0, failed: 0 };
      if (row.erpStatus === "SYNCED") prev.synced += row._count._all;
      if (row.erpStatus === "FAILED") prev.failed += row._count._all;
      statsByProject.set(row.targetProject, prev);
    }

    const enrichedMappings = mappings.map((m) => ({
      ...m,
      stats: statsByProject.get(m.targetProject) ?? { synced: 0, failed: 0 },
    }));

    return NextResponse.json({
      mappings: enrichedMappings,
      projects,
      recentRecords,
      autoRules,
      autoMasterEnabled,
      platformOptions,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load Cross-Pitch mappings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensureCrossPitchTables();
    const body = await request.json();

    if (body && typeof body === "object" && body.action === "upsert_auto_rule") {
      const parsedAuto = upsertAutoRuleSchema.safeParse(body);
      if (!parsedAuto.success) {
        return NextResponse.json(
          { error: parsedAuto.error.issues[0]?.message ?? "Invalid Auto Cross-Pitch rule" },
          { status: 400 }
        );
      }
      const { platformKey, targetProject, isEnabled } = parsedAuto.data;
      const sourceProject = normalizeSourceProjectValue(parsedAuto.data.sourceProject);
      const mapping = await prisma.crossPitchMapping.findFirst({
        where: {
          targetProject: { equals: targetProject, mode: "insensitive" },
        },
      });
      if (!mapping) {
        return NextResponse.json(
          {
            error: `Target project "${targetProject}" ke liye pehle niche Cross-Pitch Target Mapping add karein.`,
          },
          { status: 400 }
        );
      }

      if (
        sourceProject !== ALL_SOURCE_PROJECTS &&
        normalizeProjectKey(sourceProject) === normalizeProjectKey(mapping.targetProject)
      ) {
        return NextResponse.json(
          { error: "Source Project aur Target Project same nahi ho sakte." },
          { status: 400 }
        );
      }

      const autoRule = await upsertAutoCrossPitchRule({
        platformKey,
        sourceProject,
        targetProject: mapping.targetProject,
        isEnabled,
      });
      invalidateAllDashboardCaches();
      return NextResponse.json({ autoRule }, { status: 201 });
    }

    const parsed = createMappingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid Cross-Pitch mapping payload" },
        { status: 400 }
      );
    }

    const { targetProject, erpSource, erpSourceName, erpSourceDescription, isActive } = parsed.data;

    const existing = await prisma.crossPitchMapping.findFirst({
      where: {
        targetProject: { equals: targetProject, mode: "insensitive" },
      },
    });
    if (existing) {
      return NextResponse.json(
        {
          error: `Already mapped: "${existing.targetProject}" ke liye Cross-Pitch mapping pehle se set hai (${existing.erpSourceName}). Existing rule ko edit karein.`,
          code: "ALREADY_MAPPED",
        },
        { status: 409 }
      );
    }

    const created = await prisma.crossPitchMapping.create({
      data: {
        targetProject,
        erpSource,
        erpSourceName,
        erpSourceDescription,
        isActive,
      },
    });

    invalidateAllDashboardCaches();
    return NextResponse.json({ mapping: created }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create Cross-Pitch mapping";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    await ensureCrossPitchTables();
    const body = await request.json();

    if (body && typeof body === "object" && body.action === "toggle_master") {
      const parsedToggle = toggleMasterSchema.safeParse(body);
      if (!parsedToggle.success) {
        return NextResponse.json({ error: "Invalid master toggle payload" }, { status: 400 });
      }
      const autoMasterEnabled = await setAutoCrossPitchMasterEnabled(parsedToggle.data.enabled);
      invalidateAllDashboardCaches();
      return NextResponse.json({ autoMasterEnabled });
    }

    if (body && typeof body === "object" && body.action === "toggle_auto_rule") {
      const parsedRuleToggle = toggleAutoRuleSchema.safeParse(body);
      if (!parsedRuleToggle.success) {
        return NextResponse.json({ error: "Invalid rule toggle payload" }, { status: 400 });
      }
      const autoRule = await setAutoCrossPitchRuleToggle(
        parsedRuleToggle.data.id,
        parsedRuleToggle.data.isEnabled
      );
      if (!autoRule) {
        return NextResponse.json({ error: "Auto Cross-Pitch rule not found" }, { status: 404 });
      }
      invalidateAllDashboardCaches();
      return NextResponse.json({ autoRule });
    }

    if (body && typeof body === "object" && body.action === "update_auto_rule") {
      const parsedTarget = updateAutoRuleTargetSchema.safeParse(body);
      if (!parsedTarget.success) {
        return NextResponse.json(
          { error: parsedTarget.error.issues[0]?.message ?? "Invalid target project payload" },
          { status: 400 }
        );
      }
      const mapping = await prisma.crossPitchMapping.findFirst({
        where: {
          targetProject: { equals: parsedTarget.data.targetProject, mode: "insensitive" },
        },
      });
      if (!mapping) {
        return NextResponse.json(
          {
            error: `Target project "${parsedTarget.data.targetProject}" ke liye Cross-Pitch Target Mapping nahi mili.`,
          },
          { status: 400 }
        );
      }
      const rules = await listAutoCrossPitchRules();
      const existingRule = rules.find((r) => r.id === parsedTarget.data.id);
      if (!existingRule) {
        return NextResponse.json({ error: "Auto Cross-Pitch rule not found" }, { status: 404 });
      }
      if (
        existingRule.sourceProject !== ALL_SOURCE_PROJECTS &&
        normalizeProjectKey(existingRule.sourceProject) ===
          normalizeProjectKey(mapping.targetProject)
      ) {
        return NextResponse.json(
          { error: "Source Project aur Target Project same nahi ho sakte." },
          { status: 400 }
        );
      }
      const autoRule = await updateAutoCrossPitchRuleTarget(
        parsedTarget.data.id,
        mapping.targetProject
      );
      invalidateAllDashboardCaches();
      return NextResponse.json({ autoRule });
    }

    const parsed = updateMappingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid update payload" },
        { status: 400 }
      );
    }

    const { id, targetProject, erpSource, erpSourceName, erpSourceDescription, isActive } =
      parsed.data;

    if (targetProject) {
      const duplicate = await prisma.crossPitchMapping.findFirst({
        where: {
          id: { not: id },
          targetProject: { equals: targetProject, mode: "insensitive" },
        },
      });
      if (duplicate) {
        return NextResponse.json(
          {
            error: `Already mapped: "${duplicate.targetProject}" ke liye mapping pehle se maujood hai.`,
            code: "ALREADY_MAPPED",
          },
          { status: 409 }
        );
      }
    }

    const updated = await prisma.crossPitchMapping.update({
      where: { id },
      data: {
        ...(targetProject !== undefined ? { targetProject } : {}),
        ...(erpSource !== undefined ? { erpSource } : {}),
        ...(erpSourceName !== undefined ? { erpSourceName } : {}),
        ...(erpSourceDescription !== undefined ? { erpSourceDescription } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      },
    });

    invalidateAllDashboardCaches();
    return NextResponse.json({ mapping: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update Cross-Pitch mapping";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await ensureCrossPitchTables();
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    const type = url.searchParams.get("type");
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }
    if (type === "auto_rule") {
      await deleteAutoCrossPitchRule(id);
      invalidateAllDashboardCaches();
      return NextResponse.json({ deleted: true });
    }
    await prisma.crossPitchMapping.delete({ where: { id } });
    invalidateAllDashboardCaches();
    return NextResponse.json({ deleted: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to delete Cross-Pitch mapping";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
