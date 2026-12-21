import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { LeadStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { enqueueCapiSync } from "@/lib/queues";
import { logger } from "@/lib/logger";

const erpReturnSchema = z.object({
  leadgen_id: z.string().min(1),
  status: z.enum(["QUALIFIED", "DISQUALIFIED", "CONVERTED"]),
  erp_lead_id: z.string().optional(),
  value: z.number().nonnegative().optional(),
  currency: z.string().length(3).optional(),
  notes: z.string().optional(),
  metadata: z.record(z.unknown()).optional(),
});

/**
 * Phase 5: ERP Return Webhook (POST /api/webhooks/erp)
 * Receives lead qualification/conversion updates from the existing ERP and triggers Meta CAPI for CRM.
 */
export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const expectedSecret = getEnv().ERP_RETURN_WEBHOOK_SECRET;
  const providedSecret = request.headers.get("x-erp-webhook-secret");

  if (expectedSecret && providedSecret !== expectedSecret) {
    return NextResponse.json({ error: "Unauthorized ERP webhook" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = erpReturnSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { leadgen_id, status, erp_lead_id, value, currency, notes, metadata } = parsed.data;

  const webhookLog = await prisma.webhookLog.create({
    data: {
      source: "ERP",
      eventType: `erp_status_${status.toLowerCase()}`,
      leadgenId: leadgen_id,
      signatureValid: true,
      status: "QUEUED",
      httpStatus: 200,
      rawPayload: body as object,
    },
  });

  const lead = await prisma.lead.findUnique({ where: { leadgenId: leadgen_id } });
  if (!lead) {
    await prisma.webhookLog.update({
      where: { id: webhookLog.id },
      data: {
        status: "FAILED",
        httpStatus: 404,
        latencyMs: Date.now() - startedAt,
        errorMessage: `Lead not found for leadgen_id=${leadgen_id}`,
      },
    });
    return NextResponse.json({ error: "Lead not found", leadgen_id }, { status: 404 });
  }

  const nextStatus = status as LeadStatus;
  const shouldTriggerCapi = nextStatus === "QUALIFIED" || nextStatus === "CONVERTED";

  const outboxEvent = await prisma.$transaction(async (tx) => {
    await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: nextStatus,
        erpLeadId: erp_lead_id ?? lead.erpLeadId,
        conversionValue: value ?? lead.conversionValue,
        currency: currency ?? lead.currency,
        capiSyncStatus: shouldTriggerCapi ? "PENDING" : lead.capiSyncStatus,
      },
    });

    await tx.leadEvent.create({
      data: {
        leadId: lead.id,
        eventType: "ERP_STATUS_RETURN",
        source: "ERP_WEBHOOK",
        payload: {
          previousStatus: lead.status,
          newStatus: nextStatus,
          erp_lead_id,
          value,
          currency,
          notes,
          metadata: metadata ?? null,
        } as object,
      },
    });

    if (!shouldTriggerCapi) return null;

    return tx.outboxEvent.create({
      data: {
        aggregateId: lead.id,
        eventType: "DISPATCH_CAPI_SYNC",
        payload: {
          leadId: lead.id,
          leadgenId: lead.leadgenId,
          status: nextStatus,
        },
      },
    });
  });

  if (outboxEvent && (nextStatus === "QUALIFIED" || nextStatus === "CONVERTED")) {
    await enqueueCapiSync({
      leadId: lead.id,
      leadgenId: lead.leadgenId,
      status: nextStatus,
      outboxEventId: outboxEvent.id,
    });
    await prisma.outboxEvent.update({
      where: { id: outboxEvent.id },
      data: { status: "DISPATCHED", dispatchedAt: new Date() },
    });
  }

  await prisma.webhookLog.update({
    where: { id: webhookLog.id },
    data: {
      status: "PROCESSED",
      latencyMs: Date.now() - startedAt,
    },
  });

  logger.info({ leadId: lead.id, leadgenId: leadgen_id, status: nextStatus }, "Processed ERP return webhook");

  return NextResponse.json({
    ok: true,
    leadId: lead.id,
    leadgenId: leadgen_id,
    status: nextStatus,
    capiQueued: shouldTriggerCapi,
  });
}
