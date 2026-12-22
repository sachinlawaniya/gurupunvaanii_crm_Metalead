import { NextResponse } from "next/server";
import { syncSocialMediaAudit } from "@/lib/social-audit";

export async function POST() {
  try {
    const summary = await syncSocialMediaAudit();
    return NextResponse.json({ ok: true, summary });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Social audit sync failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
