import { NextRequest, NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { runLeadReconciliation } from "@/lib/reconciliation";

export async function POST(request: NextRequest) {
  const env = getEnv();
  const secretHeader = request.headers.get("x-reconciliation-secret");
  const isUiOrigin = request.headers.get("x-dashboard-trigger") === "true";

  if (env.RECONCILIATION_SECRET && !isUiOrigin && secretHeader !== env.RECONCILIATION_SECRET) {
    return NextResponse.json({ error: "Unauthorized reconciliation trigger" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { lookbackHours?: number };
  const summary = await runLeadReconciliation(body.lookbackHours);
  return NextResponse.json({ ok: true, summary });
}
