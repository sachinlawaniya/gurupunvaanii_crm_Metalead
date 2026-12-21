import { NextRequest, NextResponse } from "next/server";
import { getActiveMetaUserToken, metaGraphFetch } from "@/lib/meta-client";
import { getSessionConnectionId } from "@/lib/session";

interface CampaignsResponse {
  data?: Array<{
    id: string;
    name: string;
    status: string;
    effective_status: string;
    objective: string;
  }>;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const adAccountId = searchParams.get("adAccountId");
  const statusFilter = (searchParams.get("status") ?? "ALL").toUpperCase();
  if (!adAccountId) {
    return NextResponse.json({ error: "adAccountId query param is required" }, { status: 400 });
  }

  try {
    const sessionConnectionId = await getSessionConnectionId();
    const { token } = await getActiveMetaUserToken(sessionConnectionId);
    const normalizedId = adAccountId.startsWith("act_") ? adAccountId : `act_${adAccountId}`;
    const res = await metaGraphFetch<CampaignsResponse>(`/${normalizedId}/campaigns`, {
      accessToken: token,
      params: {
        fields: "id,name,status,effective_status,objective",
        limit: 100,
        ...(statusFilter === "ACTIVE" || statusFilter === "PAUSED"
          ? { effective_status: JSON.stringify([statusFilter]) }
          : {}),
      },
      endpointLabel: "/{ad_account_id}/campaigns",
    });

    const campaigns = (res.data ?? []).filter((c) =>
      statusFilter === "ALL" ? true : c.effective_status === statusFilter
    );

    return NextResponse.json({ campaigns });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch campaigns";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
