import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { LeadStatus } from "@prisma/client";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import { prisma } from "@/lib/db";
import { enqueueCapiSync } from "@/lib/queues";
import { pingRedisOnce } from "@/lib/redis";
import { deliverCapiEventForLead } from "@/lib/capi-sync";
import { isCapiAutoPushPaused } from "@/lib/erp-return";
import {
  formatLeadStageLabel,
  isCapiEligibleStage,
  LEAD_STAGE_META_MAP,
  type LeadStageValue,
  stageToMacroStatus,
} from "@/lib/lead-stage";

const updateStatusSchema = z.object({
  status: z.enum(["RAW", "QUALIFIED", "DISQUALIFIED", "CONVERTED"]).optional(),
  leadStage: z
    .enum([
      "DRAFT",
      "IN_PROGRESS",
      "META_QUALIFIED",
      "PROJECT_QUALIFIED",
      "JUNK",
      "SITE_VISITED",
      "BOOKED",
      "NOT_INTERESTED",
    ])
    .optional(),
  conversionValue: z.number().nonnegative().optional(),
  currency: z.string().length(3).optional(),
  sendToCapi: z.boolean().optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const parsed = updateStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const lead = await prisma.lead.findUnique({ where: { id } });
  if (!lead) {
    return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  }

  let nextLeadStage: LeadStageValue;
  let nextStatus: LeadStatus;

  if (parsed.data.leadStage) {
    nextLeadStage = parsed.data.leadStage;
    nextStatus = stageToMacroStatus(nextLeadStage) as LeadStatus;
  } else if (parsed.data.status) {
    nextStatus = parsed.data.status as LeadStatus;
    nextLeadStage =
      nextStatus === "QUALIFIED"
        ? "PROJECT_QUALIFIED"
        : nextStatus === "CONVERTED"
          ? "BOOKED"
          : nextStatus === "DISQUALIFIED"
            ? "NOT_INTERESTED"
            : "IN_PROGRESS";
  } else {
    return NextResponse.json({ error: "status or leadStage is required" }, { status: 400 });
  }

  const isProviderLead = (lead.platform ?? "").startsWith("PROVIDER:");
  const capiAutoPaused = await isCapiAutoPushPaused();
  const isCapiEligible =
    !isProviderLead &&
    isCapiEligibleStage(nextLeadStage) &&
    (nextStatus === "QUALIFIED" || nextStatus === "CONVERTED");
  const shouldTriggerCapi =
    isCapiEligible && (parsed.data.sendToCapi === true || !capiAutoPaused);

  const result = await prisma.$transaction(async (tx) => {
    const updatedLead = await tx.lead.update({
      where: { id: lead.id },
      data: {
        status: nextStatus,
        leadStage: nextLeadStage,
        conversionValue: parsed.data.conversionValue ?? lead.conversionValue,
        currency: parsed.data.currency ?? lead.currency,
        capiSyncStatus: isCapiEligible
          ? lead.capiSyncStatus === "SYNCED"
            ? "SYNCED"
            : "PENDING"
          : lead.capiSyncStatus === "PENDING"
            ? "SKIPPED"
            : lead.capiSyncStatus,
      },
    });

    await tx.leadEvent.create({
      data: {
        leadId: lead.id,
        eventType: "STATUS_CHANGED",
        source: "DASHBOARD",
        payload: {
          previousStatus: lead.status,
          previousLeadStage: lead.leadStage,
          newStatus: nextStatus,
          newLeadStage: nextLeadStage,
          label: formatLeadStageLabel(nextLeadStage),
          conversionValue: parsed.data.conversionValue ?? null,
        },
      },
    });

    let outboxId: string | null = null;
    if (shouldTriggerCapi) {
      const outbox = await tx.outboxEvent.create({
        data: {
          aggregateId: lead.id,
          eventType: "DISPATCH_CAPI_SYNC",
          payload: {
            leadId: lead.id,
            leadgenId: lead.leadgenId,
            status: nextStatus,
            leadStage: nextLeadStage,
            capiEventName: LEAD_STAGE_META_MAP[nextLeadStage].defaultCapiEvent,
          },
        },
      });
      outboxId = outbox.id;
    }

    return { updatedLead, outboxId };
  });

  let capiQueued = false;
  let capiDelivered = false;
  let capiError: string | null = null;

  if (result.outboxId && (nextStatus === "QUALIFIED" || nextStatus === "CONVERTED")) {
    const redisUp = await pingRedisOnce();
    if (redisUp) {
      await enqueueCapiSync({
        leadId: lead.id,
        leadgenId: lead.leadgenId,
        status: nextStatus,
        outboxEventId: result.outboxId,
      });
      await prisma.outboxEvent.update({
        where: { id: result.outboxId },
        data: { status: "DISPATCHED", dispatchedAt: new Date() },
      });
      capiQueued = true;
    } else {
      try {
        const directRes = await deliverCapiEventForLead({
          leadId: lead.id,
          leadgenId: lead.leadgenId,
          status: nextStatus,
          source: "DASHBOARD",
        });
        if (directRes.synced) {
          capiDelivered = true;
          await prisma.outboxEvent.update({
            where: { id: result.outboxId },
            data: { status: "DISPATCHED", dispatchedAt: new Date() },
          });
        } else if (directRes.error) {
          capiError = directRes.error;
        }
      } catch (err) {
        capiError = err instanceof Error ? err.message : "Direct CAPI delivery failed";
      }
    }
  }

  invalidateAllDashboardCaches();

  return NextResponse.json({
    lead: result.updatedLead,
    capiPaused: capiAutoPaused && parsed.data.sendToCapi !== true,
    capiQueued,
    capiDelivered,
    capiError,
  });
}
