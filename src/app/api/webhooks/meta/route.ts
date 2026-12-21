import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { verifyMetaSignature } from "@/lib/crypto";
import { enqueueLeadIngestion } from "@/lib/queues";
import { pingRedisOnce } from "@/lib/redis";
import { ingestSingleLead } from "@/lib/ingest-lead";
import { logger } from "@/lib/logger";

interface MetaLeadgenWebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    time?: number;
    changes?: Array<{
      field?: string;
      value?: {
        leadgen_id?: string;
        page_id?: string;
        form_id?: string;
        ad_id?: string;
        adgroup_id?: string;
        created_time?: number;
      };
    }>;
  }>;
}

/**
 * Phase 3: Meta Webhook Verification Challenge (GET /api/webhooks/meta)
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const expectedToken = getEnv().META_WEBHOOK_VERIFY_TOKEN;

  if (mode === "subscribe" && token && expectedToken && token === expectedToken && challenge) {
    logger.info("Meta webhook verification succeeded");
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  logger.warn({ mode }, "Meta webhook verification failed");
  return NextResponse.json({ error: "Forbidden" }, { status: 403 });
}

/**
 * Phase 3: Real-Time Meta Leadgen Webhook Ingestion (POST /api/webhooks/meta)
 * Verifies X-Hub-Signature-256, persists raw log, pushes to BullMQ, and responds <200ms.
 */
export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  const rawBody = await request.text();
  const signatureHeader = request.headers.get("x-hub-signature-256");
  const appSecret = getEnv().META_APP_SECRET;

  const signatureValid = verifyMetaSignature(rawBody, signatureHeader, appSecret);

  let parsedPayload: MetaLeadgenWebhookPayload = {};
  try {
    parsedPayload = JSON.parse(rawBody) as MetaLeadgenWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const sanitizedHeaders = {
    "x-hub-signature-256": signatureHeader ? "[PRESENT]" : "[MISSING]",
    "user-agent": request.headers.get("user-agent"),
    "content-type": request.headers.get("content-type"),
  };

  if (!signatureValid) {
    await prisma.webhookLog
      .create({
        data: {
          source: "META",
          eventType: "leadgen",
          signatureValid: false,
          status: "REJECTED",
          httpStatus: 401,
          latencyMs: Date.now() - startedAt,
          headers: sanitizedHeaders,
          rawPayload: parsedPayload as object,
          errorMessage: "Invalid X-Hub-Signature-256",
        },
      })
      .catch((err) => logger.error({ err }, "Failed to log rejected webhook"));

    logger.warn("Rejected Meta webhook due to invalid X-Hub-Signature-256");
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const leadgenEvents: Array<{
    leadgen_id: string;
    page_id?: string;
    form_id?: string;
    ad_id?: string;
    adgroup_id?: string;
    created_time?: number;
  }> = [];

  for (const entry of parsedPayload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field === "leadgen" && change.value?.leadgen_id) {
        leadgenEvents.push({
          leadgen_id: String(change.value.leadgen_id),
          page_id: change.value.page_id ?? entry.id,
          form_id: change.value.form_id,
          ad_id: change.value.ad_id,
          adgroup_id: change.value.adgroup_id,
          created_time: change.value.created_time,
        });
      }
    }
  }

  const firstEvent = leadgenEvents[0];

  try {
    const webhookLog = await prisma.webhookLog.create({
      data: {
        source: "META",
        eventType: leadgenEvents.length > 0 ? "leadgen" : parsedPayload.object ?? "unknown",
        leadgenId: firstEvent?.leadgen_id ?? null,
        pageId: firstEvent?.page_id ?? null,
        formId: firstEvent?.form_id ?? null,
        signatureValid: true,
        status: "QUEUED",
        httpStatus: 200,
        headers: sanitizedHeaders,
        rawPayload: parsedPayload as object,
      },
    });

    const redisUp = await pingRedisOnce();
    if (redisUp) {
      await Promise.all(
        leadgenEvents.map((evt) =>
          enqueueLeadIngestion({
            ...evt,
            webhook_log_id: webhookLog.id,
            source: "WEBHOOK",
          })
        )
      );
    } else {
      await Promise.all(
        leadgenEvents.map((evt) =>
          ingestSingleLead({
            ...evt,
            webhook_log_id: webhookLog.id,
            source: "WEBHOOK",
            skipQueueDispatch: true,
          })
        )
      );
    }

    const latencyMs = Date.now() - startedAt;

    // Non-blocking latency update
    void prisma.webhookLog
      .update({
        where: { id: webhookLog.id },
        data: { latencyMs },
      })
      .catch(() => {});

    logger.info(
      {
        webhookLogId: webhookLog.id,
        queuedLeads: leadgenEvents.map((e) => e.leadgen_id),
        latencyMs,
      },
      "Meta webhook ingested and queued"
    );

    return NextResponse.json(
      {
        received: true,
        queued: leadgenEvents.length,
        latencyMs,
      },
      { status: 200 }
    );
  } catch (err) {
    logger.error({ err }, "Failed to enqueue Meta webhook payload");
    return NextResponse.json({ error: "Ingestion queue error" }, { status: 500 });
  }
}
