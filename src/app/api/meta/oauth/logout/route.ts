import { NextResponse } from "next/server";
import { META_SESSION_COOKIE } from "@/lib/session";

export async function POST() {
  const response = NextResponse.json({ ok: true });
  response.cookies.delete(META_SESSION_COOKIE);
  return response;
}
