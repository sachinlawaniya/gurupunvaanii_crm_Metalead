import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getEnv, requireEnvVar } from "@/lib/env";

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

export async function GET() {
  try {
    const env = getEnv();
    const appId = requireEnvVar("META_APP_ID");
    const redirectUri = env.META_OAUTH_REDIRECT_URI;
    const state = crypto.randomBytes(24).toString("hex");

    const oauthUrl = new URL(`https://www.facebook.com/${env.META_GRAPH_VERSION}/dialog/oauth`);
    oauthUrl.searchParams.set("client_id", appId);
    oauthUrl.searchParams.set("redirect_uri", redirectUri);
    oauthUrl.searchParams.set("state", state);
    oauthUrl.searchParams.set("scope", REQUIRED_SCOPES.join(","));
    oauthUrl.searchParams.set("response_type", "code");
    oauthUrl.searchParams.set("auth_type", "rerequest");

    const response = NextResponse.redirect(oauthUrl.toString());
    response.cookies.set("meta_oauth_state", state, {
      httpOnly: true,
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
      path: "/",
      maxAge: 600,
    });

    return response;
  } catch (err) {
    const env = getEnv();
    const message = err instanceof Error ? err.message : "OAuth initialization failed";
    return NextResponse.redirect(
      `${env.NEXT_PUBLIC_APP_URL}/login?error=${encodeURIComponent(message)}`
    );
  }
}
