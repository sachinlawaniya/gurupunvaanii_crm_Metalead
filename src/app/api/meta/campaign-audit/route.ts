import { NextRequest, NextResponse } from "next/server";
import { getOrSetCache } from "@/lib/cache";
import { buildMetaCampaignAudit } from "@/lib/meta-campaign-audit";
import { getSessionConnectionId } from "@/lib/session";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const days = Math.min(90, Math.max(1, Number(searchParams.get("days") ?? "30")));
    const statusFilter = searchParams.get("status") ?? "ALL";
    const adAccountFilter = searchParams.get("adAccountId") ?? "";
    const forceRefresh = searchParams.get("refresh") === "1";

    const sessionConnectionId = await getSessionConnectionId();
    const cacheKey = `meta-audit:${sessionConnectionId ?? "all"}:${days}:${statusFilter}:${adAccountFilter || "all"}`;
    const { data, cached } = await getOrSetCache(
      cacheKey,
      180_000,
      () =>
        buildMetaCampaignAudit({
          days,
          statusFilter,
          adAccountFilter,
          connectionId: sessionConnectionId,
        }),
      { force: forceRefresh }
    );

    return NextResponse.json({ ...data, _cached: cached });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load Meta Campaign Audit";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
