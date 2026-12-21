import { NextRequest, NextResponse } from "next/server";
import {
  getActiveMetaUserToken,
  getPageOrUserToken,
  metaGraphFetch,
} from "@/lib/meta-client";
import { getSessionConnectionId } from "@/lib/session";

interface LeadFormQuestion {
  id: string;
  key: string;
  label: string;
  type: string;
}

interface LeadFormDTO {
  id: string;
  name: string;
  status: string;
  leads_count?: number;
  created_time?: string;
  questions?: LeadFormQuestion[];
}

interface LeadgenFormsResponse {
  data?: LeadFormDTO[];
  paging?: { next?: string };
}

interface AdAccountsResponse {
  data?: Array<{ id: string }>;
}

interface AdItem {
  id: string;
  name: string;
  effective_status?: string;
  campaign?: { id?: string; name?: string };
  creative?: {
    object_story_spec?: {
      page_id?: string;
      link_data?: { call_to_action?: { value?: { lead_gen_form_id?: string } } };
      video_data?: { call_to_action?: { value?: { lead_gen_form_id?: string } } };
      template_data?: { call_to_action?: { value?: { lead_gen_form_id?: string } } };
    };
  };
}

interface AdsResponse {
  data?: AdItem[];
}

interface AdLeadsSampleResponse {
  data?: Array<{
    id: string;
    field_data?: Array<{ name: string; values: string[] }>;
  }>;
}

async function discoverFormsFromAds(
  pageId: string,
  userToken: string
): Promise<LeadFormDTO[]> {
  const adAccRes = await metaGraphFetch<AdAccountsResponse>("/me/adaccounts", {
    accessToken: userToken,
    params: { fields: "id", limit: 50 },
    endpointLabel: "/me/adaccounts",
  });

  const discovered = new Map<string, { form: LeadFormDTO; sampleAdId: string }>();

  for (const acc of adAccRes.data ?? []) {
    const adsRes = await metaGraphFetch<AdsResponse>(`/${acc.id}/ads`, {
      accessToken: userToken,
      params: {
        fields: "id,name,effective_status,campaign{id,name},creative{object_story_spec}",
        limit: 100,
      },
      endpointLabel: "/{ad_account_id}/ads",
    }).catch(() => ({ data: [] }));

    for (const ad of adsRes.data ?? []) {
      const spec = ad.creative?.object_story_spec;
      if (spec?.page_id && spec.page_id !== pageId) continue;

      const formId =
        spec?.link_data?.call_to_action?.value?.lead_gen_form_id ??
        spec?.video_data?.call_to_action?.value?.lead_gen_form_id ??
        spec?.template_data?.call_to_action?.value?.lead_gen_form_id;

      if (!formId) continue;

      const existing = discovered.get(formId);
      if (!existing) {
        const campaignLabel = ad.campaign?.name ?? ad.name;
        discovered.set(formId, {
          sampleAdId: ad.id,
          form: {
            id: formId,
            name: `${campaignLabel} (Form ${formId.slice(-6)})`,
            status: ad.effective_status ?? "ACTIVE",
            questions: [],
          },
        });
      }
    }
  }

  // Peek 1 sample lead per discovered form to extract exact field_data question keys
  await Promise.all(
    Array.from(discovered.values()).map(async ({ form, sampleAdId }) => {
      try {
        const sample = await metaGraphFetch<AdLeadsSampleResponse>(`/${sampleAdId}/leads`, {
          accessToken: userToken,
          params: { fields: "id,field_data", limit: 1 },
          endpointLabel: "/{ad_id}/leads",
        });
        const firstLead = sample.data?.[0];
        if (firstLead?.field_data) {
          form.questions = firstLead.field_data.map((f, idx) => ({
            id: `${form.id}_${idx}`,
            key: f.name,
            label: f.name.replace(/_/g, " "),
            type: "CUSTOM",
          }));
        }
      } catch {
        // Ignore if ad has zero leads yet
      }
    })
  );

  return Array.from(discovered.values()).map((d) => d.form);
}

export async function GET(request: NextRequest) {
  const pageId = new URL(request.url).searchParams.get("pageId");
  if (!pageId) {
    return NextResponse.json({ error: "pageId query param is required" }, { status: 400 });
  }

  try {
    const sessionConnectionId = await getSessionConnectionId();
    const { token: userToken } = await getActiveMetaUserToken(sessionConnectionId);
    const pageToken = await getPageOrUserToken(pageId).catch(() => userToken);

    try {
      const res = await metaGraphFetch<LeadgenFormsResponse>(`/${pageId}/leadgen_forms`, {
        accessToken: pageToken,
        params: {
          fields: "id,name,status,leads_count,created_time,questions{id,key,label,type}",
          limit: 100,
        },
        endpointLabel: "/{page_id}/leadgen_forms",
      });

      if (res.data && res.data.length > 0) {
        const sorted = [...res.data].sort((a, b) => {
          const ta = a.created_time ? new Date(a.created_time).getTime() : 0;
          const tb = b.created_time ? new Date(b.created_time).getTime() : 0;
          return tb - ta;
        });
        return NextResponse.json({ forms: sorted, source: "leadgen_forms" });
      }
    } catch {
      // Fallback below when pages_manage_ads is not granted on the Meta App
    }

    const adForms = await discoverFormsFromAds(pageId, userToken);
    return NextResponse.json({ forms: adForms, source: "ad_creatives" });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch leadgen forms";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
