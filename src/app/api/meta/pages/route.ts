import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { encryptToken } from "@/lib/crypto";
import { getActiveMetaUserToken, metaGraphFetch } from "@/lib/meta-client";
import { getSessionConnectionId } from "@/lib/session";

interface RawMetaPage {
  id: string;
  name: string;
  category?: string;
  access_token?: string;
}

interface MetaPagesResponse {
  data?: RawMetaPage[];
}

interface MetaBusinessesResponse {
  data?: Array<{
    id: string;
    name: string;
    owned_pages?: { data?: RawMetaPage[] };
    client_pages?: { data?: RawMetaPage[] };
  }>;
}

interface MetaAdAccountsResponse {
  data?: Array<{ id: string }>;
}

export async function GET() {
  try {
    const sessionConnectionId = await getSessionConnectionId();
    const { token, connectionId } = await getActiveMetaUserToken(sessionConnectionId);

    const discovered = new Map<string, RawMetaPage>();

    // 1. Standard /me/accounts
    const accountsRes = await metaGraphFetch<MetaPagesResponse>("/me/accounts", {
      accessToken: token,
      params: { fields: "id,name,category,access_token", limit: 100 },
      endpointLabel: "/me/accounts",
    }).catch(() => ({ data: [] }));

    for (const p of accountsRes.data ?? []) {
      discovered.set(p.id, p);
    }

    // 2. Business Portfolio owned & client pages (requires business_management)
    const bizRes = await metaGraphFetch<MetaBusinessesResponse>("/me/businesses", {
      accessToken: token,
      params: {
        fields:
          "id,name,owned_pages{id,name,category,access_token},client_pages{id,name,category,access_token}",
        limit: 50,
      },
      endpointLabel: "/me/businesses",
    }).catch(() => ({ data: [] }));

    for (const biz of bizRes.data ?? []) {
      for (const p of [...(biz.owned_pages?.data ?? []), ...(biz.client_pages?.data ?? [])]) {
        if (!discovered.has(p.id) || (!discovered.get(p.id)?.access_token && p.access_token)) {
          discovered.set(p.id, p);
        }
      }
    }

    // 3. Fallback: Ad Account promote_pages (finds pages linked to ad accounts even if hidden from /me/accounts)
    const adAccRes = await metaGraphFetch<MetaAdAccountsResponse>("/me/adaccounts", {
      accessToken: token,
      params: { fields: "id", limit: 50 },
      endpointLabel: "/me/adaccounts",
    }).catch(() => ({ data: [] }));

    for (const acc of adAccRes.data ?? []) {
      const promoteRes = await metaGraphFetch<MetaPagesResponse>(`/${acc.id}/promote_pages`, {
        accessToken: token,
        params: { fields: "id,name,category", limit: 50 },
        endpointLabel: "/{ad_account_id}/promote_pages",
      }).catch(() => ({ data: [] }));

      for (const p of promoteRes.data ?? []) {
        if (!discovered.has(p.id)) {
          // Fetch page-level access_token if available
          const fullPage = await metaGraphFetch<RawMetaPage>(`/${p.id}`, {
            accessToken: token,
            params: { fields: "id,name,category,access_token" },
            endpointLabel: "/{page_id}",
          }).catch(() => p);
          discovered.set(p.id, fullPage);
        }
      }
    }

    const pages = [];
    for (const p of discovered.values()) {
      const existing = await prisma.metaPage.findUnique({ where: { pageId: p.id } });
      if (p.access_token && connectionId !== "env-system-user") {
        await prisma.metaPage.upsert({
          where: { pageId: p.id },
          create: {
            pageId: p.id,
            pageName: p.name,
            category: p.category ?? null,
            encryptedPageToken: encryptToken(p.access_token),
            connectionId,
          },
          update: {
            pageName: p.name,
            category: p.category ?? null,
            encryptedPageToken: encryptToken(p.access_token),
            connectionId,
          },
        });
      }

      pages.push({
        id: p.id,
        name: p.name,
        category: p.category ?? null,
        webhookSubscribed: existing?.webhookSubscribed ?? false,
        subscribedAt: existing?.subscribedAt ?? null,
      });
    }

    return NextResponse.json({ pages });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch Meta pages";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
