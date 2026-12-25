import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { enqueueCapiSync, enqueueErpSync } from "@/lib/queues";
import { pingRedisOnce } from "@/lib/redis";
import { deliverCapiEventForLead } from "@/lib/capi-sync";
import { deliverErpSyncForLead } from "@/lib/erp-sync";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import {
  listProviderConfigs,
  pushProviderLeadToStrategicErp,
} from "@/lib/provider-webhook";

const resyncSchema = z.object({
  target: z.enum(["ERP", "CAPI", "BOTH"]).default("BOTH"),
  force: z.boolean().default(false),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = await request.json().catch(() => ({}));
  const parsed = resyncSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const lead = await prisma.lead.findUnique({ where: { id } });
  if (!lead) {
    return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  }

  const { target, force } = parsed.data;
  const queued: string[] = [];
  const errors: string[] = [];
  const redisUp = await pingRedisOnce();
  const isProviderLead = (lead.platform ?? "").startsWith("PROVIDER:");

  const shouldRunErp =
    (target === "ERP" || target === "BOTH") &&
    (force || lead.erpSyncStatus !== "SYNCED");

  if (shouldRunErp) {
    await prisma.lead.update({
      where: { id: lead.id },
      data: { erpSyncStatus: "PENDING", erpInDlq: false, erpLastError: null },
    });
    if (isProviderLead) {
      const pKey = (lead.platform ?? "").slice(9);
      const configs = await listProviderConfigs();
      const cfg = configs.find((c) => c.providerKey === pKey);
      const projectName = lead.erpProjectName?.trim() || cfg?.defaultProject?.trim() || "";
      const erpSourceName = cfg?.erpSourceName?.trim() || cfg?.displayName || pKey;
      if (!projectName) {
        errors.push(`ERP skipped: Default Project set karein for provider "${pKey}".`);
      } else {
        const res = await pushProviderLeadToStrategicErp(lead.id, {
          projectName,
          erpSource: cfg?.erpSource || "Digital Marketing",
          erpSourceName,
          erpSourceDescription: cfg?.erpSourceDescription || cfg?.displayName || pKey,
        });
        if (res.synced) queued.push("ERP (Provider)");
        else if (res.error) errors.push(res.error);
      }
    } else if (redisUp) {
      await enqueueErpSync({
        leadId: lead.id,
        leadgenId: lead.leadgenId,
        isManualRetry: true,
      });
      queued.push("ERP");
    } else {
      const res = await deliverErpSyncForLead({
        leadId: lead.id,
        source: "DASHBOARD",
      });
      if (res.synced) queued.push("ERP (direct)");
      else if (res.skipped) errors.push("ERP skipped: form ERP push is OFF.");
      else if (res.error) errors.push(res.error);
    }
  } else if (target === "ERP" && lead.erpSyncStatus === "SYNCED" && !force) {
    queued.push("ERP (already synced — skipped duplicate)");
  }

  if (
    !isProviderLead &&
    (target === "CAPI" || target === "BOTH") &&
    (lead.status === "QUALIFIED" || lead.status === "CONVERTED")
  ) {
    if (force || lead.capiSyncStatus !== "SYNCED") {
      await prisma.lead.update({
        where: { id: lead.id },
        data: { capiSyncStatus: "PENDING", capiInDlq: false, capiLastError: null },
      });
      if (redisUp) {
        await enqueueCapiSync({
          leadId: lead.id,
          leadgenId: lead.leadgenId,
          status: lead.status,
          isManualRetry: true,
        });
        queued.push("CAPI");
      } else {
        try {
          let eventNameOverride: string | undefined;
          if (lead.erpStatus) {
            const rule = await prisma.erpStatusRule.findFirst({
              where: {
                erpStatus: { equals: lead.erpStatus, mode: "insensitive" },
                isActive: true,
              },
              select: { capiEventName: true },
            });
            eventNameOverride = rule?.capiEventName;
          }
          const res = await deliverCapiEventForLead({
            leadId: lead.id,
            leadgenId: lead.leadgenId,
            status: lead.status,
            eventNameOverride,
            source: "DASHBOARD",
          });
          if (res.synced) queued.push("CAPI (direct)");
          if (res.error) errors.push(res.error);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : "Direct CAPI failed");
        }
      }
    } else if (target === "CAPI") {
      queued.push("CAPI (already sent — skipped duplicate)");
    }
  }

  await prisma.leadEvent.create({
    data: {
      leadId: lead.id,
      eventType: "MANUAL_RESYNC",
      source: "DASHBOARD",
      payload: { target, queued, errors },
    },
  });

  invalidateAllDashboardCaches();

  return NextResponse.json({ ok: errors.length === 0, queued, errors });
}
