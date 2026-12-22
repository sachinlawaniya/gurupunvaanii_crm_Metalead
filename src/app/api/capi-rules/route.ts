import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { ensureDefaultErpStatusRules } from "@/lib/erp-return";

const ruleSchema = z.object({
  id: z.string().optional(),
  erpStatus: z.string().min(1).max(120),
  crmStage: z.enum(["RAW", "QUALIFIED", "CONVERTED", "DISQUALIFIED"]),
  sendToCapi: z.boolean(),
  capiEventName: z.string().min(1).max(80).default("QualifiedLead"),
  description: z.string().max(300).optional().nullable(),
  isActive: z.boolean().default(true),
});

export async function GET() {
  await ensureDefaultErpStatusRules();
  const rules = await prisma.erpStatusRule.findMany({
    orderBy: [{ sendToCapi: "desc" }, { erpStatus: "asc" }],
  });
  return NextResponse.json({ rules });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = ruleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;
  const cleanedStatus = data.erpStatus.trim();

  const rule = data.id
    ? await prisma.erpStatusRule.update({
        where: { id: data.id },
        data: {
          erpStatus: cleanedStatus,
          crmStage: data.crmStage,
          sendToCapi: data.sendToCapi,
          capiEventName: data.capiEventName.trim(),
          description: data.description?.trim() ?? null,
          isActive: data.isActive,
        },
      })
    : await prisma.erpStatusRule.upsert({
        where: { erpStatus: cleanedStatus },
        update: {
          crmStage: data.crmStage,
          sendToCapi: data.sendToCapi,
          capiEventName: data.capiEventName.trim(),
          description: data.description?.trim() ?? null,
          isActive: data.isActive,
        },
        create: {
          erpStatus: cleanedStatus,
          crmStage: data.crmStage,
          sendToCapi: data.sendToCapi,
          capiEventName: data.capiEventName.trim(),
          description: data.description?.trim() ?? null,
          isActive: data.isActive,
        },
      });

  return NextResponse.json({ ok: true, rule });
}

export async function DELETE(request: NextRequest) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }
  await prisma.erpStatusRule.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
