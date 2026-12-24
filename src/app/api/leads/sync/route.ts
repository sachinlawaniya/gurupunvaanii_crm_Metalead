import { NextRequest, NextResponse } from "next/server";
import { getSessionConnectionId } from "@/lib/session";
import { syncRecentActiveLeads } from "@/lib/reconciliation";
import { invalidateAllDashboardCaches } from "@/lib/cache";

export async function POST(request: NextRequest) {
  try {
    const sessionConnectionId = await getSessionConnectionId();
    const body = (await request.json().catch(() => ({}))) as { force?: boolean };
    const summary = await syncRecentActiveLeads(sessionConnectionId, Boolean(body.force));
    invalidateAllDashboardCaches();
    return NextResponse.json({ ok: true, summary });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lead sync failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
