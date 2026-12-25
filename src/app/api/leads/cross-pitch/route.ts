import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import {
  ensureCrossPitchTables,
  inferProjectLabel,
  normalizeProjectKey,
} from "@/lib/cross-pitch";
import { deliverCrossPitchToErp } from "@/lib/erp-sync";
import { fetchAllWebsiteLeadsSafe, type NormalizedWebsiteLead } from "@/lib/website-mysql";

const crossPitchRequestSchema = z.object({
  leadIds: z.array(z.string().trim().min(1)).min(1, "Select at least 1 lead").max(100),
  targetProject: z.string().trim().min(1, "Target project is required"),
});

export interface CrossPitchItemResult {
  leadId: string;
  leadName: string;
  status:
    | "PUSHED"
    | "ALREADY_CROSS_PITCHED"
    | "SAME_PROJECT"
    | "NOT_FOUND"
    | "FAILED";
  message: string;
  erpLeadId?: string | null;
}

export async function GET(request: NextRequest) {
  try {
    await ensureCrossPitchTables();
    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search")?.trim().toLowerCase() ?? "";
    const targetProjectFilter = searchParams.get("targetProject")?.trim() ?? "";
    const erpStatusFilter = searchParams.get("erpStatus")?.trim().toUpperCase() ?? "";
    const page = Math.max(1, Number(searchParams.get("page") ?? "1"));
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") ?? "25")));

    const allRecords = await prisma.crossPitchRecord.findMany({
      orderBy: [{ crossPitchedAt: "desc" }, { updatedAt: "desc" }],
    });

    const metaKeys = allRecords
      .filter((r) => r.recordOrigin !== "WEBSITE_MYSQL")
      .map((r) => r.leadKey);
    const hasWebKeys = allRecords.some((r) => r.recordOrigin === "WEBSITE_MYSQL");

    const [metaLeads, webFetch] = await Promise.all([
      metaKeys.length > 0
        ? prisma.lead.findMany({
            where: { id: { in: metaKeys } },
            select: {
              id: true,
              name: true,
              phone: true,
              phone10Digit: true,
              email: true,
              campaignName: true,
              platform: true,
            },
          })
        : Promise.resolve([]),
      hasWebKeys
        ? fetchAllWebsiteLeadsSafe()
        : Promise.resolve({ leads: [] as NormalizedWebsiteLead[], warning: null }),
    ]);

    const metaById = new Map(metaLeads.map((m) => [m.id, m]));
    const webById = new Map(webFetch.leads.map((w) => [w.id, w]));

    const targetMap = new Map<string, number>();
    let totalSynced = 0;
    let totalFailed = 0;

    const enriched = allRecords.map((r) => {
      const m = metaById.get(r.leadKey);
      const w = webById.get(r.leadKey);
      if (r.erpStatus === "SYNCED" && r.crossPitchedAt) {
        totalSynced += 1;
        targetMap.set(r.targetProject, (targetMap.get(r.targetProject) ?? 0) + 1);
      } else if (r.erpStatus === "FAILED") {
        totalFailed += 1;
      }

      return {
        id: r.id,
        leadKey: r.leadKey,
        leadgenId: r.leadgenId ?? r.leadKey,
        recordOrigin: r.recordOrigin,
        leadName: m?.name ?? w?.name ?? "Unnamed Lead",
        phone: m?.phone ?? m?.phone10Digit ?? w?.phone ?? w?.phone10Digit ?? null,
        email: m?.email ?? w?.email ?? null,
        campaignName: m?.campaignName ?? w?.campaignName ?? null,
        fromProject: r.fromProject,
        targetProject: r.targetProject,
        erpSource: r.erpSource,
        erpSourceName: r.erpSourceName,
        erpSourceDescription: r.erpSourceDescription,
        erpStatus: r.erpStatus,
        erpLeadId: r.erpLeadId,
        erpError: r.erpError,
        crossPitchedAt: r.crossPitchedAt ? r.crossPitchedAt.toISOString() : null,
        updatedAt: r.updatedAt.toISOString(),
      };
    });

    const filtered = enriched.filter((item) => {
      if (
        targetProjectFilter &&
        item.targetProject.toLowerCase() !== targetProjectFilter.toLowerCase()
      ) {
        return false;
      }
      if (erpStatusFilter && item.erpStatus !== erpStatusFilter) {
        return false;
      }
      if (search) {
        const hay = [
          item.leadName,
          item.phone,
          item.email,
          item.leadgenId,
          item.fromProject,
          item.targetProject,
          item.erpSourceName,
          item.erpLeadId,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const totalFiltered = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
    const safePage = Math.min(page, totalPages);
    const paged = filtered.slice((safePage - 1) * limit, safePage * limit);

    return NextResponse.json({
      summary: {
        totalRecords: allRecords.length,
        totalSynced,
        totalFailed,
        byTargetProject: Array.from(targetMap.entries())
          .map(([targetProject, count]) => ({ targetProject, count }))
          .sort((a, b) => b.count - a.count),
      },
      records: paged,
      pagination: {
        page: safePage,
        limit,
        total: totalFiltered,
        totalPages,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load Cross-Pitched leads";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensureCrossPitchTables();
    const body = await request.json();
    const parsed = crossPitchRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid request" },
        { status: 400 }
      );
    }

    const uniqueLeadIds = Array.from(new Set(parsed.data.leadIds));
    const requestedTarget = parsed.data.targetProject;

    const mapping = await prisma.crossPitchMapping.findFirst({
      where: {
        targetProject: { equals: requestedTarget, mode: "insensitive" },
      },
    });

    if (!mapping) {
      return NextResponse.json(
        {
          error: `"${requestedTarget}" ke liye koi Cross-Pitch Mapping set nahi hai. Pehle Cross-Pitch Mapping tab me mapping add karein.`,
          code: "MAPPING_NOT_FOUND",
        },
        { status: 400 }
      );
    }

    if (!mapping.isActive) {
      return NextResponse.json(
        {
          error: `"${mapping.targetProject}" ki Cross-Pitch Mapping abhi paused/inactive hai.`,
          code: "MAPPING_INACTIVE",
        },
        { status: 400 }
      );
    }

    const metaIds = uniqueLeadIds.filter((id) => !id.startsWith("web-"));
    const webIds = uniqueLeadIds.filter((id) => id.startsWith("web-"));

    const [metaLeads, formMappings, existingRecords, websiteFetch] = await Promise.all([
      metaIds.length > 0
        ? prisma.lead.findMany({ where: { id: { in: metaIds } } })
        : Promise.resolve([]),
      metaIds.length > 0
        ? prisma.metaFormMapping.findMany({
            select: { formId: true, formName: true, projectName: true },
          })
        : Promise.resolve([]),
      prisma.crossPitchRecord.findMany({
        where: { leadKey: { in: uniqueLeadIds } },
      }),
      webIds.length > 0 ? fetchAllWebsiteLeadsSafe() : Promise.resolve({ leads: [], warning: null }),
    ]);

    const formMap = new Map(formMappings.map((f) => [f.formId, f]));
    const metaById = new Map(metaLeads.map((l) => [l.id, l]));
    const webById = new Map<string, NormalizedWebsiteLead>(
      websiteFetch.leads.map((w) => [w.id, w])
    );
    const existingByKey = new Map(existingRecords.map((r) => [r.leadKey, r]));

    const targetNorm = normalizeProjectKey(mapping.targetProject);
    const results: CrossPitchItemResult[] = [];

    for (const leadKey of uniqueLeadIds) {
      const existing = existingByKey.get(leadKey);
      const isWeb = leadKey.startsWith("web-");
      const metaLead = !isWeb ? metaById.get(leadKey) : undefined;
      const webLead = isWeb ? webById.get(leadKey) : undefined;

      if (!metaLead && !webLead) {
        results.push({
          leadId: leadKey,
          leadName: leadKey,
          status: "NOT_FOUND",
          message: "Lead not found",
        });
        continue;
      }

      const leadName = (metaLead?.name ?? webLead?.name ?? "Unnamed Lead").trim();

      if (existing?.crossPitchedAt && existing.erpStatus === "SYNCED") {
        results.push({
          leadId: leadKey,
          leadName,
          status: "ALREADY_CROSS_PITCHED",
          message: `Already one-time cross-pitched (${existing.targetProject})`,
          erpLeadId: existing.erpLeadId,
        });
        continue;
      }

      let fromProject = "Unmapped Project";
      if (metaLead) {
        const mapped = metaLead.formId ? formMap.get(metaLead.formId) : undefined;
        fromProject = inferProjectLabel(
          mapped?.projectName,
          metaLead.erpProjectName,
          metaLead.campaignName,
          mapped?.formName
        );
      } else if (webLead) {
        fromProject = webLead.mappedProjectName || "Unmapped Project";
      }

      if (fromProject !== "Unmapped Project" && normalizeProjectKey(fromProject) === targetNorm) {
        results.push({
          leadId: leadKey,
          leadName,
          status: "SAME_PROJECT",
          message: `Lead already belongs to ${mapping.targetProject}`,
        });
        continue;
      }

      const pushRes = await deliverCrossPitchToErp({
        leadKey,
        leadgenId: metaLead?.leadgenId ?? webLead?.leadgenId ?? leadKey,
        recordOrigin: isWeb ? "WEBSITE_MYSQL" : "META_CRM",
        leadData: metaLead
          ? {
              name: metaLead.name,
              email: metaLead.email,
              phone: metaLead.phone,
              phone10Digit: metaLead.phone10Digit,
              city: metaLead.city,
              platform: metaLead.platform,
              customFields: metaLead.customFields,
            }
          : {
              name: webLead?.name,
              email: webLead?.email,
              phone: webLead?.phone,
              phone10Digit: webLead?.phone10Digit,
              city: webLead?.city,
              platform: webLead?.platform,
              customFields: webLead?.customFields,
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
        results.push({
          leadId: leadKey,
          leadName,
          status: "PUSHED",
          message: `Cross-pitched to ${mapping.targetProject}`,
          erpLeadId: pushRes.erpLeadId,
        });
      } else {
        results.push({
          leadId: leadKey,
          leadName,
          status: "FAILED",
          message: pushRes.error ?? "ERP push failed",
        });
      }
    }

    const summary = {
      total: results.length,
      pushed: results.filter((r) => r.status === "PUSHED").length,
      skippedAlreadyCrossPitched: results.filter((r) => r.status === "ALREADY_CROSS_PITCHED")
        .length,
      skippedSameProject: results.filter((r) => r.status === "SAME_PROJECT").length,
      notFound: results.filter((r) => r.status === "NOT_FOUND").length,
      failed: results.filter((r) => r.status === "FAILED").length,
    };

    if (summary.pushed > 0 || summary.failed > 0) {
      invalidateAllDashboardCaches();
    }

    return NextResponse.json({
      ok: summary.pushed > 0 && summary.failed === 0,
      targetProject: mapping.targetProject,
      mappingUsed: {
        erpSource: mapping.erpSource,
        erpSourceName: mapping.erpSourceName,
        erpSourceDescription: mapping.erpSourceDescription,
      },
      summary,
      results,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Cross-Pitch failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
