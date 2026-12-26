"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Copy,
  Database,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  Webhook,
} from "lucide-react";
import {
  EmptyState,
  formatLeadStageLabel,
  LEAD_STAGE_LIST,
  LEAD_STAGE_META_MAP,
  LeadStageValue,
  LeadStatusBadge,
  LeadStatusValue,
  PageHeader,
  resolveDisplayLeadStage,
  SectionCard,
  stageToMacroStatus,
  SyncStatusBadge,
  SyncStatusValue,
  TableSkeleton,
} from "@/components/leadflow/ui";
import { HorizontalScrollTable } from "@/components/leadflow/HorizontalScrollTable";

type TabId = "leads" | "rules" | "webhook" | "incoming";

function pickLogStr(obj: unknown, keys: string[]): string | null {
  if (!obj || typeof obj !== "object") return null;
  const rec = obj as Record<string, unknown>;
  for (const k of keys) {
    const val = rec[k];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
    if (typeof val === "number") return String(val);
  }
  return null;
}

function extractErpLogFields(rawPayload: unknown) {
  const rec = rawPayload && typeof rawPayload === "object" ? (rawPayload as Record<string, unknown>) : null;
  const reqMeta =
    rec?._request && typeof rec._request === "object"
      ? (rec._request as Record<string, unknown>)
      : null;
  const authMode =
    typeof reqMeta?.authMode === "string"
      ? reqMeta.authMode
      : rec && "key" in rec
        ? "Key Verified"
        : "No Key";

  return {
    name: pickLogStr(rawPayload, ["name", "clientname", "client_name", "lead_name", "full_name"]),
    mobile: pickLogStr(rawPayload, ["mobile", "mobile_no", "mobilenumber", "phone", "phone_number"]),
    projectName: pickLogStr(rawPayload, ["project_name", "projectName", "projectname", "project"]),
    sourceName: pickLogStr(rawPayload, ["source_name", "erp_source_name", "sourcename", "campaign", "campaign_name"]),
    status: pickLogStr(rawPayload, ["status", "erp_status", "erpStatus", "lead_status", "stage"]),
    analysisParameter: pickLogStr(rawPayload, ["analysis_parameter", "analysisParameter", "parameter"]),
    authMode,
  };
}

type ErpRuleType = "STATUS" | "ANALYSIS_PARAMETER";

interface ErpStatusRule {
  id: string;
  erpStatus: string;
  ruleType: ErpRuleType;
  checkAnalysisParam: boolean;
  crmStage: LeadStatusValue;
  leadStage?: LeadStageValue | null;
  metaQualify: boolean;
  projectQualify: boolean;
  isJunk: boolean;
  sendToCapi: boolean;
  capiEventName: string;
  description: string | null;
  isActive: boolean;
}

interface CapiLeadRow {
  id: string;
  leadgenId: string;
  name: string | null;
  phone: string | null;
  phone10Digit: string | null;
  email: string | null;
  campaignName: string | null;
  platform: string | null;
  status: LeadStatusValue;
  leadStage?: string | null;
  erpLeadId: string | null;
  erpStatus: string | null;
  erpLeadStage: string | null;
  erpAnalysisParam: string | null;
  erpProjectName: string | null;
  erpStatusUpdatedAt: string | null;
  erpVerificationStatus: string | null;
  erpVerificationNotes: string | null;
  capiSyncStatus: SyncStatusValue;
  capiInDlq: boolean;
  capiLastError: string | null;
  capiSyncedAt: string | null;
  capiEventsSent: number;
  mappedProjectName: string | null;
  mappedFormName: string | null;
  ruleMatched: {
    erpStatus: string;
    crmStage: LeadStatusValue;
    leadStage?: LeadStageValue;
    sendToCapi: boolean;
    capiEventName: string;
  } | null;
  metaCreatedTime: string | null;
  createdAt: string;
}

interface ErpWebhookLog {
  id: string;
  eventType: string;
  leadgenId: string | null;
  signatureValid: boolean;
  status: string;
  httpStatus: number;
  latencyMs: number | null;
  errorMessage: string | null;
  rawPayload: unknown;
  receivedAt: string;
}

interface DashboardResponse {
  summary: {
    erpUpdatedCount: number;
    verifiedCount: number;
    capiSyncedCount: number;
    capiFailedCount: number;
    activeCapiRulesCount: number;
    unmatchedWebhookCount: number;
    capiAutoPushPaused: boolean;
    erpWebhookRequireKey: boolean;
  };
  leads: CapiLeadRow[];
  rules: ErpStatusRule[];
  recentErpWebhooks: ErpWebhookLog[];
}

export default function CapiFeedbackDashboardPage() {
  const [activeTab, setActiveTab] = useState<TabId>("leads");
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [search, setSearch] = useState("");
  const [onlyErpUpdated, setOnlyErpUpdated] = useState(false);
  const [verificationFilter, setVerificationFilter] = useState("");
  const [capiFilter, setCapiFilter] = useState("");
  const [busyLeadId, setBusyLeadId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ruleSection, setRuleSection] = useState<ErpRuleType>("STATUS");
  const [ruleFilter, setRuleFilter] = useState<
    "ALL" | "META_QUALIFY" | "PROJECT_QUALIFY" | "JUNK" | "CAPI_ON" | "CAPI_OFF"
  >("ALL");
  const [incomingFilter, setIncomingFilter] = useState<"ALL" | "PROCESSED" | "FAILED" | "REJECTED">("ALL");
  const [incomingSearch, setIncomingSearch] = useState("");
  const [expandedPayloadId, setExpandedPayloadId] = useState<string | null>(null);

  // Rule drafts
  const [ruleDrafts, setRuleDrafts] = useState<Record<string, ErpStatusRule>>({});
  const [savingRuleId, setSavingRuleId] = useState<string | null>(null);
  const [savingAllRules, setSavingAllRules] = useState(false);
  const [confirmDeleteRule, setConfirmDeleteRule] = useState<ErpStatusRule | null>(null);
  const [deletingRule, setDeletingRule] = useState(false);
  const [newRuleStatus, setNewRuleStatus] = useState("");
  const [newRuleType, setNewRuleType] = useState<ErpRuleType>("ANALYSIS_PARAMETER");
  const [newRuleCheckParam, setNewRuleCheckParam] = useState(false);
  const [newRuleStage, setNewRuleStage] = useState<LeadStageValue>("PROJECT_QUALIFIED");
  const [newRuleMetaQualify, setNewRuleMetaQualify] = useState(false);
  const [newRuleProjectQualify, setNewRuleProjectQualify] = useState(true);
  const [newRuleIsJunk, setNewRuleIsJunk] = useState(false);
  const [newRuleCapi, setNewRuleCapi] = useState(true);
  const [newRuleEvent, setNewRuleEvent] = useState("QualifiedLead");
  const [newRuleDesc, setNewRuleDesc] = useState("");
  const [creatingRule, setCreatingRule] = useState(false);

  // Webhook simulator
  const [simSecret, setSimSecret] = useState("");
  const [simName, setSimName] = useState("");
  const [simProject, setSimProject] = useState("");
  const [simSourceName, setSimSourceName] = useState("");
  const [simMobile, setSimMobile] = useState("");
  const [simLeadStage, setSimLeadStage] = useState("Site Visit Scheduled");
  const [simStatus, setSimStatus] = useState("Site Visited");
  const [simRunning, setSimRunning] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [togglingKeyMode, setTogglingKeyMode] = useState(false);
  const [simOutput, setSimOutput] = useState<string | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const showToast = (text: string, type: "ok" | "err" = "ok") => {
    setNotice({ text, type });
    setTimeout(() => setNotice(null), 5000);
  };

  const loadDashboard = useCallback(async () => {
    setRefreshing(true);
    try {
      const params = new URLSearchParams();
      if (search) params.set("search", search);
      if (onlyErpUpdated) params.set("onlyErpUpdated", "true");
      if (verificationFilter) params.set("verification", verificationFilter);
      if (capiFilter) params.set("capiStatus", capiFilter);

      const res = await fetch(`/api/capi-dashboard?${params.toString()}`);
      if (!res.ok) throw new Error(`Failed to load CAPI dashboard (${res.status}). If running locally after updates, restart npm run dev.`);
      const json = (await res.json()) as DashboardResponse;
      const normalizedRules = json.rules.map((r) => ({
        ...r,
        ruleType: (r.ruleType === "STATUS" ? "STATUS" : "ANALYSIS_PARAMETER") as ErpRuleType,
        checkAnalysisParam: Boolean(r.checkAnalysisParam),
        metaQualify: Boolean(r.metaQualify),
        projectQualify: Boolean(r.projectQualify),
        isJunk: Boolean(r.isJunk),
      }));
      setData({ ...json, rules: normalizedRules });
      setLoadError(null);

      const draftMap: Record<string, ErpStatusRule> = {};
      for (const r of normalizedRules) {
        draftMap[r.id] = { ...r };
      }
      setRuleDrafts(draftMap);
      window.dispatchEvent(new CustomEvent("leadflow:updated"));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load data";
      setLoadError(msg);
      showToast(msg, "err");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [search, onlyErpUpdated, verificationFilter, capiFilter]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleRetryCapi = async (leadId: string) => {
    if (busyLeadId) return;
    setBusyLeadId(leadId);
    try {
      const res = await fetch(`/api/leads/${leadId}/resync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: "CAPI", force: false }),
      });
      const json = (await res.json()) as { queued?: string[]; errors?: string[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "CAPI sync failed");
      if (json.errors?.length) {
        showToast(json.errors.join("; "), "err");
      } else {
        showToast(`Meta CAPI sync: ${(json.queued ?? []).join(", ") || "completed"}`);
      }
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "CAPI sync failed", "err");
    } finally {
      setBusyLeadId(null);
    }
  };

  const handleManualStageChange = async (leadId: string, nextStage: LeadStageValue) => {
    if (busyLeadId) return;
    setBusyLeadId(leadId);
    try {
      const res = await fetch(`/api/leads/${leadId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: stageToMacroStatus(nextStage),
          leadStage: nextStage,
          sendToCapi: false,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to update stage");
      showToast(
        `Stage manually set to ${formatLeadStageLabel(nextStage)} (CAPI not sent yet — click Send CAPI when ready).`
      );
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update stage", "err");
    } finally {
      setBusyLeadId(null);
    }
  };

  const handleToggleCapiPause = async (nextPaused: boolean) => {
    if (togglingPause) return;
    setTogglingPause(true);
    try {
      const res = await fetch("/api/capi-dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ capiAutoPushPaused: nextPaused }),
      });
      if (!res.ok) throw new Error("Failed to toggle CAPI auto-push");
      showToast(
        nextPaused
          ? "Meta CAPI Auto-Push PAUSED. Leads will wait for manual review & approval."
          : "Meta CAPI Auto-Push RESUMED for qualified leads."
      );
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Toggle failed", "err");
    } finally {
      setTogglingPause(false);
    }
  };

  const handleToggleKeyRequired = async (nextRequired: boolean) => {
    if (togglingKeyMode) return;
    setTogglingKeyMode(true);
    try {
      const res = await fetch("/api/capi-dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ erpWebhookRequireKey: nextRequired }),
      });
      if (!res.ok) throw new Error("Failed to toggle webhook key mode");
      showToast(
        nextRequired
          ? "Strict Webhook Key ENABLED. Requests without valid secret key will get 401."
          : "Open / Dual Mode ENABLED. Webhook accepts requests both with and without secret key."
      );
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Toggle failed", "err");
    } finally {
      setTogglingKeyMode(false);
    }
  };

  const updateRuleDraft = (id: string, patch: Partial<ErpStatusRule>) => {
    setRuleDrafts((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch },
    }));
  };

  const deriveRuleStage = (r: ErpStatusRule): LeadStageValue => {
    if (r.leadStage && r.leadStage in LEAD_STAGE_META_MAP) {
      return r.leadStage;
    }
    if (r.isJunk) return "JUNK";
    if (r.crmStage === "DISQUALIFIED") return "NOT_INTERESTED";
    if (r.crmStage === "CONVERTED") return "SITE_VISITED";
    if (r.metaQualify) return "META_QUALIFIED";
    if (r.projectQualify || r.crmStage === "QUALIFIED") return "PROJECT_QUALIFIED";
    return "IN_PROGRESS";
  };

  const normalizeRule = (r: ErpStatusRule): ErpStatusRule => ({
    ...r,
    ruleType: r.ruleType === "STATUS" ? "STATUS" : "ANALYSIS_PARAMETER",
    checkAnalysisParam: Boolean(r.checkAnalysisParam),
    leadStage: deriveRuleStage(r),
    metaQualify: Boolean(r.metaQualify),
    projectQualify: Boolean(r.projectQualify),
    isJunk: Boolean(r.isJunk),
  });

  const applySavedRule = (savedRaw: ErpStatusRule) => {
    const saved = normalizeRule(savedRaw);
    setData((prev) => {
      if (!prev) return prev;
      const nextRules = prev.rules.some((r) => r.id === saved.id)
        ? prev.rules.map((r) => (r.id === saved.id ? saved : r))
        : [...prev.rules, saved];
      return {
        ...prev,
        rules: nextRules,
        summary: {
          ...prev.summary,
          activeCapiRulesCount: nextRules.filter((r) => r.isActive && r.sendToCapi).length,
        },
      };
    });
    setRuleDrafts((prev) => ({
      ...prev,
      [saved.id]: saved,
    }));
  };

  const dirtyRuleIds = (data?.rules ?? [])
    .filter((saved) => {
      const d = ruleDrafts[saved.id];
      if (!d) return false;
      return (
        d.ruleType !== saved.ruleType ||
        Boolean(d.checkAnalysisParam) !== Boolean(saved.checkAnalysisParam) ||
        Boolean(d.metaQualify) !== Boolean(saved.metaQualify) ||
        Boolean(d.projectQualify) !== Boolean(saved.projectQualify) ||
        Boolean(d.isJunk) !== Boolean(saved.isJunk) ||
        d.crmStage !== saved.crmStage ||
        deriveRuleStage(d) !== deriveRuleStage(saved) ||
        d.sendToCapi !== saved.sendToCapi ||
        d.capiEventName !== saved.capiEventName ||
        (d.description ?? "") !== (saved.description ?? "")
      );
    })
    .map((r) => r.id);

  const handleSaveRule = async (id: string) => {
    const draft = ruleDrafts[id];
    if (!draft) return;
    setSavingRuleId(id);
    try {
      const res = await fetch("/api/capi-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(normalizeRule(draft)),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        rule?: ErpStatusRule;
        error?: unknown;
      };
      if (!res.ok || !json.rule) {
        const msg =
          typeof json.error === "string" ? json.error : `Failed to save rule (${res.status})`;
        throw new Error(msg);
      }
      applySavedRule(json.rule);
      showToast(`Saved CAPI rule for "${json.rule.erpStatus}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to save rule", "err");
    } finally {
      setSavingRuleId(null);
    }
  };

  const handleSaveAllDirtyRules = async () => {
    if (savingAllRules || dirtyRuleIds.length === 0) return;
    setSavingAllRules(true);
    let savedCount = 0;
    let firstError: string | null = null;
    try {
      for (const id of dirtyRuleIds) {
        const draft = ruleDrafts[id];
        if (!draft) continue;
        try {
          const res = await fetch("/api/capi-rules", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(normalizeRule(draft)),
          });
          const json = (await res.json()) as {
            ok?: boolean;
            rule?: ErpStatusRule;
            error?: unknown;
          };
          if (!res.ok || !json.rule) {
            firstError ??=
              typeof json.error === "string"
                ? json.error
                : `Failed to save "${draft.erpStatus}" (${res.status})`;
            continue;
          }
          applySavedRule(json.rule);
          savedCount += 1;
        } catch (err) {
          firstError ??= err instanceof Error ? err.message : "Network error saving rule";
        }
      }
      if (firstError) {
        showToast(
          `Saved ${savedCount}/${dirtyRuleIds.length} rules. Error: ${firstError}`,
          "err"
        );
      } else {
        showToast(`Saved all ${savedCount} modified rule(s) to database.`);
      }
    } finally {
      setSavingAllRules(false);
    }
  };

  const handleToggleCheckParam = async (ruleId: string, nextCheckParam: boolean) => {
    const savedBase = data?.rules.find((r) => r.id === ruleId);
    const base = ruleDrafts[ruleId] ?? savedBase;
    if (!base) return;
    const previousDraft = { ...base };
    const isNotInt = ["not interested", "ni"].includes(
      base.erpStatus.trim().toLowerCase()
    );
    const updatedDraft: ErpStatusRule = {
      ...base,
      checkAnalysisParam: nextCheckParam,
      ...(nextCheckParam
        ? {
            crmStage: isNotInt ? "DISQUALIFIED" : "RAW",
            leadStage: isNotInt ? "NOT_INTERESTED" : "IN_PROGRESS",
            metaQualify: false,
            projectQualify: false,
            isJunk: false,
            sendToCapi: false,
          }
        : {}),
    };
    setRuleDrafts((prev) => ({ ...prev, [ruleId]: updatedDraft }));
    setSavingRuleId(ruleId);
    try {
      const res = await fetch("/api/capi-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatedDraft),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        rule?: ErpStatusRule;
        error?: unknown;
      };
      if (!res.ok || !json.rule) {
        const msg =
          typeof json.error === "string" ? json.error : `Failed to update mode (${res.status})`;
        throw new Error(msg);
      }
      applySavedRule(json.rule);
      showToast(
        nextCheckParam
          ? `"${json.rule.erpStatus}" ab Analysis Parameter check karega.`
          : `"${json.rule.erpStatus}" ab Direct Rule hai (Analysis Parameter pe depend nahi karega).`
      );
    } catch (err) {
      setRuleDrafts((prev) => ({
        ...prev,
        [ruleId]: normalizeRule(savedBase ?? previousDraft),
      }));
      showToast(err instanceof Error ? err.message : "Failed to toggle mode", "err");
    } finally {
      setSavingRuleId(null);
    }
  };

  const handleToggleRuleFlag = async (
    ruleId: string,
    flag: "metaQualify" | "projectQualify" | "isJunk",
    checked: boolean
  ) => {
    const savedBase = data?.rules.find((r) => r.id === ruleId);
    const base = ruleDrafts[ruleId] ?? savedBase;
    if (!base) return;

    const previousDraft = { ...base };
    let metaQualify = flag === "metaQualify" ? checked : Boolean(base.metaQualify);
    let projectQualify = flag === "projectQualify" ? checked : Boolean(base.projectQualify);
    let isJunk = flag === "isJunk" ? checked : Boolean(base.isJunk);

    if (flag === "isJunk" && checked) {
      metaQualify = false;
      projectQualify = false;
    } else if (flag === "projectQualify" && checked) {
      // Single-checkbox rule: Project Qualify keeps Meta Qualify empty on dashboard & pushes CAPI automatically
      metaQualify = false;
      isJunk = false;
    } else if (flag === "metaQualify" && checked) {
      projectQualify = false;
      isJunk = false;
    }

    const nextStage: LeadStatusValue = isJunk
      ? "DISQUALIFIED"
      : base.crmStage === "CONVERTED" && (metaQualify || projectQualify)
        ? "CONVERTED"
        : metaQualify || projectQualify
          ? "QUALIFIED"
          : "RAW";

    const nextLeadStage: LeadStageValue = isJunk
      ? "JUNK"
      : projectQualify
        ? base.leadStage === "BOOKED" || base.leadStage === "SITE_VISITED"
          ? base.leadStage
          : "PROJECT_QUALIFIED"
        : metaQualify
          ? "META_QUALIFIED"
          : "IN_PROGRESS";

    const nextSendToCapi = isJunk ? false : metaQualify || projectQualify;

    const updatedDraft: ErpStatusRule = {
      ...base,
      metaQualify,
      projectQualify,
      isJunk,
      crmStage: nextStage,
      leadStage: nextLeadStage,
      sendToCapi: nextSendToCapi,
    };

    setRuleDrafts((prev) => ({ ...prev, [ruleId]: updatedDraft }));
    setSavingRuleId(ruleId);
    try {
      const res = await fetch("/api/capi-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatedDraft),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        rule?: ErpStatusRule;
        error?: unknown;
      };
      if (!res.ok || !json.rule) {
        const msg =
          typeof json.error === "string" ? json.error : `Failed to save flag (${res.status})`;
        throw new Error(msg);
      }
      applySavedRule(json.rule);
      showToast(
        `Saved "${json.rule.erpStatus}" → Stage ${formatLeadStageLabel(deriveRuleStage(json.rule))}${
          json.rule.sendToCapi ? " • Meta CAPI ON" : " • Meta CAPI OFF"
        }`
      );
    } catch (err) {
      setRuleDrafts((prev) => ({
        ...prev,
        [ruleId]: normalizeRule(savedBase ?? previousDraft),
      }));
      showToast(err instanceof Error ? err.message : "Failed to save flag", "err");
    } finally {
      setSavingRuleId(null);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleStatus.trim() || creatingRule) return;
    setCreatingRule(true);
    const isCheckParam = newRuleType === "STATUS" && newRuleCheckParam;
    const isNotInt = ["not interested", "ni"].includes(
      newRuleStatus.trim().toLowerCase()
    );
    try {
      const res = await fetch("/api/capi-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          erpStatus: newRuleStatus.trim(),
          ruleType: newRuleType,
          checkAnalysisParam: isCheckParam,
          crmStage: isCheckParam
            ? isNotInt
              ? "DISQUALIFIED"
              : "RAW"
            : stageToMacroStatus(newRuleStage),
          leadStage: isCheckParam
            ? isNotInt
              ? "NOT_INTERESTED"
              : "IN_PROGRESS"
            : newRuleStage,
          metaQualify: isCheckParam ? false : newRuleMetaQualify,
          projectQualify: isCheckParam ? false : newRuleProjectQualify,
          isJunk: isCheckParam ? false : newRuleIsJunk,
          sendToCapi: isCheckParam ? false : newRuleCapi,
          capiEventName: newRuleEvent.trim() || "QualifiedLead",
          description: newRuleDesc.trim() || null,
          isActive: true,
        }),
      });
      if (!res.ok) throw new Error("Failed to add ERP rule");
      setNewRuleStatus("");
      setNewRuleDesc("");
      setNewRuleCheckParam(false);
      setRuleSection(newRuleType);
      showToast("ERP rule added.");
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to add rule", "err");
    } finally {
      setCreatingRule(false);
    }
  };

  const handleConfirmDeleteRule = async () => {
    if (!confirmDeleteRule || deletingRule) return;
    setDeletingRule(true);
    const target = confirmDeleteRule;
    try {
      const res = await fetch(`/api/capi-rules?id=${encodeURIComponent(target.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error ?? `Failed to delete rule (${res.status})`);
      }
      setData((prev) => {
        if (!prev) return prev;
        const nextRules = prev.rules.filter((r) => r.id !== target.id);
        return {
          ...prev,
          rules: nextRules,
          summary: {
            ...prev.summary,
            activeCapiRulesCount: nextRules.filter((r) => r.isActive && r.sendToCapi).length,
          },
        };
      });
      setRuleDrafts((prev) => {
        const next = { ...prev };
        delete next[target.id];
        return next;
      });
      setConfirmDeleteRule(null);
      showToast(`Deleted rule "${target.erpStatus}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to delete rule", "err");
    } finally {
      setDeletingRule(false);
    }
  };

  const handleRunSimulator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (simRunning || (!simStatus.trim() && !simLeadStage.trim())) return;
    setSimRunning(true);
    setSimOutput(null);
    try {
      const res = await fetch("/api/webhooks/erp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(simSecret.trim() ? { "x-erp-webhook-secret": simSecret.trim() } : {}),
        },
        body: JSON.stringify({
          name: simName.trim() || undefined,
          project_name: simProject.trim() || undefined,
          source_name: simSourceName.trim() || undefined,
          mobile: simMobile.trim() || undefined,
          status: simLeadStage.trim() || undefined,
          analysis_parameter: simStatus.trim() || undefined,
        }),
      });
      const json = await res.json();
      setSimOutput(JSON.stringify(json, null, 2));
      await loadDashboard();
    } finally {
      setSimRunning(false);
    }
  };

  const webhookUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/webhooks/erp`
      : "https://leadflow.gurupunvaanii.in/api/webhooks/erp";

  const summary = data?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        title="CAPI & ERP Status Dashboard"
        subtitle="Verified StrategicERP return statuses, stage mapping rules, and automated Meta Conversions API feedback."
        actions={
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadDashboard()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        }
      />

      {loadError && (
        <div className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-xs font-medium text-[#E11D48]">
          {loadError}
        </div>
      )}

      {notice && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex max-w-md items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-semibold shadow-lg ${
            notice.type === "err"
              ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
              : "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded px-1.5 py-0.5 text-[11px] opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Control Banners: CAPI Auto-Push & ERP Webhook Key Mode */}
      <div className="grid gap-3 lg:grid-cols-2">
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            summary?.capiAutoPushPaused ?? true
              ? "border-[#F0CFA3] bg-[#FFF5E8] text-[#7A4409]"
              : "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="font-bold">
              {(summary?.capiAutoPushPaused ?? true)
                ? "Meta CAPI Auto-Push: PAUSED (Manual Review Mode)"
                : "Meta CAPI Auto-Push: ACTIVE"}
            </div>
            <p className="mt-0.5 text-[11px] opacity-90">
              {(summary?.capiAutoPushPaused ?? true)
                ? "ERP leads map in LeadFlow without auto-firing Meta CAPI. Click Send CAPI per lead after review."
                : "Qualified / Converted leads automatically dispatch Conversions API events to Meta."}
            </p>
          </div>
          <button
            type="button"
            disabled={togglingPause}
            onClick={() => void handleToggleCapiPause(!(summary?.capiAutoPushPaused ?? true))}
            className={`shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
              summary?.capiAutoPushPaused ?? true
                ? "border border-[#D97D16] bg-white text-[#B8660C] hover:bg-[#FDE6C4]"
                : "bg-[#D97D16] text-white hover:bg-[#B8660C]"
            }`}
          >
            {togglingPause
              ? "Updating..."
              : (summary?.capiAutoPushPaused ?? true)
                ? "Resume Auto-CAPI"
                : "Pause Auto-CAPI"}
          </button>
        </div>

        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            summary?.erpWebhookRequireKey
              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
              : "border-[#E5E0D5] bg-white text-[#2E3133]"
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="font-bold">
              {summary?.erpWebhookRequireKey
                ? "ERP Webhook Security Key: REQUIRED (Strict Mode)"
                : "ERP Webhook Security Key: DUAL MODE (With & Without Key)"}
            </div>
            <p className="mt-0.5 text-[11px] text-[#666A6E]">
              {summary?.erpWebhookRequireKey
                ? "Only requests with valid ?key= or x-erp-webhook-secret are accepted (others get 401)."
                : "Accepts BOTH clean key-free URL and unique ?key= / header URL, tagging each call in Tab 4."}
            </p>
          </div>
          <button
            type="button"
            disabled={togglingKeyMode}
            onClick={() => void handleToggleKeyRequired(!(summary?.erpWebhookRequireKey ?? false))}
            className={`shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
              summary?.erpWebhookRequireKey
                ? "border border-[#059669] bg-white text-[#059669] hover:bg-[#ECFDF5]"
                : "bg-[#2E3133] text-white hover:bg-black"
            }`}
          >
            {togglingKeyMode
              ? "Updating..."
              : summary?.erpWebhookRequireKey
                ? "Allow Without Key"
                : "Require Secret Key"}
          </button>
        </div>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
            <span>ERP Status Received</span>
            <Database className="h-4 w-4 text-[#D97D16]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#2E3133] tabular-nums">
            {summary?.erpUpdatedCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#666A6E]">
            Unmatched webhooks: {summary?.unmatchedWebhookCount ?? 0}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
            <span>Parameter Verified</span>
            <ShieldCheck className="h-4 w-4 text-[#059669]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#059669] tabular-nums">
            {summary?.verifiedCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#666A6E]">
            Mobile + Project + Name check
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
            <span>CAPI Active Rules</span>
            <Settings2 className="h-4 w-4 text-[#D97D16]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#D97D16] tabular-nums">
            {summary?.activeCapiRulesCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#666A6E]">
            ERP statuses enabled for Meta
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[#666A6E]">
            <span>Meta CAPI Sent</span>
            <Radio className="h-4 w-4 text-[#059669]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[#059669] tabular-nums">
            {summary?.capiSyncedCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#E11D48]">
            Failed: {summary?.capiFailedCount ?? 0}
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E5E0D5] pb-3">
        {[
          { id: "leads" as const, label: "1. Lead Full Status (ERP ↔ CAPI)", icon: Radio },
          {
            id: "rules" as const,
            label: `2. Status Configuration Table (${data?.rules.length ?? 0})`,
            icon: Settings2,
          },
          { id: "webhook" as const, label: "3. ERP Webhook & Test Simulator", icon: Webhook },
          {
            id: "incoming" as const,
            label: `4. Incoming ERP Data (${data?.recentErpWebhooks.length ?? 0})`,
            icon: Database,
          },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                active
                  ? "border border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                  : "border border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? "text-[#D97D16]" : ""}`} />
              {t.label}
            </button>
          );
        })}
      </div>

      {loading && !data ? (
        <TableSkeleton rows={8} cols={6} />
      ) : (
        <>
          {/* TAB 1: FULL LEAD STATUS + CAPI */}
          {activeTab === "leads" && (
            <SectionCard
              title="Lead Full Status (Synced with StrategicERP)"
              subtitle="Shows live ERP status, parameter verification, mapped stage, CAPI rule decision, and Meta CAPI delivery status."
            >
              <div className="mb-4 flex flex-wrap items-center gap-2.5">
                <div className="relative min-w-[230px] flex-1">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#666A6E]" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name, mobile, project, ERP status, ID..."
                    className="w-full rounded-lg border border-[#E5E0D5] bg-white py-2 pl-9 pr-3 text-sm text-[#2E3133] placeholder-[#666A6E] focus:border-[#D97D16] focus:outline-none"
                  />
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-2 text-xs font-semibold text-[#2E3133]">
                  <input
                    type="checkbox"
                    checked={onlyErpUpdated}
                    onChange={(e) => setOnlyErpUpdated(e.target.checked)}
                    className="accent-[#D97D16]"
                  />
                  Only ERP status received
                </label>

                <select
                  aria-label="Filter by verification"
                  value={verificationFilter}
                  onChange={(e) => setVerificationFilter(e.target.value)}
                  className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
                >
                  <option value="">Verification: All</option>
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="PARTIAL">PARTIAL</option>
                </select>

                <select
                  aria-label="Filter by CAPI status"
                  value={capiFilter}
                  onChange={(e) => setCapiFilter(e.target.value)}
                  className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
                >
                  <option value="">CAPI: All</option>
                  <option value="SYNCED">CAPI: SYNCED</option>
                  <option value="PENDING">CAPI: PENDING</option>
                  <option value="FAILED">CAPI: FAILED</option>
                </select>
              </div>

              {(data?.leads ?? []).length === 0 ? (
                <EmptyState
                  title="No leads match these filters"
                  description="Clear filters or send a test ERP return webhook from Tab 3."
                  actionLabel="Reset filters"
                  onAction={() => {
                    setSearch("");
                    setOnlyErpUpdated(false);
                    setVerificationFilter("");
                    setCapiFilter("");
                  }}
                />
              ) : (
                <HorizontalScrollTable
                  watchKey={data?.leads.length ?? 0}
                  rightHint="More columns on right (Verification, CAPI Rule & Meta CAPI Status)"
                >
                  <table className="w-full min-w-[1220px] text-left text-[13px]">
                    <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-3">Lead Name &amp; ID</th>
                        <th className="px-3 py-3">Mobile &amp; Project</th>
                        <th className="px-3 py-3">ERP Live Status</th>
                        <th className="px-3 py-3">Parameter Verification</th>
                        <th className="px-3 py-3">Mapped Stage</th>
                        <th className="px-3 py-3">CAPI Config Rule</th>
                        <th className="px-3 py-3">Meta CAPI Status</th>
                        <th className="px-3 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {data?.leads.map((lead) => (
                        <tr key={lead.id} className="hover:bg-[#FAF8F3]">
                          <td className="px-3 py-3">
                            <Link
                              href={`/lead-pipeline?search=${encodeURIComponent(lead.leadgenId)}`}
                              className="font-semibold text-[#2E3133] hover:text-[#D97D16]"
                            >
                              {lead.name ?? "Unnamed Lead"}
                            </Link>
                            <div className="font-mono text-[11px] text-[#666A6E]">
                              Meta: {lead.leadgenId}
                            </div>
                            {lead.erpLeadId && (
                              <div className="font-mono text-[11px] text-[#666A6E]">
                                ERP: {lead.erpLeadId}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-xs">
                            <div className="font-mono font-semibold text-[#2E3133]">
                              {lead.phone ?? lead.phone10Digit ?? "—"}
                            </div>
                            <div className="max-w-[200px] truncate text-[#666A6E]">
                              {lead.mappedProjectName ?? lead.campaignName ?? "—"}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs">
                            {lead.erpLeadStage || lead.erpAnalysisParam || lead.erpStatus ? (
                              <div className="space-y-1">
                                {(lead.erpLeadStage || lead.erpStatus) && (
                                  <div>
                                    <span className="text-[10px] font-semibold uppercase text-[#666A6E]">
                                      ERP Status:{" "}
                                    </span>
                                    <span className="inline-flex rounded-md border border-[#E5E0D5] bg-[#FAF8F3] px-2 py-0.5 font-semibold text-[#2E3133]">
                                      {lead.erpLeadStage ?? lead.erpStatus}
                                    </span>
                                  </div>
                                )}
                                {lead.erpAnalysisParam && (
                                  <div>
                                    <span className="text-[10px] font-semibold uppercase text-[#666A6E]">
                                      AP:{" "}
                                    </span>
                                    <span className="inline-flex rounded-md border border-[#F0CFA3] bg-[#FFF5E8] px-2 py-0.5 font-semibold text-[#B8660C]">
                                      {lead.erpAnalysisParam}
                                    </span>
                                  </div>
                                )}
                                {lead.erpStatusUpdatedAt && (
                                  <div className="text-[11px] text-[#666A6E]">
                                    {new Date(lead.erpStatusUpdatedAt).toLocaleString("en-IN", {
                                      day: "2-digit",
                                      month: "short",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[#666A6E]">Awaiting ERP update</span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-xs">
                            {lead.erpVerificationStatus ? (
                              <div>
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                    lead.erpVerificationStatus === "VERIFIED"
                                      ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                                      : "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                                  }`}
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  {lead.erpVerificationStatus}
                                </span>
                                {lead.erpVerificationNotes && (
                                  <div className="mt-1 max-w-[220px] text-[11px] text-[#666A6E]">
                                    {lead.erpVerificationNotes}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[#666A6E]">—</span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex flex-col gap-1">
                              <LeadStatusBadge
                                status={lead.status}
                                leadStage={lead.leadStage}
                                erpStatus={lead.erpStatus}
                                erpLeadStage={lead.erpLeadStage}
                                erpAnalysisParam={lead.erpAnalysisParam}
                              />
                              <select
                                aria-label={`Manual review stage for ${lead.name ?? lead.leadgenId}`}
                                disabled={busyLeadId === lead.id}
                                value={resolveDisplayLeadStage({
                                  status: lead.status,
                                  leadStage: lead.leadStage,
                                  erpStatus: lead.erpStatus,
                                  erpLeadStage: lead.erpLeadStage,
                                  erpAnalysisParam: lead.erpAnalysisParam,
                                })}
                                onChange={(e) =>
                                  void handleManualStageChange(
                                    lead.id,
                                    e.target.value as LeadStageValue
                                  )
                                }
                                className="rounded border border-[#E5E0D5] bg-white px-2 py-1 text-[11px] font-semibold text-[#2E3133]"
                              >
                                {LEAD_STAGE_LIST.map((st) => (
                                  <option key={st.value} value={st.value}>
                                    {st.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs">
                            {lead.ruleMatched ? (
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                  lead.ruleMatched.sendToCapi
                                    ? "bg-[#ECFDF5] text-[#059669]"
                                    : "bg-[#F9F8F6] text-[#666A6E]"
                                }`}
                              >
                                {lead.ruleMatched.sendToCapi
                                  ? `Send (${lead.ruleMatched.capiEventName})`
                                  : "Excluded (OFF)"}
                              </span>
                            ) : (
                              <span className="text-[#666A6E]">Manual / Default</span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <SyncStatusBadge
                              status={lead.capiSyncStatus}
                              inDlq={lead.capiInDlq}
                              error={lead.capiLastError}
                            />
                          </td>
                          <td className="px-3 py-3 text-right">
                            {(lead.status === "QUALIFIED" || lead.status === "CONVERTED") &&
                            lead.capiSyncStatus !== "SYNCED" ? (
                              <button
                                type="button"
                                disabled={busyLeadId === lead.id}
                                onClick={() => void handleRetryCapi(lead.id)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#D97D16] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
                              >
                                <Radio className="h-3 w-3" />
                                {busyLeadId === lead.id ? "Sending..." : "Send CAPI"}
                              </button>
                            ) : (
                              <span className="text-xs text-[#666A6E]">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </HorizontalScrollTable>
              )}
            </SectionCard>
          )}

          {/* TAB 2: STATUS CONFIGURATION TABLE */}
          {activeTab === "rules" && (
            <div className="space-y-6">
              <SectionCard
                title="Add New ERP Status / Analysis Parameter Rule"
                subtitle="Choose Direct ERP Status or Analysis Parameter so same-named entries stay completely separate."
              >
                <form
                  onSubmit={(e) => void handleCreateRule(e)}
                  className="grid gap-3 md:grid-cols-6"
                >
                  <select
                    aria-label="Rule type"
                    value={newRuleType}
                    onChange={(e) => {
                      const rt = e.target.value as ErpRuleType;
                      setNewRuleType(rt);
                      if (rt === "ANALYSIS_PARAMETER") setNewRuleCheckParam(false);
                    }}
                    className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133]"
                  >
                    <option value="STATUS">Direct ERP Status</option>
                    <option value="ANALYSIS_PARAMETER">Analysis Parameter</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={newRuleStatus}
                    onChange={(e) => setNewRuleStatus(e.target.value)}
                    placeholder={
                      newRuleType === "STATUS"
                        ? "ERP Status (e.g. Site Visit Schedule)"
                        : "Analysis Parameter (e.g. Interested)"
                    }
                    className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs text-[#2E3133] md:col-span-2"
                  />
                  <select
                    aria-label="New rule CRM stage"
                    disabled={newRuleType === "STATUS" && newRuleCheckParam}
                    value={newRuleStage}
                    onChange={(e) => {
                      const val = e.target.value as LeadStageValue;
                      const meta = LEAD_STAGE_META_MAP[val];
                      setNewRuleStage(val);
                      setNewRuleEvent(meta.defaultCapiEvent);
                      setNewRuleCapi(meta.pushToMeta);
                      setNewRuleMetaQualify(val === "META_QUALIFIED");
                      setNewRuleProjectQualify(
                        val === "PROJECT_QUALIFIED" ||
                          val === "SITE_VISITED" ||
                          val === "BOOKED"
                      );
                      setNewRuleIsJunk(val === "JUNK");
                    }}
                    className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs font-semibold text-[#2E3133] disabled:opacity-50"
                  >
                    {LEAD_STAGE_LIST.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    disabled={newRuleType === "STATUS" && newRuleCheckParam}
                    value={newRuleEvent}
                    onChange={(e) => setNewRuleEvent(e.target.value)}
                    placeholder="Meta Event (QualifiedLead / Purchase)"
                    className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs text-[#2E3133] disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={creatingRule}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Rule
                  </button>
                  <div className="flex flex-wrap items-center gap-4 rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] px-3 py-2 text-xs font-semibold text-[#2E3133] md:col-span-3">
                    {newRuleType === "STATUS" && (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#B8660C]">
                        <input
                          type="checkbox"
                          checked={newRuleCheckParam}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setNewRuleCheckParam(checked);
                            if (checked) {
                              setNewRuleMetaQualify(false);
                              setNewRuleProjectQualify(false);
                              setNewRuleIsJunk(false);
                              setNewRuleCapi(false);
                              setNewRuleStage("IN_PROGRESS");
                            }
                          }}
                          className="accent-[#D97D16]"
                        />
                        Check Analysis Parameter
                      </label>
                    )}
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={newRuleType === "STATUS" && newRuleCheckParam}
                        checked={newRuleMetaQualify}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setNewRuleMetaQualify(v);
                          if (v) {
                            setNewRuleProjectQualify(false);
                            setNewRuleIsJunk(false);
                            setNewRuleStage("META_QUALIFIED");
                            setNewRuleCapi(true);
                          } else if (!newRuleProjectQualify && !newRuleIsJunk) {
                            setNewRuleStage("IN_PROGRESS");
                            setNewRuleCapi(false);
                          }
                        }}
                        className="accent-[#059669]"
                      />
                      Meta Qualify
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={newRuleType === "STATUS" && newRuleCheckParam}
                        checked={newRuleProjectQualify}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setNewRuleProjectQualify(v);
                          if (v) {
                            setNewRuleMetaQualify(false);
                            setNewRuleIsJunk(false);
                            setNewRuleStage("PROJECT_QUALIFIED");
                            setNewRuleCapi(true);
                          } else if (!newRuleMetaQualify && !newRuleIsJunk) {
                            setNewRuleStage("IN_PROGRESS");
                            setNewRuleCapi(false);
                          }
                        }}
                        className="accent-[#D97D16]"
                      />
                      Project Qualify
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#E11D48]">
                      <input
                        type="checkbox"
                        disabled={newRuleType === "STATUS" && newRuleCheckParam}
                        checked={newRuleIsJunk}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setNewRuleIsJunk(v);
                          if (v) {
                            setNewRuleMetaQualify(false);
                            setNewRuleProjectQualify(false);
                            setNewRuleStage("JUNK");
                            setNewRuleCapi(false);
                          } else if (!newRuleMetaQualify && !newRuleProjectQualify) {
                            setNewRuleStage("IN_PROGRESS");
                          }
                        }}
                        className="accent-[#E11D48]"
                      />
                      Junk
                    </label>
                  </div>
                  <input
                    type="text"
                    value={newRuleDesc}
                    onChange={(e) => setNewRuleDesc(e.target.value)}
                    placeholder="Optional description..."
                    className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs text-[#2E3133] md:col-span-3"
                  />
                </form>
              </SectionCard>

              <SectionCard
                title={
                  ruleSection === "STATUS"
                    ? "1. Direct ERP Status Configuration Table"
                    : "2. Analysis Parameter Configuration Table"
                }
                subtitle={
                  ruleSection === "STATUS"
                    ? "Direct ERP statuses (Draft, Interested, Site Visit Schedule, Site Visit Pending, Site Visit Cancel, Not Interested, Sent to Inquiry): choose 'Checks Analysis Param' OR 'Direct Rule (No Param)'."
                    : "All Analysis Parameters (RNR1/2/3, Interested, Site Visit Schedule, Inventory/Location Mismatch, Junk Lead) configured independently."
                }
              >
                <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-[#E5E0D5] pb-3">
                  <button
                    type="button"
                    onClick={() => {
                      setRuleSection("STATUS");
                      setRuleFilter("ALL");
                    }}
                    className={`rounded-xl border px-4 py-2 text-xs font-bold transition-colors ${
                      ruleSection === "STATUS"
                        ? "border-[#D97D16] bg-[#FFF5E8] text-[#B8660C]"
                        : "border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
                    }`}
                  >
                    1. Direct ERP Statuses (
                    {(data?.rules ?? []).filter((r) => r.ruleType === "STATUS").length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRuleSection("ANALYSIS_PARAMETER");
                      setRuleFilter("ALL");
                    }}
                    className={`rounded-xl border px-4 py-2 text-xs font-bold transition-colors ${
                      ruleSection === "ANALYSIS_PARAMETER"
                        ? "border-[#D97D16] bg-[#FFF5E8] text-[#B8660C]"
                        : "border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
                    }`}
                  >
                    2. Analysis Parameters (
                    {(data?.rules ?? []).filter((r) => r.ruleType === "ANALYSIS_PARAMETER").length})
                  </button>
                </div>

                <div className="mb-4 flex flex-wrap items-center gap-2">
                  {[
                    {
                      id: "ALL" as const,
                      label: `All (${(data?.rules ?? []).filter((r) => r.ruleType === ruleSection).length})`,
                    },
                    {
                      id: "META_QUALIFY" as const,
                      label: `Meta Qualify (${(data?.rules ?? []).filter((r) => r.ruleType === ruleSection && r.metaQualify).length})`,
                    },
                    {
                      id: "PROJECT_QUALIFY" as const,
                      label: `Project Qualify (${(data?.rules ?? []).filter((r) => r.ruleType === ruleSection && r.projectQualify).length})`,
                    },
                    {
                      id: "JUNK" as const,
                      label: `Junk (${(data?.rules ?? []).filter((r) => r.ruleType === ruleSection && r.isJunk).length})`,
                    },
                    {
                      id: "CAPI_ON" as const,
                      label: `Push to Meta = TRUE (${
                        (data?.rules ?? []).filter((r) => r.ruleType === ruleSection && r.sendToCapi).length
                      })`,
                    },
                    {
                      id: "CAPI_OFF" as const,
                      label: `Excluded = FALSE (${
                        (data?.rules ?? []).filter((r) => r.ruleType === ruleSection && !r.sendToCapi).length
                      })`,
                    },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setRuleFilter(tab.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        ruleFilter === tab.id
                          ? "border border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                          : "border border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}

                  {dirtyRuleIds.length > 0 && (
                    <button
                      type="button"
                      disabled={savingAllRules}
                      onClick={() => void handleSaveAllDirtyRules()}
                      className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-[#059669] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#047857] disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingAllRules
                        ? `Saving ${dirtyRuleIds.length}...`
                        : `Save All Changes (${dirtyRuleIds.length})`}
                    </button>
                  )}
                </div>

                <HorizontalScrollTable watchKey={`${ruleSection}:${(data?.rules ?? []).length}`}>
                  <table className="w-full min-w-[1220px] text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-3">
                          {ruleSection === "STATUS" ? "Direct ERP Status" : "Analysis Parameter"}
                        </th>
                        {ruleSection === "STATUS" && (
                          <th className="px-3 py-3">Decision Mode</th>
                        )}
                        <th className="px-3 py-3 text-center">Meta Qualify</th>
                        <th className="px-3 py-3 text-center">Project Qualify</th>
                        <th className="px-3 py-3 text-center">Junk</th>
                        <th className="px-3 py-3">ERP Flag</th>
                        <th className="px-3 py-3">LeadFlow Stage</th>
                        <th className="px-3 py-3">Pushed to Meta (CAPI)</th>
                        <th className="px-3 py-3">Meta Event</th>
                        <th className="px-3 py-3">Notes / Description</th>
                        <th className="px-3 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {(data?.rules ?? [])
                        .filter((rule) => {
                          if (rule.ruleType !== ruleSection) return false;
                          if (ruleFilter === "META_QUALIFY") return rule.metaQualify;
                          if (ruleFilter === "PROJECT_QUALIFY") return rule.projectQualify;
                          if (ruleFilter === "JUNK") return rule.isJunk;
                          if (ruleFilter === "CAPI_ON") return rule.sendToCapi;
                          if (ruleFilter === "CAPI_OFF") return !rule.sendToCapi;
                          return true;
                        })
                        .map((rule) => {
                        const draft = ruleDrafts[rule.id] ?? rule;
                        const isErpInactive = (draft.description ?? "").includes("Inactive in ERP");
                        const delegatesToParam =
                          ruleSection === "STATUS" && Boolean(draft.checkAnalysisParam);
                        const isNotIntFallback =
                          delegatesToParam &&
                          draft.erpStatus.trim().toLowerCase() === "not interested";
                        return (
                          <tr key={rule.id} className="hover:bg-[#FAF8F3]">
                            <td className="px-3 py-2.5 font-semibold text-[#2E3133]">
                              {draft.erpStatus}
                            </td>
                            {ruleSection === "STATUS" && (
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  disabled={savingRuleId === rule.id}
                                  onClick={() =>
                                    void handleToggleCheckParam(rule.id, !delegatesToParam)
                                  }
                                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                                    delegatesToParam
                                      ? "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C] hover:bg-[#FDE6C4]"
                                      : "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669] hover:bg-[#D1FAE5]"
                                  }`}
                                >
                                  {delegatesToParam
                                    ? "Checks Analysis Param →"
                                    : "Direct Rule (No Param)"}
                                </button>
                              </td>
                            )}
                            <td className="px-3 py-2.5 text-center">
                              {delegatesToParam ? null : (
                              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-[#2E3133]">
                                <input
                                  type="checkbox"
                                  disabled={savingRuleId === rule.id}
                                  checked={draft.metaQualify}
                                  onChange={(e) =>
                                    void handleToggleRuleFlag(
                                      rule.id,
                                      "metaQualify",
                                      e.target.checked
                                    )
                                  }
                                  className="h-4 w-4 accent-[#059669]"
                                />
                                {draft.metaQualify && (
                                  <span className="text-[#059669]">Yes</span>
                                )}
                              </label>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              {delegatesToParam ? null : (
                              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-[#2E3133]">
                                <input
                                  type="checkbox"
                                  disabled={savingRuleId === rule.id}
                                  checked={draft.projectQualify}
                                  onChange={(e) =>
                                    void handleToggleRuleFlag(
                                      rule.id,
                                      "projectQualify",
                                      e.target.checked
                                    )
                                  }
                                  className="h-4 w-4 accent-[#D97D16]"
                                />
                                {draft.projectQualify && (
                                  <span className="text-[#B8660C]">Yes</span>
                                )}
                              </label>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-center">
                              {delegatesToParam ? null : (
                              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-[#2E3133]">
                                <input
                                  type="checkbox"
                                  disabled={savingRuleId === rule.id}
                                  checked={draft.isJunk}
                                  onChange={(e) =>
                                    void handleToggleRuleFlag(rule.id, "isJunk", e.target.checked)
                                  }
                                  className="h-4 w-4 accent-[#E11D48]"
                                />
                                {draft.isJunk && (
                                  <span className="text-[#E11D48]">Yes</span>
                                )}
                              </label>
                              )}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {isErpInactive ? (
                                <span className="inline-flex rounded-full border border-[#FECDD3] bg-[#FFF1F2] px-2 py-0.5 text-[10px] font-semibold text-[#E11D48]">
                                  In Active: true
                                </span>
                              ) : (
                                <span className="inline-flex rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#059669]">
                                  Active
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              {delegatesToParam ? (
                                <span className="inline-flex rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-2.5 py-1 text-[11px] font-semibold text-[#B8660C]">
                                  {isNotIntFallback
                                    ? "Param -> else Not Interested (NI)"
                                    : "Param -> else In Progress"}
                                </span>
                              ) : (
                              <select
                                aria-label={`Stage for ${rule.erpStatus}`}
                                value={deriveRuleStage(draft)}
                                onChange={(e) => {
                                  const nextLs = e.target.value as LeadStageValue;
                                  const meta = LEAD_STAGE_META_MAP[nextLs];
                                  updateRuleDraft(rule.id, {
                                    leadStage: nextLs,
                                    crmStage: meta.macroStatus,
                                    capiEventName: meta.defaultCapiEvent,
                                    sendToCapi: meta.pushToMeta,
                                    metaQualify: nextLs === "META_QUALIFIED",
                                    projectQualify:
                                      nextLs === "PROJECT_QUALIFIED" ||
                                      nextLs === "SITE_VISITED" ||
                                      nextLs === "BOOKED",
                                    isJunk: nextLs === "JUNK",
                                  });
                                }}
                                className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 font-semibold text-[#2E3133]"
                              >
                                {LEAD_STAGE_LIST.map((st) => (
                                  <option key={st.value} value={st.value}>
                                    {st.label}
                                  </option>
                                ))}
                              </select>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              {delegatesToParam ? (
                                <span className="text-[11px] text-[#666A6E]">Via Param</span>
                              ) : (
                                <span
                                  className={`inline-flex rounded-full border px-3 py-1 font-semibold ${
                                    !draft.isJunk && (draft.metaQualify || draft.projectQualify)
                                      ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                                      : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]"
                                  }`}
                                >
                                  {!draft.isJunk && (draft.metaQualify || draft.projectQualify)
                                    ? "Auto ON (Send CAPI)"
                                    : "OFF (Ignore)"}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <input
                                type="text"
                                value={draft.capiEventName}
                                onChange={(e) =>
                                  updateRuleDraft(rule.id, { capiEventName: e.target.value })
                                }
                                className="w-36 rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 font-mono text-[#2E3133]"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-[#666A6E]">
                              <input
                                type="text"
                                value={draft.description ?? ""}
                                onChange={(e) =>
                                  updateRuleDraft(rule.id, { description: e.target.value })
                                }
                                className="w-full min-w-[180px] rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-[#2E3133]"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={savingRuleId === rule.id}
                                  onClick={() => void handleSaveRule(rule.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#D97D16] px-3 py-1.5 font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
                                >
                                  <Save className="h-3.5 w-3.5" />
                                  {savingRuleId === rule.id ? "Saving..." : "Save"}
                                </button>
                                <button
                                  type="button"
                                  title="Delete rule"
                                  onClick={() => setConfirmDeleteRule(rule)}
                                  className="rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-1.5 text-[#E11D48] hover:bg-[#FFE4E6]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </HorizontalScrollTable>
              </SectionCard>
            </div>
          )}

          {/* TAB 3: WEBHOOK SPEC & SIMULATOR */}
          {activeTab === "webhook" && (
            <div className="space-y-6">
              <div className="grid gap-6 lg:grid-cols-2">
                <SectionCard
                  title="StrategicERP Inbound Webhook Endpoint"
                  subtitle="Share this endpoint with your StrategicERP team to push lead status updates automatically."
                >
                  <div className="space-y-4 text-xs">
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] p-3">
                      <code className="truncate font-mono font-semibold text-[#B8660C]">
                        {webhookUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(webhookUrl);
                          setCopiedWebhook(true);
                          setTimeout(() => setCopiedWebhook(false), 2000);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#D97D16] px-2.5 py-1 font-semibold text-white hover:bg-[#B8660C]"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedWebhook ? "Copied" : "Copy"}
                      </button>
                    </div>

                    <div>
                      <div className="mb-1 font-semibold text-[#2E3133]">
                        {summary?.erpWebhookRequireKey
                          ? "Security Key (Strict Mode ON — Required)"
                          : "Security Key (Dual Mode — Accepts With & Without Key)"}
                      </div>
                      <pre className="overflow-x-auto rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] p-3 font-mono text-[11px] text-[#B8660C]">
{`Key-Free URL : ${webhookUrl}
Keyed Header : x-erp-webhook-secret: <ERP_RETURN_WEBHOOK_SECRET>
Keyed URL    : ${webhookUrl}?key=<ERP_RETURN_WEBHOOK_SECRET>`}
                      </pre>
                    </div>

                    <div>
                      <div className="mb-1 font-semibold text-[#2E3133]">
                        Option A: POST JSON Payload
                      </div>
                      <pre className="overflow-x-auto rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] p-3 font-mono text-[11px] text-[#2E3133]">
{`{
  "name": "Neetu Raghavendra",
  "project_name": "Guru Punvaanii EKA",
  "mobile": "9008002842",
  "status": "Site Visit Scheduled",
  "analysis_parameter": "Site Visited",
  "source_name": "Meta_EKA_Static_Dec_14"
}`}
                      </pre>
                    </div>

                    <div>
                      <div className="mb-1 font-semibold text-[#2E3133]">
                        Option B: GET Query URL (for StrategicERP URL trigger)
                      </div>
                      <pre className="overflow-x-auto rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] p-3 font-mono text-[11px] text-[#2E3133]">
{`${webhookUrl}?name=Neetu&project_name=Guru%20Punvaanii%20EKA&mobile=9008002842&status=Site%20Visit%20Scheduled&analysis_parameter=Site%20Visited&source_name=Meta_EKA_Static_Dec_14`}
                      </pre>
                    </div>
                  </div>
                </SectionCard>

                <SectionCard
                  title="Test ERP Return Webhook Simulator"
                  subtitle="Simulate an incoming StrategicERP callback to verify Lead Matching, Stage Rule, and CAPI trigger."
                >
                  <form onSubmit={(e) => void handleRunSimulator(e)} className="space-y-3 text-xs">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <input
                        type="password"
                        value={simSecret}
                        onChange={(e) => setSimSecret(e.target.value)}
                        placeholder="Webhook Secret Key (Optional — leave blank if not required)"
                        className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-[#2E3133] sm:col-span-2"
                      />
                      <input
                        type="text"
                        value={simMobile}
                        onChange={(e) => setSimMobile(e.target.value)}
                        placeholder="Mobile No (10-digit, e.g. 9008002842)"
                        className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-[#2E3133]"
                      />
                      <input
                        type="text"
                        value={simProject}
                        onChange={(e) => setSimProject(e.target.value)}
                        placeholder="Project Name (e.g. Guru Punvaanii EKA)"
                        className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-[#2E3133]"
                      />
                      <input
                        type="text"
                        value={simName}
                        onChange={(e) => setSimName(e.target.value)}
                        placeholder="Lead Name (optional verification)"
                        className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-[#2E3133]"
                      />
                      <input
                        type="text"
                        value={simLeadStage}
                        onChange={(e) => setSimLeadStage(e.target.value)}
                        placeholder="ERP Status (Optional — e.g. Interested, Draft)"
                        className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-[#2E3133]"
                      />
                      <input
                        type="text"
                        value={simStatus}
                        onChange={(e) => setSimStatus(e.target.value)}
                        placeholder="Analysis Parameter (e.g. Site Visited, 1st RNR)"
                        className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-[#2E3133]"
                      />
                      <input
                        type="text"
                        value={simSourceName}
                        onChange={(e) => setSimSourceName(e.target.value)}
                        placeholder="Source / Campaign Name (optional)"
                        className="rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-[#2E3133] sm:col-span-2"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={simRunning}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {simRunning ? "Testing..." : "Run ERP Return Test"}
                    </button>
                  </form>

                  {simOutput && (
                    <pre className="mt-4 max-h-56 overflow-auto rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] p-3 font-mono text-[11px] text-[#2E3133]">
                      {simOutput}
                    </pre>
                  )}
                </SectionCard>
              </div>

              <SectionCard
                title="Recent ERP Return Webhook Logs"
                subtitle="Includes matched updates and unmatched payloads for audit visibility."
              >
                {(data?.recentErpWebhooks ?? []).length === 0 ? (
                  <EmptyState
                    title="No ERP return webhooks received yet"
                    description="Share the endpoint above with StrategicERP or run the simulator to test."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] uppercase text-[#666A6E]">
                        <tr>
                          <th className="px-3 py-2.5">Received At</th>
                          <th className="px-3 py-2.5">Event</th>
                          <th className="px-3 py-2.5">Identifier</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">Verification / Error</th>
                          <th className="px-3 py-2.5 text-right">Payload</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E0D5]">
                        {data?.recentErpWebhooks.map((log) => (
                          <React.Fragment key={log.id}>
                            <tr className="hover:bg-[#FAF8F3]">
                              <td className="whitespace-nowrap px-3 py-2.5 text-[#666A6E]">
                                {new Date(log.receivedAt).toLocaleString("en-IN")}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-[#2E3133]">
                                {log.eventType}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-[#666A6E]">
                                {log.leadgenId ?? "—"}
                              </td>
                              <td className="px-3 py-2.5">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                    log.status === "PROCESSED"
                                      ? "bg-[#ECFDF5] text-[#059669]"
                                      : "bg-[#FFF1F2] text-[#E11D48]"
                                  }`}
                                >
                                  {log.status} ({log.httpStatus})
                                </span>
                              </td>
                              <td className="px-3 py-2.5 text-[#666A6E]">
                                {log.errorMessage ?? `Processed in ${log.latencyMs ?? 0}ms`}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedPayloadId((prev) => (prev === log.id ? null : log.id))
                                  }
                                  className="rounded border border-[#E5E0D5] bg-white px-2 py-1 text-[11px] font-semibold text-[#2E3133] hover:bg-[#FAF8F3]"
                                >
                                  {expandedPayloadId === log.id ? "Hide JSON" : "View JSON"}
                                </button>
                              </td>
                            </tr>
                            {expandedPayloadId === log.id && (
                              <tr className="bg-[#FAF8F3]">
                                <td colSpan={6} className="px-3 py-2.5">
                                  <pre className="max-h-56 overflow-auto rounded-lg border border-[#E5E0D5] bg-white p-3 font-mono text-[11px] text-[#2E3133]">
                                    {JSON.stringify(log.rawPayload, null, 2)}
                                  </pre>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </SectionCard>
            </div>
          )}

          {/* TAB 4: LIVE INCOMING ERP DATA PAYLOADS */}
          {activeTab === "incoming" && (
            <SectionCard
              title="Live Incoming ERP Webhook Data Inspector"
              subtitle="Exact data received from StrategicERP (including matched, unmatched, and validation-rejected payloads)."
              right={
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#666A6E]" />
                    <input
                      type="text"
                      value={incomingSearch}
                      onChange={(e) => setIncomingSearch(e.target.value)}
                      placeholder="Search mobile, project, status, JSON..."
                      className="w-56 rounded-lg border border-[#E5E0D5] bg-white py-1.5 pl-8 pr-3 text-xs text-[#2E3133]"
                    />
                  </div>
                  {(["ALL", "PROCESSED", "FAILED", "REJECTED"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setIncomingFilter(st)}
                      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                        incomingFilter === st
                          ? "border border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                          : "border border-[#E5E0D5] bg-white text-[#666A6E] hover:text-[#2E3133]"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              }
            >
              {(data?.recentErpWebhooks ?? []).length === 0 ? (
                <EmptyState
                  title="No ERP data received yet"
                  description="As soon as StrategicERP calls /api/webhooks/erp (or you run a test in Tab 3), the exact incoming fields and raw JSON will appear here."
                />
              ) : (
                <HorizontalScrollTable watchKey={(data?.recentErpWebhooks ?? []).length}>
                  <table className="w-full min-w-[1120px] text-left text-xs">
                    <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase text-[#666A6E]">
                      <tr>
                        <th className="px-3 py-3">Received At</th>
                        <th className="px-3 py-3">Mobile &amp; Name</th>
                        <th className="px-3 py-3">Project &amp; Source</th>
                        <th className="px-3 py-3">ERP Status &amp; Analysis Param</th>
                        <th className="px-3 py-3">HTTP &amp; Result</th>
                        <th className="px-3 py-3">Actual Raw Payload from ERP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E0D5]">
                      {(data?.recentErpWebhooks ?? [])
                        .filter((log) => {
                          if (incomingFilter !== "ALL" && log.status !== incomingFilter) return false;
                          if (!incomingSearch.trim()) return true;
                          const q = incomingSearch.trim().toLowerCase();
                          return JSON.stringify({
                            id: log.leadgenId,
                            status: log.status,
                            error: log.errorMessage,
                            raw: log.rawPayload,
                          })
                            .toLowerCase()
                            .includes(q);
                        })
                        .map((log) => {
                          const f = extractErpLogFields(log.rawPayload);
                          return (
                            <tr key={log.id} className="align-top hover:bg-[#FAF8F3]">
                              <td className="whitespace-nowrap px-3 py-3 text-[#666A6E]">
                                <div>{new Date(log.receivedAt).toLocaleDateString("en-IN")}</div>
                                <div className="text-[11px]">
                                  {new Date(log.receivedAt).toLocaleTimeString("en-IN")}
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                <div className="font-mono font-semibold text-[#2E3133]">
                                  {f.mobile ?? log.leadgenId ?? "—"}
                                </div>
                                <div className="text-[#666A6E]">{f.name ?? "—"}</div>
                              </td>
                              <td className="px-3 py-3">
                                <div className="font-semibold text-[#2E3133]">
                                  {f.projectName ?? "—"}
                                </div>
                                <div className="text-[11px] text-[#666A6E]">
                                  {f.sourceName ?? "No source_name"}
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                <div className="space-y-1">
                                  {f.status && (
                                    <div>
                                      <span className="text-[10px] font-semibold uppercase text-[#666A6E]">
                                        Status:{" "}
                                      </span>
                                      <span className="inline-flex rounded border border-[#E5E0D5] bg-[#FAF8F3] px-2 py-0.5 font-semibold text-[#2E3133]">
                                        {f.status}
                                      </span>
                                    </div>
                                  )}
                                  {f.analysisParameter && (
                                    <div>
                                      <span className="text-[10px] font-semibold uppercase text-[#666A6E]">
                                        Param:{" "}
                                      </span>
                                      <span className="inline-flex rounded border border-[#F0CFA3] bg-[#FFF5E8] px-2 py-0.5 font-semibold text-[#B8660C]">
                                        {f.analysisParameter}
                                      </span>
                                    </div>
                                  )}
                                  {!f.status && !f.analysisParameter && (
                                    <span className="text-[#666A6E]">No status/param keys</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                      log.status === "PROCESSED"
                                        ? "bg-[#ECFDF5] text-[#059669]"
                                        : "bg-[#FFF1F2] text-[#E11D48]"
                                    }`}
                                  >
                                    {log.status} • HTTP {log.httpStatus}
                                  </span>
                                  <span
                                    className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                      f.authMode === "Key Verified"
                                        ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                                        : f.authMode === "Invalid Key"
                                          ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
                                          : "border-[#E5E0D5] bg-[#FAF8F3] text-[#666A6E]"
                                    }`}
                                  >
                                    {f.authMode}
                                  </span>
                                </div>
                                <div className="mt-1 max-w-[220px] text-[11px] text-[#666A6E]">
                                  {log.errorMessage ?? `Matched (${log.latencyMs ?? 0}ms)`}
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                <pre className="max-h-36 max-w-[360px] overflow-auto rounded-lg border border-[#E5E0D5] bg-[#FAF8F3] p-2 font-mono text-[10.5px] text-[#2E3133]">
                                  {JSON.stringify(log.rawPayload, null, 2)}
                                </pre>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </HorizontalScrollTable>
              )}
            </SectionCard>
          )}
        </>
      )}

      {/* Delete Rule Confirmation Modal */}
      {confirmDeleteRule && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-rule-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#2E3133]/40 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#E5E0D5] bg-white p-6 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]">
                <Trash2 className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="delete-rule-modal-title"
                  className="text-base font-bold text-[#2E3133]"
                >
                  Delete ERP Status Rule?
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#666A6E]">
                  Are you sure you want to delete{" "}
                  <strong className="text-[#2E3133]">
                    &ldquo;{confirmDeleteRule.erpStatus}&rdquo;
                  </strong>{" "}
                  (Stage:{" "}
                  <span className="font-semibold text-[#2E3133]">
                    {formatLeadStageLabel(deriveRuleStage(confirmDeleteRule))}
                  </span>
                  {confirmDeleteRule.sendToCapi ? " • Meta CAPI ON" : " • Meta CAPI OFF"})?
                </p>
                <p className="mt-2 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3 py-2 text-[11px] text-[#7A4409]">
                  Agar future me StrategicERP se yahi status dubara aayega, toh wo auto-discover
                  hokar In Progress (CAPI OFF) se add ho jayega.
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deletingRule}
                onClick={() => setConfirmDeleteRule(null)}
                className="rounded-lg border border-[#E5E0D5] bg-white px-4 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#FAF8F3] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingRule}
                onClick={() => void handleConfirmDeleteRule()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BE123C] disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deletingRule ? "Deleting..." : "Yes, Delete Rule"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
