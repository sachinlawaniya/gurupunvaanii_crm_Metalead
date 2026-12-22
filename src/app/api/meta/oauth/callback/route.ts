import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getEnv, requireEnvVar } from "@/lib/env";
import { encryptToken } from "@/lib/crypto";
import { createSessionToken, META_SESSION_COOKIE } from "@/lib/session";
import { metaGraphFetch } from "@/lib/meta-client";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

interface AccessTokenResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number;
}

interface MetaMeResponse {
  id: string;
  name?: string;
}

interface MetaPermissionsResponse {
  data?: Array<{ permission: string; status: string }>;
}

interface MetaAccountsResponse {
  data?: Array<{
    id: string;
    name: string;
    category?: string;
    access_token?: string;
  }>;
}

export async function GET(request: NextRequest) {
  const env = getEnv();
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const oauthError = searchParams.get("error_description") ?? searchParams.get("error");
  const expectedState = request.cookies.get("meta_oauth_state")?.value;
  const nextPath =
    request.cookies.get("meta_oauth_next")?.value === "/social-audit"
      ? "/social-audit"
      : "/mappings";
  const redirectBase = (() => {
    try {
      return new URL(env.META_OAUTH_REDIRECT_URI).origin;
    } catch {
      return env.NEXT_PUBLIC_APP_URL;
    }
  })();

  if (oauthError) {
    logger.warn({ oauthError, nextPath }, "Meta OAuth denied or returned error");
    const errRes = NextResponse.redirect(
      `${redirectBase}${nextPath}?error=${encodeURIComponent(oauthError)}`
    );
    errRes.cookies.delete("meta_oauth_state");
    errRes.cookies.delete("meta_oauth_next");
    return errRes;
  }

  if (!code || !state || !expectedState || state !== expectedState) {
    const reason = !code
      ? "Missing authorization code from Meta"
      : !state
        ? "Missing OAuth state parameter from Meta"
        : !expectedState
          ? "OAuth session cookie missing or expired (please click Authorize again on leadflow.gurupunvaanii.in)"
          : "OAuth state mismatch (please click Authorize again)";
    logger.warn(
      { hasCode: Boolean(code), hasState: Boolean(state), hasExpectedState: Boolean(expectedState), matches: state === expectedState },
      "Meta OAuth state/code check failed"
    );
    const errRes = NextResponse.redirect(
      `${redirectBase}${nextPath}?error=${encodeURIComponent(reason)}`
    );
    errRes.cookies.delete("meta_oauth_state");
    errRes.cookies.delete("meta_oauth_next");
    return errRes;
  }

  try {
    const appId = requireEnvVar("META_APP_ID");
    const appSecret = requireEnvVar("META_APP_SECRET");
    const redirectUri = env.META_OAUTH_REDIRECT_URI;

    // 1. Exchange authorization code for short-lived user token
    const shortLived = await metaGraphFetch<AccessTokenResponse>("/oauth/access_token", {
      params: {
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: redirectUri,
        code,
      },
      endpointLabel: "/oauth/access_token",
    });

    // 2. Exchange short-lived token for Long-Lived User Token (~60 days)
    const longLived = await metaGraphFetch<AccessTokenResponse>("/oauth/access_token", {
      params: {
        grant_type: "fb_exchange_token",
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: shortLived.access_token,
      },
      endpointLabel: "/oauth/fb_exchange_token",
    });

    const accessToken = longLived.access_token;
    const expiresInSeconds = longLived.expires_in ?? 60 * 24 * 60 * 60;
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);

    // 3. Fetch user identity and granted permissions
    const [me, perms, accounts] = await Promise.all([
      metaGraphFetch<MetaMeResponse>("/me", {
        accessToken,
        params: { fields: "id,name" },
      }),
      metaGraphFetch<MetaPermissionsResponse>("/me/permissions", {
        accessToken,
      }),
      metaGraphFetch<MetaAccountsResponse>("/me/accounts", {
        accessToken,
        params: { fields: "id,name,category,access_token", limit: 100 },
      }).catch(() => ({ data: [] })),
    ]);

    const grantedScopes = (perms.data ?? [])
      .filter((p) => p.status === "granted")
      .map((p) => p.permission);

    // 4. Encrypt token with AES-256-GCM before persisting
    const encryptedAccessToken = encryptToken(accessToken);

    const connection = await prisma.metaConnection.upsert({
      where: {
        connectionType_metaUserId: {
          connectionType: "USER",
          metaUserId: me.id,
        },
      },
      create: {
        connectionType: "USER",
        metaUserId: me.id,
        metaUserName: me.name ?? null,
        encryptedAccessToken,
        tokenType: longLived.token_type ?? "bearer",
        scopes: grantedScopes,
        expiresAt,
        lastHealthCheckAt: new Date(),
        healthStatus: "HEALTHY",
        lastError: null,
        isActive: true,
      },
      update: {
        metaUserName: me.name ?? null,
        encryptedAccessToken,
        tokenType: longLived.token_type ?? "bearer",
        scopes: grantedScopes,
        expiresAt,
        lastHealthCheckAt: new Date(),
        healthStatus: "HEALTHY",
        lastError: null,
        isActive: true,
      },
    });

    // 5. Encrypt and cache Page Access Tokens in meta_pages
    for (const page of accounts.data ?? []) {
      if (!page.access_token) continue;
      await prisma.metaPage.upsert({
        where: { pageId: page.id },
        create: {
          pageId: page.id,
          pageName: page.name,
          category: page.category ?? null,
          encryptedPageToken: encryptToken(page.access_token),
          connectionId: connection.id,
        },
        update: {
          pageName: page.name,
          category: page.category ?? null,
          encryptedPageToken: encryptToken(page.access_token),
          connectionId: connection.id,
        },
      });
    }

    logger.info(
      {
        connectionId: connection.id,
        metaUserId: me.id,
        scopesCount: grantedScopes.length,
        pagesCount: accounts.data?.length ?? 0,
      },
      "Meta OAuth connection saved with AES-256 encrypted tokens"
    );

    const response = NextResponse.redirect(`${redirectBase}${nextPath}?connected=1`);
    response.cookies.delete("meta_oauth_state");
    response.cookies.delete("meta_oauth_next");
    response.cookies.set(META_SESSION_COOKIE, createSessionToken(connection.id), {
      httpOnly: true,
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 24 * 60 * 60, // 60 days
    });
    return response;
  } catch (err) {
    logger.error({ err }, "Meta OAuth callback failed");
    const msg = err instanceof Error ? err.message : "OAuth callback failed";
    return NextResponse.redirect(
      `${redirectBase}${nextPath}?error=${encodeURIComponent(msg)}`
    );
  }
}
