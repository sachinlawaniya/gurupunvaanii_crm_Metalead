"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Edit3,
  Plus,
  Power,
  RefreshCw,
  Save,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  EmptyState,
  KpiGridSkeleton,
  SectionCard,
  TableSkeleton,
} from "@/components/leadflow/ui";
import { HorizontalScrollTable } from "@/components/leadflow/HorizontalScrollTable";
import { clearClientCache, readClientCache, writeClientCache } from "@/lib/client-cache";

interface CrossPitchMappingRow {
  id: string;
  targetProject: string;
  erpSource: string;
  erpSourceName: string;
  erpSourceDescription: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  stats: {
    synced: number;
    failed: number;
  };
}

interface CrossPitchHistoryRow {
  id: string;
  leadKey: string;
  leadgenId: string | null;
  recordOrigin: string;
  fromProject: string | null;
  targetProject: string;
  erpSource: string;
  erpSourceName: string;
  erpStatus: "PENDING" | "SYNCED" | "FAILED" | "SKIPPED";
  erpLeadId: string | null;
  erpError: string | null;
  crossPitchedAt: string | null;
  updatedAt: string;
}

interface ErpProjectItem {
  id: string;
  name: string;
}

interface AutoCrossPitchRuleRow {
  id: string;
  platformKey: string;
  sourceProject: string;
  targetProject: string;
  isEnabled: boolean;
  enabledAt: string;
  createdAt: string;
  updatedAt: string;
}

interface PlatformOptionItem {
  key: string;
  label: string;
}

interface CrossPitchApiResponse {
  mappings: CrossPitchMappingRow[];
  projects: ErpProjectItem[];
  recentRecords: CrossPitchHistoryRow[];
  autoRules?: AutoCrossPitchRuleRow[];
  autoMasterEnabled?: boolean;
  platformOptions?: PlatformOptionItem[];
}

const KNOWN_DEFAULT_PROJECTS = [
  "Guru Punvaanii EKA",
  "Guru Punvaanii Eureka",
  "Guru Punvaanii Elegance",
  "Guru Punvaanii Ernika",
  "Guru Punvaanii Exotica",
  "Guru Punvaanii Elanza",
];

export function CrossPitchMappingTab({
  externalProjects = [],
}: {
  externalProjects?: string[];
}) {
  const [data, setData] = useState<CrossPitchApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [targetProject, setTargetProject] = useState("");
  const [erpSource, setErpSource] = useState("Digital Marketing");
  const [erpSourceName, setErpSourceName] = useState("");
  const [erpSourceDescription, setErpSourceDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    erpSource: string;
    erpSourceName: string;
    erpSourceDescription: string;
    isActive: boolean;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [autoPlatformKey, setAutoPlatformKey] = useState("");
  const [autoSourceProject, setAutoSourceProject] = useState("ALL");
  const [autoTargetProject, setAutoTargetProject] = useState("");
  const [autoSubmitting, setAutoSubmitting] = useState(false);
  const [autoBusyId, setAutoBusyId] = useState<string | null>(null);
  const [masterBusy, setMasterBusy] = useState(false);

  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const showNotice = (text: string, type: "ok" | "err" = "ok") => {
    setNotice({ text, type });
  };

  const loadData = useCallback(async (forceRefresh = false) => {
    const cacheKey = "cross-pitch-mappings:all";
    if (!forceRefresh) {
      const cached = readClientCache<CrossPitchApiResponse>(cacheKey, 90_000);
      if (cached) {
        setData(cached);
        setLoading(false);
      }
    }
    setRefreshing(true);
    try {
      const res = await fetch("/api/cross-pitch-mappings");
      const json = (await res.json()) as CrossPitchApiResponse & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to load Cross-Pitch mappings");
      writeClientCache(cacheKey, json);
      setData(json);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Failed to load mappings", "err");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const projectOptions = useMemo(() => {
    const set = new Set<string>(KNOWN_DEFAULT_PROJECTS);
    for (const name of externalProjects) {
      if (name.trim()) set.add(name.trim());
    }
    for (const p of data?.projects ?? []) {
      if (p.name.trim()) set.add(p.name.trim());
    }
    for (const m of data?.mappings ?? []) {
      if (m.targetProject.trim()) set.add(m.targetProject.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [data, externalProjects]);

  const mappedProjectMap = useMemo(() => {
    const map = new Map<string, CrossPitchMappingRow>();
    for (const m of data?.mappings ?? []) {
      map.set(m.targetProject.trim().toLowerCase(), m);
    }
    return map;
  }, [data]);

  const selectedAlreadyMapped = useMemo(() => {
    if (!targetProject.trim()) return null;
    return mappedProjectMap.get(targetProject.trim().toLowerCase()) ?? null;
  }, [mappedProjectMap, targetProject]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetProject.trim()) {
      showNotice("Please select a Target Project.", "err");
      return;
    }
    if (!erpSourceName.trim()) {
      showNotice("Please enter ERP Source Name (field31229).", "err");
      return;
    }

    setSubmitting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/cross-pitch-mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetProject: targetProject.trim(),
          erpSource: erpSource.trim() || "Digital Marketing",
          erpSourceName: erpSourceName.trim(),
          erpSourceDescription: erpSourceDescription.trim(),
          isActive: true,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error ?? "Failed to add mapping");
      }
      showNotice(`Cross-Pitch mapping saved for ${targetProject.trim()}.`, "ok");
      setTargetProject("");
      setErpSource("Digital Marketing");
      setErpSourceName("");
      setErpSourceDescription("");
      clearClientCache("cross-pitch-mappings");
      clearClientCache("leads:");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Failed to save mapping", "err");
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (row: CrossPitchMappingRow) => {
    setEditingId(row.id);
    setEditDraft({
      erpSource: row.erpSource,
      erpSourceName: row.erpSourceName,
      erpSourceDescription: row.erpSourceDescription,
      isActive: row.isActive,
    });
  };

  const handleSaveEdit = async (row: CrossPitchMappingRow) => {
    if (!editDraft || !editDraft.erpSourceName.trim()) {
      showNotice("ERP Source Name cannot be empty.", "err");
      return;
    }
    setBusyId(row.id);
    try {
      const res = await fetch("/api/cross-pitch-mappings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: row.id,
          erpSource: editDraft.erpSource.trim() || "Digital Marketing",
          erpSourceName: editDraft.erpSourceName.trim(),
          erpSourceDescription: editDraft.erpSourceDescription.trim(),
          isActive: editDraft.isActive,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Update failed");
      showNotice(`Updated Cross-Pitch mapping for ${row.targetProject}.`, "ok");
      setEditingId(null);
      setEditDraft(null);
      clearClientCache("cross-pitch-mappings");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Update failed", "err");
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (row: CrossPitchMappingRow) => {
    setBusyId(row.id);
    try {
      const res = await fetch("/api/cross-pitch-mappings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, isActive: !row.isActive }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Status update failed");
      clearClientCache("cross-pitch-mappings");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Status update failed", "err");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (row: CrossPitchMappingRow) => {
    if (
      !window.confirm(
        `Delete Cross-Pitch mapping for "${row.targetProject}"? Isse delete karne par is project ke liye cross-pitch ruk jayega.`
      )
    ) {
      return;
    }
    setBusyId(row.id);
    try {
      const res = await fetch(`/api/cross-pitch-mappings?id=${encodeURIComponent(row.id)}`, {
        method: "DELETE",
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Delete failed");
      showNotice(`Deleted mapping for ${row.targetProject}.`, "ok");
      clearClientCache("cross-pitch-mappings");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Delete failed", "err");
    } finally {
      setBusyId(null);
    }
  };

  const autoMasterEnabled = data?.autoMasterEnabled ?? true;
  const autoRules = data?.autoRules ?? [];
  const platformOptions = data?.platformOptions ?? [];
  const activeMappingsForAuto = useMemo(
    () => (data?.mappings ?? []).filter((m) => m.isActive),
    [data]
  );
  const platformLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of platformOptions) {
      map.set(opt.key.toUpperCase(), opt.label);
    }
    return map;
  }, [platformOptions]);

  const handleToggleMasterAuto = async () => {
    const nextEnabled = !autoMasterEnabled;
    setMasterBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/cross-pitch-mappings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle_master", enabled: nextEnabled }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to update Auto Cross-Pitch switch");
      showNotice(
        nextEnabled
          ? "Auto Cross-Pitch Master ON ho gaya hai. Active platform rules par ab nayi leads automatically push hongi."
          : "Auto Cross-Pitch Master PAUSED (OFF) ho gaya hai. Koi bhi lead automatic cross-pitch nahi hogi.",
        "ok"
      );
      clearClientCache("cross-pitch-mappings");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Toggle failed", "err");
    } finally {
      setMasterBusy(false);
    }
  };

  const handleSaveAutoRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!autoPlatformKey.trim()) {
      showNotice("Please select a Platform for Auto Cross-Pitch.", "err");
      return;
    }
    if (!autoTargetProject.trim()) {
      showNotice("Please select a mapped Target Project.", "err");
      return;
    }
    if (
      autoSourceProject !== "ALL" &&
      autoSourceProject.trim().toLowerCase() === autoTargetProject.trim().toLowerCase()
    ) {
      showNotice("Source Project aur Target Project same nahi ho sakte.", "err");
      return;
    }
    setAutoSubmitting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/cross-pitch-mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsert_auto_rule",
          platformKey: autoPlatformKey.trim(),
          sourceProject: autoSourceProject || "ALL",
          targetProject: autoTargetProject.trim(),
          isEnabled: true,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to save Auto Cross-Pitch rule");
      const label =
        platformLabelMap.get(autoPlatformKey.trim().toUpperCase()) ?? autoPlatformKey.trim();
      const sourceText =
        autoSourceProject === "ALL" ? "All Projects" : autoSourceProject.trim();
      showNotice(
        `Auto Cross-Pitch rule enabled: "${label}" (${sourceText}) ki nayi leads ab "${autoTargetProject.trim()}" me automatic push hongi.`,
        "ok"
      );
      setAutoPlatformKey("");
      setAutoSourceProject("ALL");
      setAutoTargetProject("");
      clearClientCache("cross-pitch-mappings");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Failed to save auto rule", "err");
    } finally {
      setAutoSubmitting(false);
    }
  };

  const handleChangeAutoRuleTarget = async (
    rule: AutoCrossPitchRuleRow,
    nextTargetProject: string
  ) => {
    if (!nextTargetProject || nextTargetProject === rule.targetProject) return;
    if (
      rule.sourceProject !== "ALL" &&
      rule.sourceProject.trim().toLowerCase() === nextTargetProject.trim().toLowerCase()
    ) {
      showNotice("Source Project aur Target Project same nahi ho sakte.", "err");
      return;
    }
    setAutoBusyId(rule.id);
    setNotice(null);
    try {
      const res = await fetch("/api/cross-pitch-mappings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_auto_rule",
          id: rule.id,
          targetProject: nextTargetProject,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to change target project");
      const sourceLabel = rule.sourceProject === "ALL" ? "All Projects" : rule.sourceProject;
      showNotice(
        `Auto target updated: ${sourceLabel} ab "${nextTargetProject}" me push hoga.`,
        "ok"
      );
      clearClientCache("cross-pitch-mappings");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Failed to change target", "err");
    } finally {
      setAutoBusyId(null);
    }
  };

  const handleToggleAutoRule = async (rule: AutoCrossPitchRuleRow) => {
    const nextEnabled = !rule.isEnabled;
    setAutoBusyId(rule.id);
    setNotice(null);
    try {
      const res = await fetch("/api/cross-pitch-mappings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle_auto_rule",
          id: rule.id,
          isEnabled: nextEnabled,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Failed to toggle auto rule");
      const label = platformLabelMap.get(rule.platformKey.toUpperCase()) ?? rule.platformKey;
      showNotice(
        nextEnabled
          ? `Auto Cross-Pitch ON for ${label} -> ${rule.targetProject}.`
          : `Auto Cross-Pitch OFF (Paused) for ${label}.`,
        "ok"
      );
      clearClientCache("cross-pitch-mappings");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Failed to toggle rule", "err");
    } finally {
      setAutoBusyId(null);
    }
  };

  const handleDeleteAutoRule = async (rule: AutoCrossPitchRuleRow) => {
    const label = platformLabelMap.get(rule.platformKey.toUpperCase()) ?? rule.platformKey;
    const sourceLabel = rule.sourceProject === "ALL" ? "All Projects" : rule.sourceProject;
    if (
      !window.confirm(
        `Remove Auto Cross-Pitch rule for "${label}" (${sourceLabel}) -> "${rule.targetProject}"?`
      )
    ) {
      return;
    }
    setAutoBusyId(rule.id);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/cross-pitch-mappings?type=auto_rule&id=${encodeURIComponent(rule.id)}`,
        { method: "DELETE" }
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Delete failed");
      showNotice(`Removed Auto Cross-Pitch rule for ${label}.`, "ok");
      clearClientCache("cross-pitch-mappings");
      await loadData(true);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : "Delete failed", "err");
    } finally {
      setAutoBusyId(null);
    }
  };

  const mappings = data?.mappings ?? [];
  const totalSynced = mappings.reduce((s, m) => s + (m.stats?.synced ?? 0), 0);
  const totalFailed = mappings.reduce((s, m) => s + (m.stats?.failed ?? 0), 0);
  const activeCount = mappings.filter((m) => m.isActive).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#F0CFA3] bg-[#FFF5E8] px-4 py-3 text-xs text-[#7A4409]">
        <div>
          <strong className="text-[#2E3133]">Cross-Pitch Target Mapping (1-Time Rule):</strong>{" "}
          Lead Dashboard me kisi project ki lead ko dusre target project me push karne ke liye
          yahan mapping set karein.
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={masterBusy || loading}
            onClick={() => void handleToggleMasterAuto()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
              autoMasterEnabled
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669] hover:bg-[#D1FAE5]"
                : "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48] hover:bg-[#FFE4E6]"
            }`}
            title="Master switch for Platform-wise Auto Cross-Pitching"
          >
            <Power className="h-3.5 w-3.5" />
            {masterBusy
              ? "Updating..."
              : autoMasterEnabled
                ? "Auto Cross-Pitch: ON"
                : "Auto Cross-Pitch: OFF"}
          </button>
          <Link
            href="/lead-dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#F0CFA3] bg-white px-3 py-1.5 font-semibold text-[#B8660C] hover:bg-[#FAF8F3]"
          >
            Open Lead Dashboard
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadData(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3 py-1.5 font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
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
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {loading && !data ? (
        <KpiGridSkeleton count={4} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
              Target Projects Mapped
            </div>
            <div className="mt-2 text-3xl font-bold text-[#2E3133] tabular-nums">
              {mappings.length}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              1 unique mapping per target project
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
              Active Mappings
            </div>
            <div className="mt-2 text-3xl font-bold text-[#059669] tabular-nums">
              {activeCount}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">Ready for single &amp; bulk push</div>
          </div>

          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
              Leads Cross-Pitched
            </div>
            <div className="mt-2 text-3xl font-bold text-[#D97D16] tabular-nums">
              {totalSynced}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              One-time ERP synced &amp; locked
            </div>
          </div>

          <div className="rounded-xl border border-[#E5E0D5] bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
              Failed / Retryable
            </div>
            <div className="mt-2 text-3xl font-bold text-[#E11D48] tabular-nums">
              {totalFailed}
            </div>
            <div className="mt-1 text-xs text-[#666A6E]">
              Only ERP success locks 1-time rule
            </div>
          </div>
        </div>
      )}

      <SectionCard
        title="Platform & Project-Wise Auto Cross-Pitch (Automatic Mode)"
        subtitle="Select Platform, Source Project (lead origin), and Target Project (destination). You can change targets or toggle ON/OFF anytime."
        right={
          <button
            type="button"
            disabled={masterBusy || loading}
            onClick={() => void handleToggleMasterAuto()}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50 ${
              autoMasterEnabled
                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669] hover:bg-[#D1FAE5]"
                : "border-[#E5E0D5] bg-[#F5F2EB] text-[#666A6E] hover:bg-[#EDE8DD]"
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            {autoMasterEnabled ? "Master ON (Live)" : "Master OFF (Paused)"}
          </button>
        }
      >
        <form onSubmit={(e) => void handleSaveAutoRule(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#2E3133]">
                Select Platform <span className="text-[#E11D48]">*</span>
              </label>
              <select
                value={autoPlatformKey}
                onChange={(e) => setAutoPlatformKey(e.target.value)}
                className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-sm text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
              >
                <option value="">Choose Platform...</option>
                {platformOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#2E3133]">
                Source Project (Lead From)
              </label>
              <select
                value={autoSourceProject}
                onChange={(e) => setAutoSourceProject(e.target.value)}
                className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-sm text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
              >
                <option value="ALL">All Projects (Any Source Project)</option>
                {projectOptions.map((proj) => (
                  <option key={proj} value={proj}>
                    {proj}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#2E3133]">
                Auto Target Project (Push To) <span className="text-[#E11D48]">*</span>
              </label>
              <select
                value={autoTargetProject}
                onChange={(e) => setAutoTargetProject(e.target.value)}
                className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-sm text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
              >
                <option value="">Select Mapped Target Project...</option>
                {activeMappingsForAuto.map((m) => (
                  <option
                    key={m.id}
                    value={m.targetProject}
                    disabled={
                      autoSourceProject !== "ALL" &&
                      m.targetProject.toLowerCase() === autoSourceProject.toLowerCase()
                    }
                  >
                    {m.targetProject} ({m.erpSourceName})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={autoSubmitting || activeMappingsForAuto.length === 0}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#B8660C] disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
                {autoSubmitting ? "Saving Rule..." : "Enable Auto Cross-Pitch"}
              </button>
            </div>
          </div>

          {activeMappingsForAuto.length === 0 && (
            <div className="rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3 py-2 text-xs text-[#7A4409]">
              Pehle niche &ldquo;Add Cross-Pitch Target Project Mapping&rdquo; me kam se kam ek
              Target Project map karein, fir use yahan Auto mode ke liye select kar sakte hain.
            </div>
          )}

          {autoRules.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-[#E5E0D5]">
              <table className="w-full min-w-[780px] text-left text-[13px]">
                <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                  <tr>
                    <th className="px-3 py-2.5">Platform</th>
                    <th className="px-3 py-2.5">Source Project</th>
                    <th className="px-3 py-2.5">Auto Target Project (Change Anytime)</th>
                    <th className="px-3 py-2.5">Auto Status</th>
                    <th className="px-3 py-2.5">Active Since</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E0D5] bg-white">
                  {autoRules.map((rule) => {
                    const platformLabel =
                      platformLabelMap.get(rule.platformKey.toUpperCase()) ?? rule.platformKey;
                    const busy = autoBusyId === rule.id;
                    const effectivelyActive = autoMasterEnabled && rule.isEnabled;
                    const isAllSource = rule.sourceProject === "ALL";
                    return (
                      <tr key={rule.id} className="hover:bg-[#FAF8F3]">
                        <td className="px-3 py-2.5 font-semibold text-[#2E3133]">
                          <div>{platformLabel}</div>
                          <div className="font-mono text-[10px] font-normal text-[#666A6E]">
                            {rule.platformKey}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-xs">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-semibold ${
                              isAllSource
                                ? "border-[#E5E0D5] bg-[#F5F2EB] text-[#666A6E]"
                                : "border-[#C7D2FE] bg-[#EEF2FF] text-[#4338CA]"
                            }`}
                          >
                            {isAllSource ? "All Projects" : rule.sourceProject}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-xs font-semibold text-[#D97D16]">
                          <div className="flex items-center gap-1.5">
                            <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                            <select
                              value={rule.targetProject}
                              disabled={busy}
                              onChange={(e) =>
                                void handleChangeAutoRuleTarget(rule, e.target.value)
                              }
                              className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1 text-xs font-semibold text-[#D97D16] focus:border-[#D97D16] focus:outline-none disabled:opacity-50"
                            >
                              {activeMappingsForAuto.map((m) => (
                                <option
                                  key={m.id}
                                  value={m.targetProject}
                                  disabled={
                                    !isAllSource &&
                                    m.targetProject.toLowerCase() ===
                                      rule.sourceProject.toLowerCase()
                                  }
                                >
                                  {m.targetProject}
                                </option>
                              ))}
                              {!activeMappingsForAuto.some(
                                (m) =>
                                  m.targetProject.toLowerCase() ===
                                  rule.targetProject.toLowerCase()
                              ) && (
                                <option value={rule.targetProject}>
                                  {rule.targetProject} (Inactive Mapping)
                                </option>
                              )}
                            </select>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleAutoRule(rule)}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                              effectivelyActive
                                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669] hover:bg-[#D1FAE5]"
                                : rule.isEnabled
                                  ? "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
                                  : "border-[#E5E0D5] bg-[#F5F2EB] text-[#666A6E] hover:bg-[#EDE8DD]"
                            }`}
                          >
                            <Power className="h-3 w-3" />
                            {effectivelyActive
                              ? "Auto ON"
                              : rule.isEnabled
                                ? "Rule ON (Master Paused)"
                                : "Auto OFF"}
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-[#666A6E] tabular-nums">
                          {new Date(rule.enabledAt).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteAutoRule(rule)}
                            className="inline-flex items-center gap-1 rounded border border-[#FECDD3] bg-[#FFF1F2] px-2 py-1 text-xs font-semibold text-[#E11D48] hover:bg-[#FFE4E6] disabled:opacity-50"
                            title="Delete Auto Rule"
                          >
                            <Trash2 className="h-3 w-3" />
                            Delete
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-[11px] text-[#666A6E]">
            Safety Guard: Specific Source Project rule (jaise EKA &rarr; Ernika) sabse pehle match
            hota hai, uske baad &ldquo;All Projects&rdquo; fallback. Table se aap Target Project ya
            ON/OFF kabhi bhi change kar sakte hain — purani leads flood nahi hongi (72h window) aur
            strict 1-Time lock lagaa rahega.
          </p>
        </form>
      </SectionCard>

      <SectionCard
        title="Add Cross-Pitch Target Project Mapping"
        subtitle="Set manual ERP Source Name & Description per target project. ERP Source defaults to Digital Marketing."
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#2E3133]">
                Target Project <span className="text-[#E11D48]">*</span>
              </label>
              <select
                value={targetProject}
                onChange={(e) => setTargetProject(e.target.value)}
                className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-sm text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
              >
                <option value="">Select Target Project...</option>
                {projectOptions.map((proj) => {
                  const already = mappedProjectMap.has(proj.toLowerCase());
                  return (
                    <option key={proj} value={proj}>
                      {proj}
                      {already ? " (Already Mapped)" : ""}
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#2E3133]">
                ERP Source (field31228)
              </label>
              <input
                type="text"
                value={erpSource}
                onChange={(e) => setErpSource(e.target.value)}
                placeholder="Digital Marketing"
                className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-sm text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#2E3133]">
                ERP Source Name (field31229) <span className="text-[#E11D48]">*</span>
              </label>
              <input
                type="text"
                value={erpSourceName}
                onChange={(e) => setErpSourceName(e.target.value)}
                placeholder="e.g. Meta_Ernika_CrossPitch"
                className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-sm text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#2E3133]">
                ERP Source Description (field31230)
              </label>
              <input
                type="text"
                value={erpSourceDescription}
                onChange={(e) => setErpSourceDescription(e.target.value)}
                placeholder="e.g. CrossPitch_Ernika@F@FACEBOOK"
                className="w-full rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-sm text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
              />
            </div>
          </div>

          {selectedAlreadyMapped && (
            <div className="flex items-center gap-2 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3 py-2 text-xs font-semibold text-[#B8660C]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                Already mapped: &ldquo;{selectedAlreadyMapped.targetProject}&rdquo; ki mapping
                pehle se bani hai ({selectedAlreadyMapped.erpSourceName}). Niche table se edit
                karein.
              </span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-[#666A6E]">
              Note: Cross-pitch karte waqt StrategicERP ko sirf target project aur yeh source
              fields bheje jaate hain — purane project ka naam comments me nahi jaata.
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#B8660C] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {submitting ? "Saving..." : "Add Cross-Pitch Mapping"}
            </button>
          </div>
        </form>
      </SectionCard>

      <SectionCard
        title="Configured Target Project Mappings"
        subtitle="Each target project can have one active Cross-Pitch ERP mapping."
      >
        {loading && !data ? (
          <TableSkeleton rows={5} cols={6} />
        ) : mappings.length === 0 ? (
          <EmptyState
            title="No Cross-Pitch mappings configured yet"
            description="Add a mapping above for target projects like Guru Punvaanii Ernika so you can cross-pitch leads from Lead Dashboard."
          />
        ) : (
          <HorizontalScrollTable watchKey={mappings.length}>
            <table className="w-full min-w-[960px] text-left text-[13px]">
              <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-xs font-semibold uppercase tracking-wide text-[#666A6E]">
                <tr>
                  <th className="px-3 py-3">Target Project</th>
                  <th className="px-3 py-3">ERP Source (31228)</th>
                  <th className="px-3 py-3">ERP Source Name (31229)</th>
                  <th className="px-3 py-3">ERP Source Desc (31230)</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-right">Pushed</th>
                  <th className="px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E0D5]">
                {mappings.map((row) => {
                  const isEditing = editingId === row.id && editDraft !== null;
                  return (
                    <tr key={row.id} className="hover:bg-[#FAF8F3]">
                      <td className="px-3 py-3 font-semibold text-[#2E3133]">
                        <div className="flex items-center gap-2">
                          <ArrowLeftRight className="h-3.5 w-3.5 text-[#D97D16]" />
                          <span>{row.targetProject}</span>
                        </div>
                      </td>

                      <td className="px-3 py-3 text-xs text-[#2E3133]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editDraft.erpSource}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, erpSource: e.target.value })
                            }
                            className="w-full rounded border border-[#E5E0D5] bg-white px-2 py-1 text-xs"
                          />
                        ) : (
                          row.erpSource
                        )}
                      </td>

                      <td className="px-3 py-3 font-mono text-xs text-[#2E3133]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editDraft.erpSourceName}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, erpSourceName: e.target.value })
                            }
                            className="w-full rounded border border-[#E5E0D5] bg-white px-2 py-1 font-mono text-xs"
                          />
                        ) : (
                          row.erpSourceName
                        )}
                      </td>

                      <td className="px-3 py-3 font-mono text-xs text-[#666A6E]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editDraft.erpSourceDescription}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                erpSourceDescription: e.target.value,
                              })
                            }
                            className="w-full rounded border border-[#E5E0D5] bg-white px-2 py-1 font-mono text-xs"
                          />
                        ) : (
                          row.erpSourceDescription || "—"
                        )}
                      </td>

                      <td className="px-3 py-3">
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() => void handleToggleActive(row)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                            row.isActive
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]"
                              : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]"
                          }`}
                        >
                          {row.isActive ? "Active" : "Paused"}
                        </button>
                      </td>

                      <td className="px-3 py-3 text-right text-xs tabular-nums">
                        <span className="font-bold text-[#059669]">
                          {row.stats?.synced ?? 0}
                        </span>
                        {(row.stats?.failed ?? 0) > 0 && (
                          <span className="ml-1.5 text-[#E11D48]">
                            ({row.stats.failed} failed)
                          </span>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busyId === row.id}
                              onClick={() => void handleSaveEdit(row)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#D97D16] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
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
                              className="rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1 text-xs font-semibold text-[#666A6E] hover:bg-[#F9F8F6]"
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
                              aria-label={`Delete mapping for ${row.targetProject}`}
                              className="inline-flex items-center rounded-lg border border-[#FECDD3] bg-[#FFF1F2] p-1.5 text-[#E11D48] hover:bg-rose-100 disabled:opacity-50"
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

      <SectionCard
        title="Recent Cross-Pitch Log (Dashboard Only)"
        subtitle="Audit log of which leads were cross-pitched and to which target project (internal tracking only, never sent to ERP)."
      >
        {(data?.recentRecords ?? []).length === 0 ? (
          <EmptyState
            title="No leads cross-pitched yet"
            description="Go to Lead Dashboard, filter by project, and use single or bulk Cross-Pitch."
          />
        ) : (
          <HorizontalScrollTable watchKey={data?.recentRecords.length ?? 0}>
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-[#E5E0D5] bg-[#FAF8F3] text-[11px] font-semibold uppercase tracking-wide text-[#666A6E]">
                <tr>
                  <th className="px-3 py-2.5">Lead ID</th>
                  <th className="px-3 py-2.5">Original Project (Local)</th>
                  <th className="px-3 py-2.5">Target Project (Sent)</th>
                  <th className="px-3 py-2.5">ERP Source Name</th>
                  <th className="px-3 py-2.5">ERP Status</th>
                  <th className="px-3 py-2.5">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E0D5]">
                {(data?.recentRecords ?? []).map((rec) => (
                  <tr key={rec.id} className="hover:bg-[#FAF8F3]">
                    <td className="px-3 py-2.5 font-mono text-[#2E3133]">
                      {rec.leadgenId ?? rec.leadKey}
                    </td>
                    <td className="px-3 py-2.5 text-[#666A6E]">
                      {rec.fromProject ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-[#B8660C]">
                      {rec.targetProject}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[#2E3133]">
                      {rec.erpSourceName}
                    </td>
                    <td className="px-3 py-2.5">
                      {rec.erpStatus === "SYNCED" ? (
                        <span className="inline-flex rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-bold text-[#059669]">
                          LOCKED • SYNCED {rec.erpLeadId ? `(${rec.erpLeadId})` : ""}
                        </span>
                      ) : (
                        <span
                          className="inline-flex rounded-full border border-[#FECDD3] bg-[#FFF1F2] px-2 py-0.5 text-[10px] font-bold text-[#E11D48]"
                          title={rec.erpError ?? undefined}
                        >
                          {rec.erpStatus}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[#666A6E]">
                      {new Date(rec.crossPitchedAt ?? rec.updatedAt).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </HorizontalScrollTable>
        )}
      </SectionCard>
    </div>
  );
}
