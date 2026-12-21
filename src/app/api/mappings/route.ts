import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionConnectionId } from "@/lib/session";

const mappingSchema = z.object({
  pageId: z.string().min(1),
  pageName: z.string().optional(),
  formId: z.string().min(1),
  formName: z.string().optional(),
  adAccountId: z.string().optional(),
  campaignId: z.string().optional(),
  campaignName: z.string().optional(),
  adSetId: z.string().optional(),
  adSetName: z.string().optional(),
  fieldMapping: z.object({
    name: z.string().optional(),
    email: z.string().optional(),
    phone: z.string().optional(),
    city: z.string().optional(),
    source: z.string().optional(),
    customFields: z.record(z.string()).optional(),
  }),
  defaultValues: z
    .object({
      name: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
      city: z.string().optional(),
      source: z.string().optional(),
      customFields: z.record(z.string()).optional(),
    })
    .optional()
    .default({}),
  erpEnabled: z.boolean().optional().default(false),
  erpEndpointOverride: z.string().optional().nullable(),
  capiDatasetId: z.string().optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

export async function GET() {
  const sessionConnectionId = await getSessionConnectionId();
  const mappings = await prisma.metaFormMapping.findMany({
    where: sessionConnectionId ? { connectionId: sessionConnectionId } : undefined,
    orderBy: { updatedAt: "desc" },
  });
  return NextResponse.json({ mappings });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = mappingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const data = parsed.data;
    const sessionConnectionId = await getSessionConnectionId();
    const saved = await prisma.metaFormMapping.upsert({
      where: { formId: data.formId },
      create: {
        pageId: data.pageId,
        pageName: data.pageName ?? null,
        formId: data.formId,
        formName: data.formName ?? null,
        adAccountId: data.adAccountId ?? null,
        campaignId: data.campaignId ?? null,
        campaignName: data.campaignName ?? null,
        adSetId: data.adSetId ?? null,
        adSetName: data.adSetName ?? null,
        fieldMapping: data.fieldMapping as object,
        defaultValues: data.defaultValues as object,
        erpEnabled: data.erpEnabled,
        erpEndpointOverride: data.erpEndpointOverride || null,
        capiDatasetId: data.capiDatasetId || null,
        isActive: data.isActive,
        connectionId: sessionConnectionId,
      },
      update: {
        pageId: data.pageId,
        pageName: data.pageName ?? null,
        formName: data.formName ?? null,
        adAccountId: data.adAccountId ?? null,
        campaignId: data.campaignId ?? null,
        campaignName: data.campaignName ?? null,
        adSetId: data.adSetId ?? null,
        adSetName: data.adSetName ?? null,
        fieldMapping: data.fieldMapping as object,
        defaultValues: data.defaultValues as object,
        erpEnabled: data.erpEnabled,
        erpEndpointOverride: data.erpEndpointOverride || null,
        capiDatasetId: data.capiDatasetId || null,
        isActive: data.isActive,
        ...(sessionConnectionId ? { connectionId: sessionConnectionId } : {}),
      },
    });

    return NextResponse.json({ mapping: saved });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save mapping";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }
  await prisma.metaFormMapping.delete({ where: { id } });
  return NextResponse.json({ deleted: true });
}
