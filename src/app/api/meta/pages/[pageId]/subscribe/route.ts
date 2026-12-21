import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getPageOrUserToken, metaGraphFetch } from "@/lib/meta-client";
import { logger } from "@/lib/logger";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ pageId: string }> }
) {
  try {
    const { pageId } = await context.params;
    const pageToken = await getPageOrUserToken(pageId);

    const result = await metaGraphFetch<{ success?: boolean }>(`/${pageId}/subscribed_apps`, {
      method: "POST",
      accessToken: pageToken,
      params: {
        subscribed_fields: "leadgen",
      },
      endpointLabel: "/{page_id}/subscribed_apps",
    });

    if (result.success) {
      await prisma.metaPage.updateMany({
        where: { pageId },
        data: {
          webhookSubscribed: true,
          subscribedAt: new Date(),
        },
      });
    }

    logger.info({ pageId, success: result.success }, "Subscribed page to leadgen webhook");
    return NextResponse.json({ ok: Boolean(result.success), pageId });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to subscribe page";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
