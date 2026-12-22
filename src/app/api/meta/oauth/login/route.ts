import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getEnv, requireEnvVar } from "@/lib/env";

export const dynamic = "force-dynamic";

const REQUIRED_SCOPES = [
  "leads_retrieval",
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_metadata",
  "pages_manage_ads",
  "ads_read",
  "ads_management",
  "business_management",
];

const SOCIAL_AUDIT_SCOPES = [
  "read_insights",
  "pages_read_user_content",
  "instagram_basic",
  "instagram_manage_insights",
];

export async function GET(request: NextRequest) {
  try {
    const env = getEnv();
    const appId = requireEnvVar("META_APP_ID");
    const redirectUri = env.META_OAUTH_REDIRECT_URI;
    const reqUrl = new URL(request.url);
    const redirectOrigin = new URL(redirectUri).origin;

    // Ensure state cookie is always set on the exact origin of META_OAUTH_REDIRECT_URI
    if (reqUrl.origin !== redirectOrigin) {
      return NextResponse.redirect(
        `${redirectOrigin}/api/meta/oauth/login${reqUrl.search}`
      );
    }

    const state = crypto.randomBytes(24).toString("hex");
    const mode = reqUrl.searchParams.get("mode");
    const isSocialMode = mode === "social";

    const scopes = isSocialMode
      ? Array.from(new Set([...REQUIRED_SCOPES, ...SOCIAL_AUDIT_SCOPES]))
      : REQUIRED_SCOPES;

    const oauthUrl = new URL(`https://www.facebook.com/${env.META_GRAPH_VERSION}/dialog/oauth`);
    oauthUrl.searchParams.set("client_id", appId);
    oauthUrl.searchParams.set("redirect_uri", redirectUri);
    oauthUrl.searchParams.set("state", state);
    oauthUrl.searchParams.set("scope", scopes.join(","));
    oauthUrl.searchParams.set("response_type", "code");
    oauthUrl.searchParams.set("auth_type", "rerequest");

    const response = NextResponse.redirect(oauthUrl.toString());
    response.cookies.set("meta_oauth_state", state, {
      httpOnly: true,
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
      path: "/",
      maxAge: 1800,
    });
    if (isSocialMode) {
      response.cookies.set("meta_oauth_next", "/social-audit", {
        httpOnly: true,
        sameSite: "lax",
        secure: env.NODE_ENV === "production",
        path: "/",
        maxAge: 1800,
      });
    } else {
      response.cookies.delete("meta_oauth_next");
    }

    return response;
  } catch (err) {
    const env = getEnv();
    const message = err instanceof Error ? err.message : "OAuth initialization failed";
    return NextResponse.redirect(
      `${env.NEXT_PUBLIC_APP_URL}/login?error=${encodeURIComponent(message)}`
    );
  }
}
