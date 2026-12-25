import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import {
  ensureDefaultProviderConfigs,
  formatProviderDisplayName,
  isProviderWebhookKeyRequired,
  listProviderConfigs,
  normalizeProviderKey,
  setProviderWebhookKeyRequired,
} from "@/lib/provider-webhook";

const createProviderSchema = z.object({
  displayName: z.string().trim().min(1, "Provider name is required").max(80),
  defaultProject: z.string().trim().max(150).optional().nullable(),
  erpSource: z.string().trim().min(1).max(120).optional().default("Digital Marketing"),
  erpSourceName: z.string().trim().max(160).optional().nullable(),
  erpSourceDescription: z.string().trim().max(300).optional().default(""),
  autoPushErp: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
});

const patchProviderSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("toggle_webhook_key"),
    requireKey: z.boolean(),
  }),
  z.object({
    action: z.literal("update_provider"),
    id: z.string().trim().min(1),
    displayName: z.string().trim().min(1).max(80).optional(),
    defaultProject: z.string().trim().max(150).optional().nullable(),
    erpSource: z.string().trim().min(1).max(120).optional(),
    erpSourceName: z.string().trim().max(160).optional().nullable(),
    erpSourceDescription: z.string().trim().max(300).optional(),
    autoPushErp: z.boolean().optional(),
    isActive: z.boolean().optional(),
  }),
]);

export async function GET() {
  try {
    await ensureDefaultProviderConfigs();
    const env = getEnv();

    const [providers, leadCounts, projects, recentLogs, webhookKeyRequired] = await Promise.all([
      listProviderConfigs(),
      prisma.lead.groupBy({
        by: ["platform", "erpSyncStatus"],
        where: { platform: { startsWith: "PROVIDER:" } },
        _count: { _all: true },
      }),
      prisma.erpProject.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      prisma.$queryRaw<
        Array<{
          id: string;
          eventType: string;
          leadgenId: string | null;
          pageId: string | null;
          signatureValid: boolean;
          status: string;
          httpStatus: number;
          latencyMs: number | null;
          rawPayload: unknown;
          errorMessage: string | null;
          receivedAt: Date;
        }>
      >`
        SELECT "id", "eventType", "leadgenId", "pageId", "signatureValid",
               "status"::text, "httpStatus", "latencyMs", "rawPayload",
               "errorMessage", "receivedAt"
        FROM "webhook_logs"
        WHERE "source" = 'PROVIDER'::"WebhookSource"
        ORDER BY "receivedAt" DESC
        LIMIT 30
      `,
      isProviderWebhookKeyRequired(),
    ]);

    const statsByProviderKey = new Map<
      string,
      { total: number; erpSynced: number; erpFailed: number }
    >();
    for (const row of leadCounts) {
      const pKey = (row.platform ?? "").replace(/^PROVIDER:/, "");
      if (!pKey) continue;
      const prev = statsByProviderKey.get(pKey) ?? {
        total: 0,
        erpSynced: 0,
        erpFailed: 0,
      };
      prev.total += row._count._all;
      if (row.erpSyncStatus === "SYNCED") prev.erpSynced += row._count._all;
      if (row.erpSyncStatus === "FAILED") prev.erpFailed += row._count._all;
      statsByProviderKey.set(pKey, prev);
    }

    const enrichedProviders = providers.map((p) => ({
      ...p,
      stats: statsByProviderKey.get(p.providerKey) ?? {
        total: 0,
        erpSynced: 0,
        erpFailed: 0,
      },
    }));

    return NextResponse.json({
      providers: enrichedProviders,
      projects,
      recentLogs,
      webhookKeyRequired,
      webhookKeyConfigured: Boolean(env.ERP_RETURN_WEBHOOK_SECRET),
      webhookSecretPreview: env.ERP_RETURN_WEBHOOK_SECRET
        ? `${env.ERP_RETURN_WEBHOOK_SECRET.slice(0, 4)}••••${env.ERP_RETURN_WEBHOOK_SECRET.slice(-4)}`
        : null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load providers";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensureDefaultProviderConfigs();
    const body = await request.json();
    const parsed = createProviderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid provider data" },
        { status: 400 }
      );
    }

    const providerKey = normalizeProviderKey(parsed.data.displayName);
    const displayName = formatProviderDisplayName(parsed.data.displayName, providerKey);

    const existing = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "provider_configs" WHERE "providerKey" = ${providerKey} LIMIT 1
    `;
    if (existing[0]) {
      return NextResponse.json(
        { error: `Provider "${displayName}" already exists.` },
        { status: 409 }
      );
    }

    const id = `c${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
    await prisma.$executeRaw`
      INSERT INTO "provider_configs" (
        "id", "providerKey", "displayName", "defaultProject", "erpSource",
        "erpSourceName", "erpSourceDescription", "autoPushErp", "isActive",
        "createdAt", "updatedAt"
      )
      VALUES (
        ${id}, ${providerKey}, ${displayName}, ${parsed.data.defaultProject || null},
        ${parsed.data.erpSource}, ${parsed.data.erpSourceName || displayName},
        ${parsed.data.erpSourceDescription}, ${parsed.data.autoPushErp},
        ${parsed.data.isActive}, NOW(), NOW()
      )
    `;

    invalidateAllDashboardCaches();
    return NextResponse.json({ ok: true, id, providerKey, displayName }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to add provider";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    await ensureDefaultProviderConfigs();
    const body = await request.json();
    const parsed = patchProviderSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid update payload" },
        { status: 400 }
      );
    }

    if (parsed.data.action === "toggle_webhook_key") {
      const updated = await setProviderWebhookKeyRequired(parsed.data.requireKey);
      return NextResponse.json({ ok: true, webhookKeyRequired: updated });
    }

    const d = parsed.data;
    const current = await prisma.$queryRaw<
      Array<{
        id: string;
        displayName: string;
        defaultProject: string | null;
        erpSource: string;
        erpSourceName: string | null;
        erpSourceDescription: string;
        autoPushErp: boolean;
        isActive: boolean;
      }>
    >`SELECT * FROM "provider_configs" WHERE "id" = ${d.id} LIMIT 1`;

    if (!current[0]) {
      return NextResponse.json({ error: "Provider not found" }, { status: 404 });
    }
    const prev = current[0];

    await prisma.$executeRaw`
      UPDATE "provider_configs"
      SET
        "displayName" = ${d.displayName ?? prev.displayName},
        "defaultProject" = ${d.defaultProject !== undefined ? d.defaultProject || null : prev.defaultProject},
        "erpSource" = ${d.erpSource ?? prev.erpSource},
        "erpSourceName" = ${d.erpSourceName !== undefined ? d.erpSourceName || null : prev.erpSourceName},
        "erpSourceDescription" = ${d.erpSourceDescription !== undefined ? d.erpSourceDescription : prev.erpSourceDescription},
        "autoPushErp" = ${d.autoPushErp !== undefined ? d.autoPushErp : prev.autoPushErp},
        "isActive" = ${d.isActive !== undefined ? d.isActive : prev.isActive},
        "updatedAt" = NOW()
      WHERE "id" = ${d.id}
    `;

    invalidateAllDashboardCaches();
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update provider";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await ensureDefaultProviderConfigs();
    const id = new URL(request.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }
    await prisma.$executeRaw`DELETE FROM "provider_configs" WHERE "id" = ${id}`;
    invalidateAllDashboardCaches();
    return NextResponse.json({ deleted: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to delete provider";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
