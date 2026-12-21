import { NextResponse } from "next/server";
import { getActiveMetaUserToken, metaGraphFetch } from "@/lib/meta-client";
import { getSessionConnectionId } from "@/lib/session";

interface AdAccountsResponse {
  data?: Array<{
    id: string;
    account_id: string;
    name: string;
    account_status: number;
    currency: string;
    timezone_name: string;
  }>;
}

export async function GET() {
  try {
    const sessionConnectionId = await getSessionConnectionId();
    const { token } = await getActiveMetaUserToken(sessionConnectionId);
    const res = await metaGraphFetch<AdAccountsResponse>("/me/adaccounts", {
      accessToken: token,
      params: {
        fields: "id,account_id,name,account_status,currency,timezone_name",
        limit: 100,
      },
      endpointLabel: "/me/adaccounts",
    });

    return NextResponse.json({ adAccounts: res.data ?? [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch ad accounts";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
