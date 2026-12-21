import { NextRequest, NextResponse } from "next/server";
import { getActiveMetaUserToken, metaGraphFetch } from "@/lib/meta-client";
import { getSessionConnectionId } from "@/lib/session";

interface AdSetsResponse {
  data?: Array<{
    id: string;
    name: string;
    status: string;
    effective_status: string;
    optimization_goal?: string;
  }>;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const campaignId = searchParams.get("campaignId");
  const statusFilter = (searchParams.get("status") ?? "ALL").toUpperCase();
  if (!campaignId) {
    return NextResponse.json({ error: "campaignId query param is required" }, { status: 400 });
  }

  try {
    const sessionConnectionId = await getSessionConnectionId();
    const { token } = await getActiveMetaUserToken(sessionConnectionId);
    const res = await metaGraphFetch<AdSetsResponse>(`/${campaignId}/adsets`, {
      accessToken: token,
      params: {
        fields: "id,name,status,effective_status,optimization_goal",
        limit: 100,
        ...(statusFilter === "ACTIVE" || statusFilter === "PAUSED"
          ? { effective_status: JSON.stringify([statusFilter]) }
          : {}),
      },
      endpointLabel: "/{campaign_id}/adsets",
    });

    const adSets = (res.data ?? []).filter((a) =>
      statusFilter === "ALL" ? true : a.effective_status === statusFilter
    );

    return NextResponse.json({ adSets });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch ad sets";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
