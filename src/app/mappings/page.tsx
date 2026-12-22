"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Webhook,
} from "lucide-react";

interface MetaPageItem {
  id: string;
  name: string;
  category: string | null;
  webhookSubscribed: boolean;
}

interface AdAccountItem {
  id: string;
  account_id: string;
  name: string;
  currency: string;
}

interface CampaignItem {
  id: string;
  name: string;
  effective_status: string;
  objective: string;
}

interface AdSetItem {
  id: string;
  name: string;
  effective_status: string;
}

interface LeadFormItem {
  id: string;
  name: string;
  status: string;
  leads_count?: number;
  questions?: Array<{ id: string; key: string; label: string; type: string }>;
}

interface SavedMapping {
  id: string;
  pageId: string;
  pageName: string | null;
  formId: string;
  formName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adSetId: string | null;
  adSetName: string | null;
  fieldMapping: {
    name?: string;
    email?: string;
    phone?: string;
    city?: string;
    source?: string;
    customFields?: Record<string, string>;
  };
  defaultValues: {
    city?: string;
    source?: string;
  };
  erpEnabled: boolean;
  capiDatasetId: string | null;
  updatedAt: string;
}

interface HealthResponse {
  metaConnected: boolean;
  connections: Array<{
    id: string;
    connectionType: string;
    metaUserId: string;
    metaUserName: string | null;
    healthStatus: string;
    daysRemaining: number | null;
    scopes: string[];
  }>;
}

export default function MappingsPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [pages, setPages] = useState<MetaPageItem[]>([]);
  const [adAccounts, setAdAccounts] = useState<AdAccountItem[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignItem[]>([]);
  const [adSets, setAdSets] = useState<AdSetItem[]>([]);
  const [forms, setForms] = useState<LeadFormItem[]>([]);
  const [savedMappings, setSavedMappings] = useState<SavedMapping[]>([]);

  const [selectedPageId, setSelectedPageId] = useState("");
  const [selectedAdAccountId, setSelectedAdAccountId] = useState("");
  const [selectedCampaignId, setSelectedCampaignId] = useState("");
  const [selectedAdSetId, setSelectedAdSetId] = useState("");
  const [selectedFormId, setSelectedFormId] = useState("");
  const [campaignStatusFilter, setCampaignStatusFilter] = useState<"ACTIVE" | "PAUSED" | "ALL">(
    "ACTIVE"
  );

  // Field mapping state
  const [mapName, setMapName] = useState("full_name");
  const [mapEmail, setMapEmail] = useState("email");
  const [mapPhone, setMapPhone] = useState("phone_number");
  const [mapCity, setMapCity] = useState("city");
  const [mapSource, setMapSource] = useState("");
  const [defaultCity, setDefaultCity] = useState("");
  const [defaultSource, setDefaultSource] = useState("Meta Lead Ad");
  const [capiDatasetId, setCapiDatasetId] = useState("");
  const [erpEnabled, setErpEnabled] = useState(true);
  const [customPairs, setCustomPairs] = useState<Array<{ erpKey: string; metaKey: string }>>([]);

  const [systemToken, setSystemToken] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState(false);

  const discoverMetaAssets = useCallback(async (isAutoAfterLogin = false) => {
    setDiscovering(true);
    setStatusMsg(
      isAutoAfterLogin
        ? "Facebook Login successful! Auto-loading your Pages, Ad Accounts & Lead Forms..."
        : "Fetching Pages and Ad Accounts from Meta Graph API..."
    );
    try {
      const [pRes, aRes] = await Promise.all([
        fetch("/api/meta/pages"),
        fetch("/api/meta/ad-accounts"),
      ]);
      if (pRes.ok) {
        const pJson = (await pRes.json()) as { pages: MetaPageItem[] };
        setPages(pJson.pages);
        if (pJson.pages[0]) {
          setSelectedPageId((prev) => prev || pJson.pages[0].id);
        }
      }
      if (aRes.ok) {
        const aJson = (await aRes.json()) as { adAccounts: AdAccountItem[] };
        setAdAccounts(aJson.adAccounts);
        if (aJson.adAccounts[0]) {
          setSelectedAdAccountId((prev) => prev || aJson.adAccounts[0].id);
        }
      }
      setStatusMsg(
        isAutoAfterLogin
          ? "Facebook connected! Your Pages, Ad Accounts & Forms are ready to assign below."
          : "Discovery refreshed."
      );
    } finally {
      setDiscovering(false);
    }
  }, []);

  const loadBaseData = useCallback(async () => {
    const [hRes, mRes] = await Promise.all([
      fetch("/api/meta/health"),
      fetch("/api/mappings"),
    ]);
    if (hRes.ok) {
      const hJson = (await hRes.json()) as HealthResponse;
      setHealth(hJson);
      if (hJson.metaConnected) {
        const params = new URLSearchParams(window.location.search);
        void discoverMetaAssets(params.get("connected") === "1");
      }
    }
    if (mRes.ok) {
      const mJson = (await mRes.json()) as { mappings: SavedMapping[] };
      setSavedMappings(mJson.mappings);
    }
  }, [discoverMetaAssets]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthErr = params.get("error");
    if (oauthErr) {
      setStatusMsg(`Facebook Login error: ${oauthErr}`);
    }
    void loadBaseData();
  }, [loadBaseData]);

  useEffect(() => {
    if (!selectedPageId) return;
    fetch(`/api/meta/forms?pageId=${encodeURIComponent(selectedPageId)}`)
      .then(async (r) => {
        const json = (await r.json()) as { forms?: LeadFormItem[]; error?: string };
        if (!r.ok) {
          setStatusMsg(
            json.error
              ? `Forms load error: ${json.error} (Try re-connecting Facebook OAuth to grant pages_manage_ads)`
              : "Failed to load leadgen forms."
          );
          setForms([]);
          return;
        }
        const loaded = json.forms ?? [];
        setForms(loaded);
        if (loaded[0]) {
          setSelectedFormId((prev) =>
            loaded.some((f) => f.id === prev) ? prev : loaded[0].id
          );
        }
      })
      .catch(() => {});
  }, [selectedPageId]);

  useEffect(() => {
    if (!selectedAdAccountId) return;
    fetch(
      `/api/meta/campaigns?adAccountId=${encodeURIComponent(selectedAdAccountId)}&status=${campaignStatusFilter}`
    )
      .then((r) => (r.ok ? r.json() : { campaigns: [] }))
      .then((json: { campaigns: CampaignItem[] }) => {
        const list = json.campaigns ?? [];
        setCampaigns(list);
        setSelectedCampaignId((prev) => (list.some((c) => c.id === prev) ? prev : ""));
        setAdSets([]);
        setSelectedAdSetId("");
      })
      .catch(() => {});
  }, [selectedAdAccountId, campaignStatusFilter]);

  useEffect(() => {
    if (!selectedCampaignId) {
      setAdSets([]);
      setSelectedAdSetId("");
      return;
    }
    fetch(
      `/api/meta/adsets?campaignId=${encodeURIComponent(selectedCampaignId)}&status=${campaignStatusFilter}`
    )
      .then((r) => (r.ok ? r.json() : { adSets: [] }))
      .then((json: { adSets: AdSetItem[] }) => {
        const list = json.adSets ?? [];
        setAdSets(list);
        setSelectedAdSetId((prev) => (list.some((a) => a.id === prev) ? prev : ""));
      })
      .catch(() => {});
  }, [selectedCampaignId, campaignStatusFilter]);

  const handleSubscribePage = async (pageId: string) => {
    const res = await fetch(`/api/meta/pages/${pageId}/subscribe`, { method: "POST" });
    const json = (await res.json()) as { ok?: boolean; error?: string };
    if (res.ok && json.ok) {
      setPages((prev) =>
        prev.map((p) => (p.id === pageId ? { ...p, webhookSubscribed: true } : p))
      );
      setStatusMsg(`Subscribed page ${pageId} to leadgen webhook.`);
    } else {
      setStatusMsg(json.error ?? "Failed to subscribe page.");
    }
  };

  const handleSubscribeAllPages = async () => {
    const unsubscribed = pages.filter((p) => !p.webhookSubscribed);
    for (const p of unsubscribed) {
      await handleSubscribePage(p.id);
    }
    if (unsubscribed.length > 0) {
      setStatusMsg(`Subscribed ${unsubscribed.length} page(s) to leadgen webhooks.`);
    }
  };

  const handleSaveSystemToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/meta/connections/system-token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accessToken: systemToken }),
    });
    const json = (await res.json()) as { error?: string };
    if (res.ok) {
      setSystemToken("");
      setStatusMsg("System User Token encrypted (AES-256-GCM) and vaulted.");
      await loadBaseData();
    } else {
      setStatusMsg(json.error ?? "Failed to store token");
    }
  };

  const handleAutoMapAllForms = async () => {
    if (!selectedPageId || forms.length === 0) {
      setStatusMsg("Select a Facebook Page with Leadgen Forms first.");
      return;
    }
    const pageObj = pages.find((p) => p.id === selectedPageId);
    let savedCount = 0;
    for (const formObj of forms) {
      const res = await fetch("/api/mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pageId: selectedPageId,
          pageName: pageObj?.name,
          formId: formObj.id,
          formName: formObj.name,
          adAccountId: selectedAdAccountId || undefined,
          fieldMapping: {
            name: mapName || undefined,
            email: mapEmail || undefined,
            phone: mapPhone || undefined,
            city: mapCity || undefined,
            source: mapSource || undefined,
          },
          defaultValues: {
            city: defaultCity || undefined,
            source: defaultSource || "Meta Lead Ad",
          },
          erpEnabled,
          capiDatasetId: capiDatasetId || null,
        }),
      });
      if (res.ok) savedCount += 1;
    }
    setStatusMsg(`Auto-mapped ${savedCount} of ${forms.length} form(s) for all campaigns on ${pageObj?.name ?? selectedPageId}.`);
    await loadBaseData();
  };

  const handleSaveMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPageId || !selectedFormId) {
      setStatusMsg("Please select both a Facebook Page and a Leadgen Form.");
      return;
    }

    const customFields: Record<string, string> = {};
    for (const pair of customPairs) {
      if (pair.erpKey.trim() && pair.metaKey.trim()) {
        customFields[pair.erpKey.trim()] = pair.metaKey.trim();
      }
    }

    const pageObj = pages.find((p) => p.id === selectedPageId);
    const formObj = forms.find((f) => f.id === selectedFormId);
    const campObj = campaigns.find((c) => c.id === selectedCampaignId);
    const adSetObj = adSets.find((a) => a.id === selectedAdSetId);

    const res = await fetch("/api/mappings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pageId: selectedPageId,
        pageName: pageObj?.name,
        formId: selectedFormId,
        formName: formObj?.name,
        adAccountId: selectedAdAccountId || undefined,
        campaignId: selectedCampaignId || undefined,
        campaignName: campObj?.name,
        adSetId: selectedAdSetId || undefined,
        adSetName: adSetObj?.name,
        fieldMapping: {
          name: mapName || undefined,
          email: mapEmail || undefined,
          phone: mapPhone || undefined,
          city: mapCity || undefined,
          source: mapSource || undefined,
          customFields,
        },
        defaultValues: {
          city: defaultCity || undefined,
          source: defaultSource || "Meta Lead Ad",
        },
        erpEnabled,
        capiDatasetId: capiDatasetId || null,
      }),
    });

    if (res.ok) {
      setStatusMsg(`Saved mapping rule for form ${formObj?.name ?? selectedFormId}`);
      await loadBaseData();
    } else {
      const json = (await res.json()) as { error?: unknown };
      setStatusMsg(`Error saving mapping: ${JSON.stringify(json.error)}`);
    }
  };

  const handleDeleteMapping = async (id: string) => {
    await fetch(`/api/mappings?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    await loadBaseData();
  };

  const activeForm = forms.find((f) => f.id === selectedFormId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-[#2E3133] sm:text-[30px]">
          Connected Apps
        </h1>
        <p className="mt-1 text-sm text-[#666A6E]">
          Manage Meta OAuth Vault, Facebook Page webhook subscriptions, token health, and leadgen field schema mapping.
        </p>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-4 py-2.5 text-sm font-medium text-[#B8660C]">
          {statusMsg}
        </div>
      )}

      {/* Phase 1: OAuth 2.0 & Token Vault */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#D97D16]" />
              <h2 className="text-sm font-semibold text-[#2E3133]">
                Phase 1: Meta OAuth 2.0 &amp; Token Vault (AES-256-GCM)
              </h2>
            </div>
            <a
              href="/api/meta/oauth/login"
              className="inline-flex items-center gap-2 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B8660C]"
            >
              <Link2 className="h-3.5 w-3.5" />
              Connect Meta OAuth
            </a>
          </div>

          <div className="space-y-2">
            {(health?.connections ?? []).length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#E5E0D5] bg-[#F9F8F6] p-4 text-xs text-[#666A6E]">
                No encrypted Meta connections stored yet. Click &ldquo;Connect Meta OAuth&rdquo; or paste a Business Manager System User Token below.
              </div>
            ) : (
              health?.connections.map((conn) => (
                <div
                  key={conn.id}
                  className="flex items-center justify-between rounded-lg border border-[#E5E0D5] bg-[#F9F8F6] p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#2E3133]">
                      {conn.metaUserName ?? conn.metaUserId}{" "}
                      <span className="text-[#666A6E]">({conn.connectionType})</span>
                    </div>
                    <div className="mt-0.5 text-[#666A6E]">
                      Scopes: {conn.scopes.join(", ") || "System User"}
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="inline-flex rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-semibold text-[#2E3133]">
                      {conn.healthStatus}
                    </span>
                    {conn.daysRemaining !== null && (
                      <div className="mt-1 text-[11px] text-[#666A6E]">
                        Expires in {conn.daysRemaining} days
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={(e) => void handleSaveSystemToken(e)} className="flex gap-2 pt-2">
            <input
              type="password"
              value={systemToken}
              onChange={(e) => setSystemToken(e.target.value)}
              placeholder="Optional: Paste never-expiring System User Token..."
              className="flex-1 rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#2E3133]"
            />
            <button
              type="submit"
              className="rounded-lg border border-[#E5E0D5] bg-[#F9F8F6] px-3 py-1.5 text-xs font-medium text-[#2E3133] hover:bg-[#F9F8F6]"
            >
              Vault Token
            </button>
          </form>
        </div>

        {/* Phase 2: Pages & Webhook Subscription */}
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-[#2E3133]" />
              <h2 className="text-sm font-semibold text-[#2E3133]">
                Phase 2: Pages &amp; Leadgen Webhook Subscription
              </h2>
            </div>
            <div className="flex items-center gap-2">
              {pages.some((p) => !p.webhookSubscribed) && (
                <button
                  onClick={() => void handleSubscribeAllPages()}
                  className="rounded-lg bg-[#2E3133] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E2022]"
                >
                  Subscribe All
                </button>
              )}
              <button
                onClick={() => void discoverMetaAssets(false)}
                disabled={discovering}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-[#F9F8F6] px-3 py-1.5 text-xs font-medium text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${discovering ? "animate-spin" : ""}`} />
                {discovering ? "Loading..." : "Fetch Assets"}
              </button>
            </div>
          </div>

          <div className="max-h-56 space-y-2 overflow-y-auto">
            {pages.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#E5E0D5] bg-[#F9F8F6] p-4 text-xs text-[#666A6E]">
                Click &ldquo;Fetch Assets&rdquo; to load Facebook Pages (`/me/accounts`) and Ad Accounts (`/me/adaccounts`).
              </div>
            ) : (
              pages.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg border border-[#E5E0D5] bg-[#F9F8F6] p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#2E3133]">{p.name}</div>
                    <div className="font-mono text-[11px] text-[#666A6E]">Page ID: {p.id}</div>
                  </div>
                  {p.webhookSubscribed ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 font-semibold text-[#2E3133]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Subscribed
                    </span>
                  ) : (
                    <button
                      onClick={() => void handleSubscribePage(p.id)}
                      className="rounded-lg bg-[#2E3133] px-3 py-1 font-medium text-white hover:bg-[#1E2022]"
                    >
                      Subscribe Leadgen
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Phase 2: Discovery & Field Mapper */}
      <form
        onSubmit={(e) => void handleSaveMapping(e)}
        className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#2E3133]">
              Campaign, Form Discovery &amp; ERP Field Mapper
            </h2>
            <p className="mt-0.5 text-xs text-[#666A6E]">
              Campaign selection is optional — mapping a Form automatically captures leads across{" "}
              <strong className="text-[#2E3133]">all campaigns</strong> using that form and tracks each lead&apos;s exact Campaign Name.
            </p>
          </div>
          {selectedPageId && forms.length > 0 && (
            <button
              type="button"
              onClick={() => void handleAutoMapAllForms()}
              className="rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3 py-1.5 text-xs font-semibold text-[#B8660C] hover:bg-[#FDE6C4]"
            >
              Auto-Map All {forms.length} Forms
            </button>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">Facebook Page *</label>
            <select
              value={selectedPageId}
              onChange={(e) => setSelectedPageId(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            >
              <option value="">Select Page...</option>
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">Leadgen Form *</label>
            <select
              value={selectedFormId}
              onChange={(e) => setSelectedFormId(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            >
              <option value="">Select Form...</option>
              {forms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.leads_count ?? 0} leads)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">Ad Account</label>
            <select
              value={selectedAdAccountId}
              onChange={(e) => setSelectedAdAccountId(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            >
              <option value="">Select Ad Account...</option>
              {adAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="block text-xs font-medium text-[#666A6E]">
                Campaign (Optional, {campaigns.length})
              </label>
              <select
                value={campaignStatusFilter}
                onChange={(e) =>
                  setCampaignStatusFilter(e.target.value as "ACTIVE" | "PAUSED" | "ALL")
                }
                aria-label="Filter campaigns by status"
                className="rounded border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.5 text-[11px] font-semibold text-[#2E3133]"
              >
                <option value="ACTIVE">Active Only</option>
                <option value="PAUSED">Paused Only</option>
                <option value="ALL">All Statuses</option>
              </select>
            </div>
            <select
              value={selectedCampaignId}
              onChange={(e) => setSelectedCampaignId(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            >
              <option value="">
                {campaigns.length === 0
                  ? `No ${campaignStatusFilter === "ALL" ? "" : campaignStatusFilter.toLowerCase() + " "}campaigns found`
                  : "Select Campaign..."}
              </option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} [{c.effective_status}]
                </option>
              ))}
            </select>
            {adSets.length > 0 && (
              <select
                value={selectedAdSetId}
                onChange={(e) => setSelectedAdSetId(e.target.value)}
                className="mt-2 w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#2E3133]"
              >
                <option value="">Optional Ad Set...</option>
                {adSets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {activeForm?.questions && activeForm.questions.length > 0 && (
          <div className="rounded-lg border border-[#E5E0D5] bg-[#F9F8F6] p-3">
            <div className="mb-1.5 text-xs font-semibold text-[#2E3133]">
              Detected Meta Form Keys (`field_data` keys):
            </div>
            <div className="flex flex-wrap gap-2">
              {activeForm.questions.map((q) => (
                <span
                  key={q.id}
                  className="rounded border border-[#F0CFA3] bg-white px-2 py-0.5 font-mono text-[11px] text-[#B8660C]"
                >
                  {q.key} ({q.label})
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">Name field_data key</label>
            <input
              value={mapName}
              onChange={(e) => setMapName(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">Email field_data key</label>
            <input
              value={mapEmail}
              onChange={(e) => setMapEmail(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">Phone field_data key</label>
            <input
              value={mapPhone}
              onChange={(e) => setMapPhone(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">City field_data key</label>
            <input
              value={mapCity}
              onChange={(e) => setMapCity(e.target.value)}
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">Default City</label>
            <input
              value={defaultCity}
              onChange={(e) => setDefaultCity(e.target.value)}
              placeholder="e.g. Bengaluru"
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">Source key / Default Source</label>
            <div className="flex gap-2">
              <input
                value={mapSource}
                onChange={(e) => setMapSource(e.target.value)}
                placeholder="Meta key (optional)"
                className="w-1/2 rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-2.5 py-2 text-xs text-[#2E3133]"
              />
              <input
                value={defaultSource}
                onChange={(e) => setDefaultSource(e.target.value)}
                placeholder="Default Source"
                className="w-1/2 rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-2.5 py-2 text-xs text-[#2E3133]"
              />
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#666A6E]">
              CAPI Dataset / Pixel ID (optional override)
            </label>
            <input
              value={capiDatasetId}
              onChange={(e) => setCapiDatasetId(e.target.value)}
              placeholder="Leave blank to use META_CAPI_DATASET_ID"
              className="w-full rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-2 text-xs text-[#2E3133]"
            />
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-xs font-medium text-[#2E3133]">
              <input
                type="checkbox"
                checked={erpEnabled}
                onChange={(e) => setErpEnabled(e.target.checked)}
                className="rounded border-[#C9BC9E] accent-[#D97D16]"
              />
              Enable Parallel ERP Sync for leads from this form
            </label>
          </div>
        </div>

        {/* Custom fields */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#666A6E]">Custom ERP Field Mappings</span>
            <button
              type="button"
              onClick={() => setCustomPairs((p) => [...p, { erpKey: "", metaKey: "" }])}
              className="inline-flex items-center gap-1 rounded border border-[#E5E0D5] bg-[#F9F8F6] px-2 py-1 text-xs text-[#2E3133] hover:bg-[#F9F8F6]"
            >
              <Plus className="h-3 w-3" /> Add Custom Field
            </button>
          </div>
          {customPairs.map((pair, idx) => (
            <div key={idx} className="flex gap-2">
              <input
                value={pair.erpKey}
                onChange={(e) =>
                  setCustomPairs((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, erpKey: e.target.value } : item))
                  )
                }
                placeholder="ERP field key (e.g. budget)"
                className="flex-1 rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#2E3133]"
              />
              <input
                value={pair.metaKey}
                onChange={(e) =>
                  setCustomPairs((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, metaKey: e.target.value } : item))
                  )
                }
                placeholder="Meta field_data key (e.g. what_is_your_budget?)"
                className="flex-1 rounded-lg border border-[#E5E0D5] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#2E3133]"
              />
              <button
                type="button"
                onClick={() => setCustomPairs((prev) => prev.filter((_, i) => i !== idx))}
                className="rounded-lg border border-[#E5E0D5] px-2.5 text-[#E11D48] hover:bg-[#FFF1F2]"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>

        <button
          type="submit"
          className="inline-flex items-center gap-2 rounded-lg bg-[#D97D16] px-4 py-2 text-sm font-semibold text-white hover:bg-[#B8660C]"
        >
          <Save className="h-4 w-4" />
          Save Form Mapping Rule
        </button>
      </form>

      {/* Saved Mappings */}
      <div className="rounded-xl border border-[#E5E0D5] bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-sm font-semibold text-[#2E3133]">Saved Form Mapping Rules</h2>
        <div className="space-y-2">
          {savedMappings.length === 0 ? (
            <div className="text-xs text-[#666A6E]">No form mappings saved yet.</div>
          ) : (
            savedMappings.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5E0D5] bg-[#F9F8F6] p-3 text-xs"
              >
                <div>
                  <div className="font-semibold text-[#2E3133]">
                    {m.formName ?? m.formId}{" "}
                    <span className="text-[#666A6E]">({m.pageName ?? m.pageId})</span>
                  </div>
                  <div className="mt-0.5 text-[#666A6E]">
                    ERP Sync: {m.erpEnabled ? "Enabled" : "Disabled"} | CAPI Dataset:{" "}
                    {m.capiDatasetId ?? "Default"}
                  </div>
                </div>
                <button
                  onClick={() => void handleDeleteMapping(m.id)}
                  className="rounded border border-[#FECDD3] bg-[#FFF1F2] px-2.5 py-1 text-[#E11D48] hover:bg-rose-100"
                >
                  Delete
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
