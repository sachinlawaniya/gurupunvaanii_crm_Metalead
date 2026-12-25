"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Edit3,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Webhook,
  X,
} from "lucide-react";
import {
  EmptyState,
  KpiGridSkeleton,
  PageHeader,
  SectionCard,
  TableSkeleton,
} from "@/components/leadflow/ui";
import { HorizontalScrollTable } from "@/components/leadflow/HorizontalScrollTable";
import { clearClientCache, readClientCache, writeClientCache } from "@/lib/client-cache";

interface ProviderRow {
  id: string;
  providerKey: string;
  displayName: string;
  defaultProject: string | null;
  erpSource: string;
  erpSourceName: string | null;
  erpSourceDescription: string;
  autoPushErp: boolean;
  isActive: boolean;
  stats: {
    total: number;
    erpSynced: number;
    erpFailed: number;
  };
}

interface ProviderWebhookLog {
  id: string;
  eventType: string;
  leadgenId: string | null;
  pageId: string | null;
  signatureValid: boolean;
  status: string;
  httpStatus: number;
  latencyMs: number | null;
  rawPayload: unknown;
  errorMessage: string | null;
  receivedAt: string;
}

interface ProvidersApiResponse {
  providers: ProviderRow[];
  projects: Array<{ id: string; name: string }>;
  recentLogs: ProviderWebhookLog[];
  webhookKeyRequired: boolean;
  webhookKeyConfigured: boolean;
  webhookSecretPreview: string | null;
}

export default function ProvidersWebhookPage() {
  const [data, setData] = useState<ProvidersApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [sampleTab, setSampleTab] = useState<"kenyt" | "strategicerp" | "channel_partner">(
    "strategicerp"
  );
  const [copied, setCopied] = useState(false);
  const [originUrl, setOriginUrl] = useState("https://leadflow.gurupunvaanii.in");

  // Add new provider form
  const [newName, setNewName] = useState("");
  const [newProject, setNewProject] = useState("");
  const [newErpSource, setNewErpSource] = useState("Digital Marketing");
  const [newErpSourceName, setNewErpSourceName] = useState("");
  const [newErpDesc, setNewErpDesc] = useState("");
  const [adding, setAdding] = useState(false);

  // Edit provider inline
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    displayName: string;
    defaultProject: string;
    erpSource: string;
    erpSourceName: string;
    erpSourceDescription: string;
    autoPushErp: boolean;
    isActive: boolean;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Test simulator
  const [testProvider, setTestProvider] = useState("strategicerp");
  const [testMobile, setTestMobile] = useState("9876543210");
  const [testName, setTestName] = useState("Test Lead");
  const [testProject, setTestProject] = useState("Guru Punvaanii EKA");
  const [testComments, setTestComments] = useState("Interested in 3BHK");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOriginUrl(window.location.origin);
    }
  }, []);

  const showNotice = (text: string, type: "ok" | "err" = "ok") => {
    setNotice({ text, type });
  };

  const loadData = useCallback(async (forceRefresh = false) => {
    const cacheKey = "providers:all";
    if (!forceRefresh) {
      const cached = readClientCache<ProvidersApiResponse>(cacheKey, 60_000);
      if (cached) {
        setData(cached);
        setLoading(false);
      }
    }
    setRefreshing(true);
    try {
      const res = await fetch("/api/providers");
      const json = (await res.json()) as ProvidersApiResponse & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to load providers");
      writeClientCache(cacheKey, json);
      setData(json);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Failed to load providers", "err");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const webhookUrl = `${originUrl}/api/webhooks/providers`;

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showNotice("Could not copy URL — copy manually.", "err");
    }
  };

  const handleToggleWebhookKey = async () => {
    if (!data) return;
    setBusyId("toggle_key");
    try {
      const res = await fetch("/api/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle_webhook_key",
          requireKey: !data.webhookKeyRequired,
        }),
      });
      if (!res.ok) throw new Error("Failed to toggle key protection");
      clearClientCache("providers:");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Toggle failed", "err");
    } finally {
      setBusyId(null);
    }
  };

  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || adding) return;
    setAdding(true);
    try {
      const res = await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: newName.trim(),
          defaultProject: newProject || null,
          erpSource: newErpSource.trim() || "Digital Marketing",
          erpSourceName: newErpSourceName.trim() || newName.trim(),
          erpSourceDescription: newErpDesc.trim(),
          autoPushErp: false,
          isActive: true,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to add provider");
      showNotice(`Provider "${newName.trim()}" added.`, "ok");
      setNewName("");
      setNewProject("");
      setNewErpSource("Digital Marketing");
      setNewErpSourceName("");
      setNewErpDesc("");
      clearClientCache("providers:");
      clearClientCache("leads:");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Add provider failed", "err");
    } finally {
      setAdding(false);
    }
  };

  const startEdit = (row: ProviderRow) => {
    setEditingId(row.id);
    setEditDraft({
      displayName: row.displayName,
      defaultProject: row.defaultProject ?? "",
      erpSource: row.erpSource,
      erpSourceName: row.erpSourceName ?? "",
      erpSourceDescription: row.erpSourceDescription,
      autoPushErp: row.autoPushErp,
      isActive: row.isActive,
    });
  };

  const saveEdit = async (row: ProviderRow) => {
    if (!editDraft) return;
    setBusyId(row.id);
    try {
      const res = await fetch("/api/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_provider",
          id: row.id,
          displayName: editDraft.displayName.trim() || row.displayName,
          defaultProject: editDraft.defaultProject || null,
          erpSource: editDraft.erpSource.trim() || "Digital Marketing",
          erpSourceName: editDraft.erpSourceName.trim() || row.displayName,
          erpSourceDescription: editDraft.erpSourceDescription.trim(),
          autoPushErp: editDraft.autoPushErp,
          isActive: editDraft.isActive,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Update failed");
      showNotice(`Updated settings for ${row.displayName}.`, "ok");
      setEditingId(null);
      setEditDraft(null);
      clearClientCache("providers:");
      clearClientCache("leads:");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Update failed", "err");
    } finally {
      setBusyId(null);
    }
  };

  const quickToggleFlag = async (
    row: ProviderRow,
    field: "isActive" | "autoPushErp",
    nextVal: boolean
  ) => {
    setBusyId(row.id);
    try {
      const res = await fetch("/api/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_provider",
          id: row.id,
          [field]: nextVal,
        }),
      });
      if (!res.ok) throw new Error("Toggle failed");
      clearClientCache("providers:");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Update failed", "err");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (row: ProviderRow) => {
    if (!window.confirm(`Delete provider config for "${row.displayName}"?`)) return;
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/providers?id=${encodeURIComponent(row.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Delete failed");
      clearClientCache("providers:");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Delete failed", "err");
    } finally {
      setBusyId(null);
    }
  };

  const handleRunTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch("/api/webhooks/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: testProvider,
          mobile: testMobile,
          name: testName,
          project_name: testProject,
          comments: testComments,
        }),
      });
      const json = await res.json();
      setTestResult(`HTTP ${res.status}: ${JSON.stringify(json, null, 2)}`);
      clearClientCache("providers:");
      clearClientCache("leads:");
      await loadData(true);
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : "Test failed");
    } finally {
      setTesting(false);
    }
  };

  const providers = data?.providers ?? [];
  const totalLeads = providers.reduce((s, p) => s + p.stats.total, 0);
  const totalSynced = providers.reduce((s, p) => s + p.stats.erpSynced, 0);
  const activeCount = providers.filter((p) => p.isActive).length;

  const samplePayloads: Record<"kenyt" | "strategicerp" | "channel_partner", string> = {
    kenyt: JSON.stringify(
      {
        provider: "kenyt",
        name: "Rohan Sharma",
        mobile: "9876543210",
        email: "rohan@example.com",
        project_name: "Guru Punvaanii EKA",
        city: "Bengaluru",
        comments: "Looking for 3BHK brochure & site visit",
        chat_id: "kny_89421",
      },
      null,
      2
    ),
    strategicerp: JSON.stringify(
      {
        provider: "strategicerp",
        customer_name: "Anita Verma",
        customer_number: "9845012345",
        project_name: "Guru Punvaanii Eureka",
        agent_name: "Sachin",
        source: "Digital Marketing",
        "source_name": "",
        source_description: "",
        status: "",
        createdAt_time: "2026-12-25 16:30:00",
      },
      null,
      2
    ),
    channel_partner: JSON.stringify(
      {
        provider: "channel_partner",
        partner_name: "ABC Realty",
        name: "Vikram Nair",
        mobile: "9900112233",
        email: "vikram@example.com",
        project_name: "Guru Punvaanii Ernika",
        comments: "CP walk-in referral for Sunday",
        external_id: "cp_5512",
      },
      null,
      2
    ),
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Unified Provider Webhooks (Kenyt, MCube & Partners)"
        subtitle="Share ONE single webhook URL with every provider — each provider identifies itself via the 'provider' field and routes cleanly in LeadFlow."
        actions={
          <>
            <Link
              href="/lead-dashboard?platform=PROVIDERS"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3.5 py-2 text-xs font-semibold text-[#B8660C] hover:bg-[#FDE6C4]"
            >
              View All Provider Leads
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadData(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </>
        }
      />

      {notice && (
        <div
          className={`flex items-start justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.type === "err"
              ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
              : "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === "err" ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      {loading && !data ? (
        <KpiGridSkeleton count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
              Configured Providers
            </div>
            <div className="mt-2 text-3xl font-bold text-[#2E3133] tabular-nums">
              {providers.length}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">{activeCount} Active accepting hits</div>
          </div>

          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
              Provider Leads Received
            </div>
            <div className="mt-2 text-3xl font-bold text-[#D97D16] tabular-nums">
              {totalLeads}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">Excluded from Meta CAPI safely</div>
          </div>

          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
              Pushed to StrategicERP
            </div>
            <div className="mt-2 text-3xl font-bold text-[#059669] tabular-nums">
              {totalSynced}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">Auto-ERP toggle per provider</div>
          </div>

          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
              Recent Webhook Hits
            </div>
            <div className="mt-2 text-3xl font-bold text-[#2E3133] tabular-nums">
              {data?.recentLogs.length ?? 0}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">JSON / Form / GET supported</div>
          </div>
        </div>
      )}

      {/* Shareable Single Webhook Card */}
      <SectionCard
        title="Single Webhook URL to Share (All Providers)"
        subtitle="Share this same endpoint with Kenyt, MCube, Channel Partners, or any vendor — they just pass their name in the 'provider' field."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] p-3.5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <Webhook className="h-5 w-5 shrink-0 text-[#D97D16]" />
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#B8660C]">
                  POST or GET Endpoint (JSON / Form-UrlEncoded / Query Params)
                </div>
                <div className="truncate font-mono text-sm font-bold text-[#2E3133]">
                  {webhookUrl}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void copyUrl()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B8660C]"
              >
                <Copy className="h-3.5 w-3.5" />
                {copied ? "Copied!" : "Copy URL"}
              </button>
              <button
                type="button"
                disabled={busyId === "toggle_key"}
                onClick={() => void handleToggleWebhookKey()}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold ${
                  data?.webhookKeyRequired
                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                    : "border-[#E5E0D5] bg-white text-[#666A6E]"
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                {data?.webhookKeyRequired ? "Key Guard: ON" : "Key Guard: OFF (Open)"}
              </button>
            </div>
          </div>

          {data?.webhookKeyRequired && (
            <div className="rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3.5 py-2 text-xs text-[#2E3133]">
              Key Guard ON hai — vendors ko{" "}
              <code className="font-mono font-bold">?key=...</code> ya{" "}
              <code className="font-mono font-bold">X-Webhook-Secret</code> header bhejna
              hoga ({data.webhookSecretPreview ?? "Set ERP_RETURN_WEBHOOK_SECRET in .env"}).
            </div>
          )}

          {/* Sample Payloads Tabs */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#666A6E]">Payload Samples:</span>
              {(["strategicerp", "kenyt", "channel_partner"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSampleTab(k)}
                  className={`rounded-lg border px-3 py-1 text-xs font-semibold ${
                    sampleTab === k
                      ? "border-[#D97D16] bg-[#FFF5E8] text-[#B8660C]"
                      : "border-[#E5E0D5] bg-white text-[#666A6E]"
                  }`}
                >
                  {k === "strategicerp"
                    ? "StrategicERP (Optional Fields)"
                    : k === "kenyt"
                      ? "Kenyt (Chatbot)"
                      : "Channel Partner"}
                </button>
              ))}
            </div>
            <pre className="overflow-x-auto rounded-xl border border-[#E5E0D5] bg-[#2E3133] p-3.5 font-mono text-xs text-[#F9F8F6]">
              {samplePayloads[sampleTab]}
            </pre>
            <p className="text-[11px] text-[#666A6E]">
              <strong>Zero Mandatory Fields &amp; Smart Source Routing:</strong> All fields (
              <code>provider</code>, <code>customer_name</code>, <code>customer_number</code>,{" "}
              <code>source</code>, <code>Source Name</code>, <code>source_description</code>,{" "}
              <code>status</code>, <code>createdAt_time</code>, or custom fields) are optional. If{" "}
              <code>source = &quot;Digital Marketing&quot;</code>, it matches existing leads by{" "}
              <strong>Mobile + Project Name</strong> and <strong>updates only</strong> (never
              creates a duplicate). If <code>source = &quot;mcube&quot;</code> (or any other
              source), it updates if already present by Mobile + Project, otherwise creates a new
              lead.
            </p>
          </div>
        </div>
      </SectionCard>

      {/* Provider Rules Table + Add New */}
      <SectionCard
        title="Provider Rules & Routing Configuration"
        subtitle="Handle Kenyt, MCube, Channel Partner, or any newly auto-discovered provider separately. CAPI is always SKIPPED for external providers."
      >
        <form
          onSubmit={(e) => void handleAddProvider(e)}
          className="mb-5 grid grid-cols-1 gap-2.5 rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-3.5 md:grid-cols-2 xl:grid-cols-5"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Provider Name (e.g. MagicBricks)"
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs text-[#2E3133]"
          />
          <select
            aria-label="Default project"
            value={newProject}
            onChange={(e) => setNewProject(e.target.value)}
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs text-[#2E3133]"
          >
            <option value="">Default Project (Optional)</option>
            {(data?.projects ?? []).map((p) => (
              <option key={p.id} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newErpSource}
            onChange={(e) => setNewErpSource(e.target.value)}
            placeholder="ERP Source (Digital Marketing)"
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs text-[#2E3133]"
          />
          <input
            type="text"
            value={newErpSourceName}
            onChange={(e) => setNewErpSourceName(e.target.value)}
            placeholder="ERP Source Name"
            className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs text-[#2E3133]"
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={newErpDesc}
              onChange={(e) => setNewErpDesc(e.target.value)}
              placeholder="ERP Source Desc"
              className="min-w-0 flex-1 rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs text-[#2E3133]"
            />
            <button
              type="submit"
              disabled={adding || !newName.trim()}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#D97D16] px-3 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </div>
        </form>

        {loading && !data ? (
          <TableSkeleton rows={4} cols={7} />
        ) : providers.length === 0 ? (
          <EmptyState
            title="No providers configured"
            description="Add a provider above or send a test webhook payload."
          />
        ) : (
          <HorizontalScrollTable watchKey={providers.length}>
            <table className="w-full min-w-[1020px] text-left text-xs">
              <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase text-[#666A6E]">
                <tr>
                  <th className="px-3 py-2.5">Provider &amp; Key</th>
                  <th className="px-3 py-2.5">Default Project</th>
                  <th className="px-3 py-2.5">ERP Source / Source Name</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Auto-Push ERP</th>
                  <th className="px-3 py-2.5 text-right">Leads</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E0D5]">
                {providers.map((row) => {
                  const isEditing = editingId === row.id && editDraft !== null;
                  return (
                    <tr key={row.id} className="hover:bg-[#FAF8F3]">
                      <td className="px-3 py-2.5">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editDraft.displayName}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, displayName: e.target.value })
                            }
                            className="w-full rounded border border-[#E5E0D5] bg-white px-2 py-1 text-xs"
                          />
                        ) : (
                          <>
                            <div className="font-bold text-[#2E3133]">{row.displayName}</div>
                            <div className="font-mono text-[10.5px] text-[#666A6E]">
                              provider: &ldquo;{row.providerKey}&rdquo;
                            </div>
                          </>
                        )}
                      </td>

                      <td className="px-3 py-2.5">
                        {isEditing ? (
                          <select
                            value={editDraft.defaultProject}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, defaultProject: e.target.value })
                            }
                            className="w-full rounded border border-[#E5E0D5] bg-white px-2 py-1 text-xs"
                          >
                            <option value="">Use payload project</option>
                            {(data?.projects ?? []).map((p) => (
                              <option key={p.id} value={p.name}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-[#2E3133]">
                            {row.defaultProject || "From payload"}
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-2.5">
                        {isEditing ? (
                          <div className="space-y-1">
                            <input
                              type="text"
                              value={editDraft.erpSource}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, erpSource: e.target.value })
                              }
                              placeholder="ERP Source"
                              className="w-full rounded border border-[#E5E0D5] bg-white px-2 py-1 text-xs"
                            />
                            <input
                              type="text"
                              value={editDraft.erpSourceName}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, erpSourceName: e.target.value })
                              }
                              placeholder="ERP Source Name"
                              className="w-full rounded border border-[#E5E0D5] bg-white px-2 py-1 font-mono text-xs"
                            />
                            <input
                              type="text"
                              value={editDraft.erpSourceDescription}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  erpSourceDescription: e.target.value,
                                })
                              }
                              placeholder="Description"
                              className="w-full rounded border border-[#E5E0D5] bg-white px-2 py-1 font-mono text-xs"
                            />
                          </div>
                        ) : (
                          <>
                            <div className="font-semibold text-[#2E3133]">{row.erpSource}</div>
                            <div className="font-mono text-[11px] text-[#666A6E]">
                              {row.erpSourceName || "—"}
                            </div>
                          </>
                        )}
                      </td>

                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() => void quickToggleFlag(row, "isActive", !row.isActive)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            row.isActive
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                              : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]"
                          }`}
                        >
                          {row.isActive ? "Active" : "Paused"}
                        </button>
                      </td>

                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() =>
                            void quickToggleFlag(row, "autoPushErp", !row.autoPushErp)
                          }
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            row.autoPushErp
                              ? "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                              : "border-[#E5E0D5] bg-white text-[#666A6E]"
                          }`}
                        >
                          {row.autoPushErp ? "Auto-ERP ON" : "Manual Review"}
                        </button>
                      </td>

                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <Link
                          href={`/lead-dashboard?platform=${encodeURIComponent(
                            `PROVIDER:${row.providerKey}`
                          )}`}
                          className="font-bold text-[#D97D16] hover:underline"
                        >
                          {row.stats.total} leads →
                        </Link>
                        {row.stats.erpSynced > 0 && (
                          <div className="text-[10.5px] text-[#059669]">
                            {row.stats.erpSynced} ERP synced
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-2.5 text-right">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyId === row.id}
                              onClick={() => void saveEdit(row)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#D97D16] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#B8660C]"
                            >
                              <Save className="h-3 w-3" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setEditDraft(null);
                              }}
                              className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1 text-xs font-semibold text-[#666A6E]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => startEdit(row)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1 text-xs font-semibold text-[#2E3133] hover:bg-[#FAF8F3]"
                            >
                              <Edit3 className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busyId === row.id}
                              onClick={() => void handleDelete(row)}
                              aria-label={`Delete ${row.displayName}`}
                              className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-1.5 text-[#E11D48] hover:bg-rose-100"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </HorizontalScrollTable>
        )}
      </SectionCard>

      {/* Test Simulator & Live Webhook Logs */}
      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title="Test Provider Webhook"
          subtitle="Simulate a live incoming hit from Kenyt, MCube, Channel Partner, or any new provider."
        >
          <form onSubmit={(e) => void handleRunTest(e)} className="space-y-3 text-xs">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold text-[#2E3133]">Provider (Optional)</label>
                <input
                  type="text"
                  value={testProvider}
                  onChange={(e) => setTestProvider(e.target.value)}
                  placeholder="strategicerp / kenyt / mcube / channel_partner"
                  className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#2E3133]">Mobile (Optional)</label>
                <input
                  type="text"
                  value={testMobile}
                  onChange={(e) => setTestMobile(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#2E3133]">Customer Name</label>
                <input
                  type="text"
                  value={testName}
                  onChange={(e) => setTestName(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-[#2E3133]">Project Name</label>
                <select
                  value={testProject}
                  onChange={(e) => setTestProject(e.target.value)}
                  className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs"
                >
                  {(data?.projects ?? []).map((p) => (
                    <option key={p.id} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-[#2E3133]">Comments / Notes</label>
              <input
                type="text"
                value={testComments}
                onChange={(e) => setTestComments(e.target.value)}
                className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={testing}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {testing ? "Sending..." : "Send Test Provider Hit"}
            </button>

            {testResult && (
              <pre className="max-h-48 overflow-auto rounded-lg border border-[#E5E0D5] bg-[#2E3133] p-3 font-mono text-[11px] text-[#F9F8F6]">
                {testResult}
              </pre>
            )}
          </form>
        </SectionCard>

        <SectionCard
          title="Recent Incoming Provider Payloads"
          subtitle="Live audit of payloads received on /api/webhooks/providers."
        >
          {(data?.recentLogs ?? []).length === 0 ? (
            <EmptyState
              title="No provider hits recorded yet"
              description="Send a test hit on the left or share the URL with Kenyt, MCube, or Channel Partners."
            />
          ) : (
            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {(data?.recentLogs ?? []).map((log) => (
                <div
                  key={log.id}
                  className="rounded-xl border border-[#E5E0D5] bg-[#FAF8F3] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          log.httpStatus === 200
                            ? "bg-[#ECFDF5] text-[#059669]"
                            : "bg-[#FFF1F2] text-[#E11D48]"
                        }`}
                      >
                        HTTP {log.httpStatus}
                      </span>
                      <span className="font-bold text-[#2E3133]">
                        {log.pageId ? log.pageId.toUpperCase() : log.eventType}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-[#666A6E]">
                      <span>
                        {new Date(log.receivedAt).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedLogId(expandedLogId === log.id ? null : log.id)
                        }
                        className="font-semibold text-[#D97D16] hover:underline"
                      >
                        {expandedLogId === log.id ? "Hide JSON" : "View JSON"}
                      </button>
                    </div>
                  </div>
                  {log.errorMessage && (
                    <div className="mt-1 text-[11px] text-[#E11D48]">{log.errorMessage}</div>
                  )}
                  {expandedLogId === log.id && (
                    <pre className="mt-2 max-h-40 overflow-auto rounded border border-[#E5E0D5] bg-white p-2 font-mono text-[10.5px] text-[#2E3133]">
                      {JSON.stringify(log.rawPayload, null, 2)}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
