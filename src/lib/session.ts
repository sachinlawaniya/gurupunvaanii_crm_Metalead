import crypto from "node:crypto";
import { cookies } from "next/headers";
import { getEnv } from "./env";

export const META_SESSION_COOKIE = "meta_session";

function signPayload(payload: string): string {
  const secret = getEnv().TOKEN_ENCRYPTION_KEY;
  return crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

export function createSessionToken(connectionId: string): string {
  const sig = signPayload(connectionId);
  return `${connectionId}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): string | null {
  if (!token) return null;
  const dotIdx = token.lastIndexOf(".");
  if (dotIdx <= 0) return null;

  const connectionId = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  const expectedSig = signPayload(connectionId);

  const a = Buffer.from(providedSig, "hex");
  const b = Buffer.from(expectedSig, "hex");
  if (a.length !== b.length || a.length === 0) return null;

  return crypto.timingSafeEqual(a, b) ? connectionId : null;
}

export async function getSessionConnectionId(): Promise<string | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(META_SESSION_COOKIE)?.value;
  return verifySessionToken(raw);
}
