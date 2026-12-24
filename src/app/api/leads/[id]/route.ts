import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { fetchWebsiteLeadDetailById } from "@/lib/website-mysql";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;

  if (id.startsWith("web-")) {
    const webLead = await fetchWebsiteLeadDetailById(id);
    if (!webLead) {
      return NextResponse.json({ error: "Website lead not found" }, { status: 404 });
    }
    return NextResponse.json({ lead: webLead });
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

  return NextResponse.json({ lead });
}
