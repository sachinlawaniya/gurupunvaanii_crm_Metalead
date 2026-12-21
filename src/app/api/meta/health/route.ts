import { NextRequest, NextResponse } from "next/server";
import { TokenHealthStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { decryptToken } from "@/lib/crypto";
import { metaGraphFetch } from "@/lib/meta-client";
import { pingRedisOnce } from "@/lib/redis";
import { getSessionConnectionId } from "@/lib/session";
import { logger } from "@/lib/logger";

interface DebugTokenResponse {
  data?: {
    is_valid: boolean;
    expires_at?: number;
    data_access_expires_at?: number;
    scopes?: string[];
    error?: { message: string };
  };
}

async function sendExpiryAlert(message: string, details: Record<string, unknown>) {
  const { ALERT_WEBHOOK_URL } = getEnv();
  if (!ALERT_WEBHOOK_URL) return;

  try {
    await fetch(ALERT_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `[Meta Lead System Alert] ${message}`,
        ...details,
        timestamp: new Date().toISOString(),
      }),
    });
  } catch (err) {
    logger.error({ err }, "Failed to deliver token expiry alert webhook");
  }
}

export async function GET(request: NextRequest) {
  const env = getEnv();
  const verifyRemote = new URL(request.url).searchParams.get("verify") === "true";
  const sessionConnectionId = await getSessionConnectionId();

  let dbHealthy = false;
  let redisHealthy = false;

  try {
    await prisma.$queryRaw`SELECT 1`;
    dbHealthy = true;
  } catch {
    dbHealthy = false;
  }

  redisHealthy = await pingRedisOnce();

  const connections = await prisma.metaConnection.findMany({
    where: {
      isActive: true,
      ...(sessionConnectionId ? { id: sessionConnectionId } : {}),
    },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      connectionType: true,
      metaUserId: true,
      metaUserName: true,
      encryptedAccessToken: true,
      scopes: true,
      expiresAt: true,
      lastHealthCheckAt: true,
      healthStatus: true,
      lastError: true,
      updatedAt: true,
    },
  });

  const now = Date.now();
  const alertWindowMs = env.TOKEN_EXPIRY_ALERT_DAYS * 24 * 60 * 60 * 1000;
  const evaluated = [];

  for (const conn of connections) {
    let status: TokenHealthStatus = conn.healthStatus;
    let expiresAt = conn.expiresAt;
    let lastError = conn.lastError;

    if (verifyRemote && env.META_APP_ID && env.META_APP_SECRET) {
      try {
        const plainToken = decryptToken(conn.encryptedAccessToken);
        const appToken = `${env.META_APP_ID}|${env.META_APP_SECRET}`;
        const debug = await metaGraphFetch<DebugTokenResponse>("/debug_token", {
          accessToken: appToken,
          params: { input_token: plainToken },
          endpointLabel: "/debug_token",
        });

        if (debug.data?.is_valid === false) {
          status = "INVALID";
          lastError = debug.data.error?.message ?? "Token marked invalid by Meta";
        } else {
          if (debug.data?.expires_at && debug.data.expires_at > 0) {
            expiresAt = new Date(debug.data.expires_at * 1000);
          }
          status = "HEALTHY";
          lastError = null;
        }
      } catch (err) {
        status = "INVALID";
        lastError = err instanceof Error ? err.message : "Remote verification failed";
      }
    }

    if (status !== "INVALID" && expiresAt) {
      const remainingMs = expiresAt.getTime() - now;
      if (remainingMs <= 0) {
        status = "EXPIRED";
      } else if (remainingMs <= alertWindowMs) {
        status = "EXPIRING_SOON";
      } else {
        status = "HEALTHY";
      }
    }

    if (status === "EXPIRING_SOON" || status === "EXPIRED" || status === "INVALID") {
      await sendExpiryAlert(`Connection ${conn.metaUserName ?? conn.metaUserId} is ${status}`, {
        connectionId: conn.id,
        status,
        expiresAt,
      });
    }

    await prisma.metaConnection.update({
      where: { id: conn.id },
      data: {
        healthStatus: status,
        expiresAt,
        lastError,
        lastHealthCheckAt: new Date(),
      },
    });

    const daysRemaining = expiresAt
      ? Math.max(0, Math.ceil((expiresAt.getTime() - now) / (1000 * 60 * 60 * 24)))
      : null;

    evaluated.push({
      id: conn.id,
      connectionType: conn.connectionType,
      metaUserId: conn.metaUserId,
      metaUserName: conn.metaUserName,
      scopes: conn.scopes,
      expiresAt,
      daysRemaining,
      healthStatus: status,
      lastError,
      lastHealthCheckAt: new Date(),
    });
  }

  const hasHealthyConnection = evaluated.some(
    (c) => c.healthStatus === "HEALTHY" || c.healthStatus === "EXPIRING_SOON"
  );

  return NextResponse.json(
    {
      ok: dbHealthy && redisHealthy,
      services: {
        database: dbHealthy ? "UP" : "DOWN",
        redis: redisHealthy ? "UP" : "DOWN",
      },
      metaConnected: hasHealthyConnection || Boolean(env.META_SYSTEM_USER_TOKEN),
      loggedInUser: evaluated[0] ?? null,
      connections: evaluated,
    },
    { status: dbHealthy ? 200 : 503 }
  );
}
