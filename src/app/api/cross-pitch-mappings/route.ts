import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import { ensureCrossPitchTables } from "@/lib/cross-pitch";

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
    const [mappings, projects, sentCounts, recentRecords] = await Promise.all([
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
    ]);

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
    const id = new URL(request.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }
    await prisma.crossPitchMapping.delete({ where: { id } });
    invalidateAllDashboardCaches();
    return NextResponse.json({ deleted: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to delete Cross-Pitch mapping";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
