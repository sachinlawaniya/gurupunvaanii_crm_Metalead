import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ensureCrossPitchTables } from "@/lib/cross-pitch";
import { fetchWebsiteLeadDetailById } from "@/lib/website-mysql";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  await ensureCrossPitchTables();
  const cp = await prisma.crossPitchRecord.findUnique({ where: { leadKey: id } });
  const crossPitch = cp
    ? {
        fromProject: cp.fromProject,
        targetProject: cp.targetProject,
        erpSource: cp.erpSource,
        erpSourceName: cp.erpSourceName,
        erpSourceDescription: cp.erpSourceDescription,
        erpStatus: cp.erpStatus,
        erpLeadId: cp.erpLeadId,
        erpError: cp.erpError,
        crossPitchedAt: cp.crossPitchedAt ? cp.crossPitchedAt.toISOString() : null,
      }
    : null;

  if (id.startsWith("web-")) {
    const webLead = await fetchWebsiteLeadDetailById(id);
    if (!webLead) {
      return NextResponse.json({ error: "Website lead not found" }, { status: 404 });
    }
    return NextResponse.json({ lead: { ...webLead, crossPitch } });
  }

  const lead = await prisma.lead.findUnique({
    where: { id },
    include: {
      events: {
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!lead) {
    return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  }

  return NextResponse.json({ lead: { ...lead, crossPitch } });
}
