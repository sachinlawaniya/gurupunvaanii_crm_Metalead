import { prisma } from "./db";
import { getEnv } from "./env";
import { logger } from "./logger";
import { decryptToken } from "./crypto";

export interface MetaApiErrorPayload {
  error?: {
    message: string;
    type: string;
    code: number;
    error_subcode?: number;
    fbtrace_id?: string;
  };
}

export class MetaGraphError extends Error {
  public readonly status: number;
  public readonly code?: number;
  public readonly subcode?: number;
  public readonly fbtraceId?: string;

  constructor(message: string, status: number, payload?: MetaApiErrorPayload["error"]) {
    super(message);
    this.name = "MetaGraphError";
    this.status = status;
    this.code = payload?.code;
    this.subcode = payload?.error_subcode;
    this.fbtraceId = payload?.fbtrace_id;
  }
}

function getGraphBaseUrl(): string {
  const { META_GRAPH_VERSION } = getEnv();
  return `https://graph.facebook.com/${META_GRAPH_VERSION}`;
}

async function recordRateLimitHeaders(endpoint: string, headers: Headers): Promise<void> {
  const appUsageRaw = headers.get("x-app-usage");
  const bucUsageRaw = headers.get("x-business-use-case-usage");
  if (!appUsageRaw && !bucUsageRaw) return;

  try {
    let callCount = 0;
    let totalCputime = 0;
    let totalTime = 0;
    const rawHeader: Record<string, unknown> = {};

    if (appUsageRaw) {
      const parsed = JSON.parse(appUsageRaw) as {
        call_count?: number;
        total_cputime?: number;
        total_time?: number;
      };
      callCount = parsed.call_count ?? 0;
      totalCputime = parsed.total_cputime ?? 0;
      totalTime = parsed.total_time ?? 0;
      rawHeader.appUsage = parsed;
    }

    if (bucUsageRaw) {
      rawHeader.businessUseCaseUsage = JSON.parse(bucUsageRaw);
    }

    await prisma.metaRateLimitLog.create({
      data: {
        endpoint,
        callCount,
        totalCputime,
        totalTime,
        rawHeader: rawHeader as object,
      },
    });
  } catch (err) {
    logger.warn({ err, endpoint }, "Failed to parse/store Meta rate-limit headers");
  }
}

export async function metaGraphFetch<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "DELETE";
    accessToken?: string;
    params?: Record<string, string | number | boolean | undefined>;
    body?: Record<string, unknown>;
    endpointLabel?: string;
  } = {}
): Promise<T> {
  const { method = "GET", accessToken, params, body, endpointLabel } = options;
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${getGraphBaseUrl()}${cleanPath}`);

  if (accessToken) {
    url.searchParams.set("access_token", accessToken);
  }
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const res = await fetch(url.toString(), {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });

  await recordRateLimitHeaders(endpointLabel ?? cleanPath, res.headers);

  const json = (await res.json().catch(() => ({}))) as T & MetaApiErrorPayload;

  if (!res.ok || json.error) {
    const errMsg = json.error?.message ?? `Meta Graph API HTTP ${res.status}`;
    throw new MetaGraphError(errMsg, res.status, json.error);
  }

  return json;
}

/**
 * Resolves the active decrypted User or System User access token from the vault.
 * When preferredConnectionId is provided (from the logged-in Facebook user's session),
 * it strictly resolves that user's token rather than falling back to another user's token.
 */
export async function getActiveMetaUserToken(preferredConnectionId?: string | null): Promise<{
  token: string;
  connectionId: string;
}> {
  if (preferredConnectionId) {
    const userConn = await prisma.metaConnection.findFirst({
      where: {
        id: preferredConnectionId,
        isActive: true,
        healthStatus: { in: ["HEALTHY", "EXPIRING_SOON"] },
      },
    });
    if (!userConn) {
      throw new Error("Your Facebook session has expired or disconnected. Please log in again.");
    }
    return {
      token: decryptToken(userConn.encryptedAccessToken),
      connectionId: userConn.id,
    };
  }

  const envSystemToken = getEnv().META_SYSTEM_USER_TOKEN;

  const conn = await prisma.metaConnection.findFirst({
    where: {
      isActive: true,
      healthStatus: { in: ["HEALTHY", "EXPIRING_SOON"] },
    },
    orderBy: [{ connectionType: "desc" }, { updatedAt: "desc" }],
  });

  if (conn) {
    return {
      token: decryptToken(conn.encryptedAccessToken),
      connectionId: conn.id,
    };
  }

  if (envSystemToken) {
    return {
      token: envSystemToken,
      connectionId: "env-system-user",
    };
  }

  throw new Error("No active Meta connection found. Please log in with Facebook.");
}

/**
 * Resolves a Page Access Token if stored for pageId, falling back to User/System User token.
 */
export async function getPageOrUserToken(pageId?: string | null): Promise<string> {
  if (pageId) {
    const page = await prisma.metaPage.findUnique({ where: { pageId } });
    if (page?.encryptedPageToken) {
      return decryptToken(page.encryptedPageToken);
    }
  }
  const { token } = await getActiveMetaUserToken();
  return token;
}
