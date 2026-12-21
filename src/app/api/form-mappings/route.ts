import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionConnectionId } from "@/lib/session";
import {
  getActiveMetaUserToken,
  getPageOrUserToken,
  metaGraphFetch,
} from "@/lib/meta-client";

interface MetaLeadgenFormItem {
  id: string;
  name: string;
  status?: string;
  leads_count?: number;
  created_time?: string;
}

interface MetaLeadgenFormsPage {
  data?: MetaLeadgenFormItem[];
  paging?: { next?: string };
}

interface MetaAdCreativeFormItem {
  id: string;
  name: string;
  created_time?: string;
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

const saveFormMappingSchema = z.object({
  formId: z.string().min(1),
  pageId: z.string().min(1),
  pageName: z.string().optional().nullable(),
  formName: z.string().optional().nullable(),
  formCreatedTime: z.string().optional().nullable(),
  projectName: z.string().trim().min(1, "Project Name is required"),
  erpSource: z.string().trim().min(1, "ERP Source is required"),
  erpSourceName: z.string().trim().min(1, "ERP Source Name is required"),
  erpSourceDescription: z.string().trim().optional().default(""),
  erpEnabled: z.boolean().optional().default(false),
});

async function fetchMetaFormsForPages(
  pages: Array<{ pageId: string; pageName: string }>,
  userToken: string
): Promise<Array<{ form: MetaLeadgenFormItem; pageId: string; pageName: string }>> {
  const results: Array<{ form: MetaLeadgenFormItem; pageId: string; pageName: string }> = [];
  const seenFormIds = new Set<string>();

  for (const page of pages) {
    const pageToken = await getPageOrUserToken(page.pageId).catch(() => userToken);

    try {
      let afterCursor: string | undefined;
      let pageCount = 0;

      do {
        const res = await metaGraphFetch<MetaLeadgenFormsPage>(`/${page.pageId}/leadgen_forms`, {
          accessToken: pageToken,
          params: {
            fields: "id,name,status,leads_count,created_time",
            limit: 100,
            ...(afterCursor ? { after: afterCursor } : {}),
          },
          endpointLabel: "/{page_id}/leadgen_forms",
        });

        for (const f of res.data ?? []) {
          if (!seenFormIds.has(f.id)) {
            seenFormIds.add(f.id);
            results.push({ form: f, pageId: page.pageId, pageName: page.pageName });
          }
        }

        const nextUrl = res.paging?.next;
        if (nextUrl) {
          afterCursor = new URL(nextUrl).searchParams.get("after") ?? undefined;
        } else {
          afterCursor = undefined;
        }
        pageCount += 1;
      } while (afterCursor && pageCount < 3);

      continue;
    } catch {
      // Fallback to ad creatives below if pages_manage_ads is unavailable
    }

    try {
      const adAccounts = await metaGraphFetch<{ data?: Array<{ id: string }> }>("/me/adaccounts", {
        accessToken: userToken,
        params: { fields: "id", limit: 25 },
        endpointLabel: "/me/adaccounts",
      });

      for (const acc of adAccounts.data ?? []) {
        const ads = await metaGraphFetch<{ data?: MetaAdCreativeFormItem[] }>(`/${acc.id}/ads`, {
          accessToken: userToken,
          params: {
            fields: "id,name,created_time,campaign{id,name},creative{object_story_spec}",
            limit: 100,
          },
          endpointLabel: "/{ad_account_id}/ads",
        }).catch(() => ({ data: [] }));

        for (const ad of ads.data ?? []) {
          const spec = ad.creative?.object_story_spec;
          if (spec?.page_id && spec.page_id !== page.pageId) continue;

          const formId =
            spec?.link_data?.call_to_action?.value?.lead_gen_form_id ??
            spec?.video_data?.call_to_action?.value?.lead_gen_form_id ??
            spec?.template_data?.call_to_action?.value?.lead_gen_form_id;

          if (!formId || seenFormIds.has(formId)) continue;
          seenFormIds.add(formId);
          results.push({
            pageId: page.pageId,
            pageName: page.pageName,
            form: {
              id: formId,
              name: `${ad.campaign?.name ?? ad.name} (Form ${formId.slice(-6)})`,
              created_time: ad.created_time,
            },
          });
        }
      }
    } catch {
      // Ignore fallback errors per page
    }
  }

  return results;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const shouldSync = searchParams.get("sync") !== "false";
    const sessionConnectionId = await getSessionConnectionId();

    let syncWarning: string | null = null;
    let syncedCount = 0;
    let newFormsCount = 0;

    if (shouldSync) {
      try {
        const { token: userToken, connectionId } = await getActiveMetaUserToken(sessionConnectionId);
        let pages = await prisma.metaPage.findMany({
          where: { connectionId },
          select: { pageId: true, pageName: true },
        });

        if (pages.length === 0) {
          const accountsRes = await metaGraphFetch<{
            data?: Array<{ id: string; name: string }>;
          }>("/me/accounts", {
            accessToken: userToken,
            params: { fields: "id,name", limit: 50 },
            endpointLabel: "/me/accounts",
          });
          pages = (accountsRes.data ?? []).map((p) => ({ pageId: p.id, pageName: p.name }));
        }

        if (pages.length > 0) {
          const remoteForms = await fetchMetaFormsForPages(pages, userToken);
          syncedCount = remoteForms.length;

          const existingRows = await prisma.metaFormMapping.findMany({
            where: { formId: { in: remoteForms.map((r) => r.form.id) } },
            select: {
              id: true,
              formId: true,
              formName: true,
              formCreatedTime: true,
              pageName: true,
            },
          });
          const existingByFormId = new Map(existingRows.map((r) => [r.formId, r]));

          const toCreate: Array<{
            pageId: string;
            pageName: string;
            formId: string;
            formName: string;
            formCreatedTime: Date | null;
            fieldMapping: object;
            defaultValues: object;
            erpEnabled: boolean;
            connectionId: string;
          }> = [];

          const toUpdate: Array<{
            id: string;
            formName: string;
            formCreatedTime: Date | null;
            pageName: string;
          }> = [];

          for (const item of remoteForms) {
            const parsedCreated = item.form.created_time
              ? new Date(item.form.created_time)
              : null;
            const validCreated =
              parsedCreated && !Number.isNaN(parsedCreated.getTime()) ? parsedCreated : null;

            const existing = existingByFormId.get(item.form.id);
            if (!existing) {
              toCreate.push({
                pageId: item.pageId,
                pageName: item.pageName,
                formId: item.form.id,
                formName: item.form.name,
                formCreatedTime: validCreated,
                fieldMapping: {
                  name: "full_name",
                  email: "email",
                  phone: "phone_number",
                  city: "city",
                },
                defaultValues: {
                  source: "Meta Lead Ad",
                },
                erpEnabled: false,
                connectionId,
              });
            } else if (
              existing.formName !== item.form.name ||
              existing.pageName !== item.pageName ||
              (validCreated &&
                existing.formCreatedTime?.getTime() !== validCreated.getTime())
            ) {
              toUpdate.push({
                id: existing.id,
                formName: item.form.name,
                formCreatedTime: validCreated ?? existing.formCreatedTime,
                pageName: item.pageName,
              });
            }
          }

          if (toCreate.length > 0) {
            await prisma.metaFormMapping.createMany({
              data: toCreate,
              skipDuplicates: true,
            });
            newFormsCount = toCreate.length;
          }

          for (const upd of toUpdate) {
            await prisma.metaFormMapping.update({
              where: { id: upd.id },
              data: {
                formName: upd.formName,
                formCreatedTime: upd.formCreatedTime,
                pageName: upd.pageName,
              },
            });
          }
        }
      } catch (err) {
        syncWarning =
          err instanceof Error ? err.message : "Could not auto-sync forms from Meta";
      }
    }

    const mappings = await prisma.metaFormMapping.findMany({
      where: {
        isActive: true,
        ...(sessionConnectionId ? { connectionId: sessionConnectionId } : {}),
      },
      orderBy: [
        { formCreatedTime: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
    });

    return NextResponse.json({
      mappings,
      syncedCount,
      newFormsCount,
      syncWarning,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load form mappings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = saveFormMappingSchema.safeParse(body);
    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => i.message).join(", ");
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const d = parsed.data;
    const sessionConnectionId = await getSessionConnectionId();
    const parsedCreated = d.formCreatedTime ? new Date(d.formCreatedTime) : null;
    const validCreated =
      parsedCreated && !Number.isNaN(parsedCreated.getTime()) ? parsedCreated : null;

    const saved = await prisma.metaFormMapping.upsert({
      where: { formId: d.formId },
      create: {
        pageId: d.pageId,
        pageName: d.pageName ?? null,
        formId: d.formId,
        formName: d.formName ?? null,
        formCreatedTime: validCreated,
        projectName: d.projectName,
        erpSource: d.erpSource,
        erpSourceName: d.erpSourceName,
        erpSourceDescription: d.erpSourceDescription || null,
        erpEnabled: d.erpEnabled,
        fieldMapping: {
          name: "full_name",
          email: "email",
          phone: "phone_number",
          city: "city",
        },
        defaultValues: {
          source: d.erpSource || "Meta Lead Ad",
        },
        connectionId: sessionConnectionId,
      },
      update: {
        projectName: d.projectName,
        erpSource: d.erpSource,
        erpSourceName: d.erpSourceName,
        erpSourceDescription: d.erpSourceDescription || null,
        erpEnabled: d.erpEnabled,
        ...(d.formName ? { formName: d.formName } : {}),
        ...(d.pageName ? { pageName: d.pageName } : {}),
        ...(validCreated ? { formCreatedTime: validCreated } : {}),
      },
    });

    return NextResponse.json({ mapping: saved });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save form mapping";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
