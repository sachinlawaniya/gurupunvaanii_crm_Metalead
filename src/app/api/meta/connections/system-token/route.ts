import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { encryptToken } from "@/lib/crypto";
import { metaGraphFetch } from "@/lib/meta-client";

const schema = z.object({
  accessToken: z.string().min(20),
  label: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const me = await metaGraphFetch<{ id: string; name?: string }>("/me", {
      accessToken: parsed.data.accessToken,
      params: { fields: "id,name" },
    });

    const encryptedAccessToken = encryptToken(parsed.data.accessToken);
    const conn = await prisma.metaConnection.upsert({
      where: {
        connectionType_metaUserId: {
          connectionType: "SYSTEM_USER",
          metaUserId: me.id,
        },
      },
      create: {
        connectionType: "SYSTEM_USER",
        metaUserId: me.id,
        metaUserName: parsed.data.label ?? me.name ?? "System User",
        encryptedAccessToken,
        scopes: [
          "leads_retrieval",
          "pages_show_list",
          "pages_read_engagement",
          "pages_manage_metadata",
          "ads_read",
          "ads_management",
        ],
        expiresAt: null,
        lastHealthCheckAt: new Date(),
        healthStatus: "HEALTHY",
        isActive: true,
      },
      update: {
        metaUserName: parsed.data.label ?? me.name ?? "System User",
        encryptedAccessToken,
        lastHealthCheckAt: new Date(),
        healthStatus: "HEALTHY",
        lastError: null,
        isActive: true,
      },
    });

    return NextResponse.json({
      id: conn.id,
      connectionType: conn.connectionType,
      metaUserId: conn.metaUserId,
      metaUserName: conn.metaUserName,
      healthStatus: conn.healthStatus,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save system user token";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
