import { NextRequest, NextResponse } from "next/server";
import { invalidateAllDashboardCaches } from "@/lib/cache";
import { syncMetaAdInsights } from "@/lib/meta-spend";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as { days?: number };
    const summary = await syncMetaAdInsights({ days: body.days ?? 30 });
    invalidateAllDashboardCaches();
    return NextResponse.json({ ok: true, summary });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Meta insights sync failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
