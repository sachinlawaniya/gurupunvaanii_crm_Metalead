import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getEnv, requireEnvVar } from "@/lib/env";
import { encryptToken } from "@/lib/crypto";
import { createSessionToken, META_SESSION_COOKIE } from "@/lib/session";
import { metaGraphFetch } from "@/lib/meta-client";
import { logger } from "@/lib/logger";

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

  if (oauthError) {
    logger.warn({ oauthError }, "Meta OAuth denied or returned error");
    return NextResponse.redirect(
      `${env.NEXT_PUBLIC_APP_URL}/mappings?error=${encodeURIComponent(oauthError)}`
    );
  }

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.json(
      { error: "Invalid OAuth state or missing authorization code" },
      { status: 400 }
    );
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

    const nextPath =
      request.cookies.get("meta_oauth_next")?.value === "/social-audit"
        ? "/social-audit"
        : "/mappings";

    const response = NextResponse.redirect(`${env.NEXT_PUBLIC_APP_URL}${nextPath}?connected=1`);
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
      `${env.NEXT_PUBLIC_APP_URL}/mappings?error=${encodeURIComponent(msg)}`
    );
  }
}
