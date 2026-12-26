"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  FolderPlus,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { CrossPitchMappingTab } from "@/components/leadflow/CrossPitchMappingTab";

interface ErpProjectItem {
  id: string;
  name: string;
}

interface FormMappingRow {
  id: string;
  pageId: string;
  pageName: string | null;
  formId: string;
  formName: string | null;
  formCreatedTime: string | null;
  projectName: string | null;
  erpSource: string | null;
  erpSourceName: string | null;
  erpSourceDescription: string | null;
  erpEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

interface DraftValues {
  projectName: string;
  erpSource: string;
  erpSourceName: string;
  erpSourceDescription: string;
  erpEnabled: boolean;
}

const KNOWN_PROJECTS = [
  "Guru Punvaanii EKA",
  "Guru Punvaanii Eureka",
  "Guru Punvaanii Elegance",
  "Guru Punvaanii Ernika",
  "Guru Punvaanii Exotica",
  "Guru Punvaanii Elanza",
];

const KNOWN_SOURCES = ["Digital Marketing", "Facebook Lead Ads", "Meta Lead Ad"];

function suggestMappingFromForm(formName: string | null): Partial<DraftValues> {
  const name = (formName ?? "").trim();
  const upper = name.toUpperCase();

  let projectName = "";
  if (upper.includes("EKA")) projectName = "Guru Punvaanii EKA";
  else if (upper.includes("EUREKA")) projectName = "Guru Punvaanii Eureka";
  else if (upper.includes("ELEGANCE")) projectName = "Guru Punvaanii Elegance";
  else if (upper.includes("ERNIKA")) projectName = "Guru Punvaanii Ernika";
  else if (upper.includes("EXOTICA")) projectName = "Guru Punvaanii Exotica";
  else if (upper.includes("ELANZA")) projectName = "Guru Punvaanii Elanza";

  const cleanedSlug = name
    .replace(/\s*\|\s*/g, "_")
    .replace(/\s*\/\s*/g, "_")
    .replace(/[^a-zA-Z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");

  return {
    projectName,
    erpSource: "Digital Marketing",
    erpSourceName: cleanedSlug ? `Meta_${cleanedSlug}` : "",
    erpSourceDescription: name ? `${name}@F@FACEBOOK` : "",
  };
}

function isRowMapped(row: FormMappingRow): boolean {
  return Boolean(
    row.projectName?.trim() &&
      row.erpSource?.trim() &&
      row.erpSourceName?.trim()
  );
}

export default function FormMappingPage() {
  const pathname = usePathname();
  const isEmbedOnly = pathname === "/embed" || pathname.startsWith("/embed/");
  const [activeTab, setActiveTab] = useState<"forms" | "cross-pitch">("forms");
  const effectiveTab: "forms" | "cross-pitch" = isEmbedOnly ? "forms" : activeTab;
  const [rows, setRows] = useState<FormMappingRow[]>([]);

  useEffect(() => {
    if (isEmbedOnly) {
      return;
    }
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tab") === "cross-pitch") {
        setActiveTab("cross-pitch");
      }
    } catch {
      // Ignore query parse error
    }
    const onTabEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{ tab?: "forms" | "cross-pitch" }>;
      if (custom.detail?.tab) {
        setActiveTab(custom.detail.tab);
      }
    };
    window.addEventListener("leadflow:form-mapping-tab", onTabEvent);
    return () => window.removeEventListener("leadflow:form-mapping-tab", onTabEvent);
  }, [isEmbedOnly]);
  const [drafts, setDrafts] = useState<Record<string, DraftValues>>({});
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedFlashId, setSavedFlashId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING" | "MAPPED">("ALL");
  const [banner, setBanner] = useState<{ type: "info" | "warn"; text: string } | null>(null);
  const [projects, setProjects] = useState<ErpProjectItem[]>([]);
  const [showManageProjects, setShowManageProjects] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [addingProject, setAddingProject] = useState(false);
  const [pendingProjectRowId, setPendingProjectRowId] = useState<string | null>(null);

  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const syncingScrollRef = useRef(false);
  const [tableScrollWidth, setTableScrollWidth] = useState(1250);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollIndicators = useCallback(() => {
    const el = tableScrollRef.current;
    const tbl = tableRef.current;
    if (tbl) {
      setTableScrollWidth(tbl.scrollWidth);
    }
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollIndicators();
    window.addEventListener("resize", updateScrollIndicators);
    return () => window.removeEventListener("resize", updateScrollIndicators);
  }, [rows, loading, search, statusFilter, updateScrollIndicators]);

  const handleTopScroll = () => {
    if (syncingScrollRef.current) return;
    const top = topScrollRef.current;
    const main = tableScrollRef.current;
    if (!top || !main) return;
    syncingScrollRef.current = true;
    main.scrollLeft = top.scrollLeft;
    updateScrollIndicators();
    requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  };

  const handleTableScroll = () => {
    if (syncingScrollRef.current) return;
    const top = topScrollRef.current;
    const main = tableScrollRef.current;
    if (!top || !main) return;
    syncingScrollRef.current = true;
    top.scrollLeft = main.scrollLeft;
    updateScrollIndicators();
    requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  };

  const scrollHorizontally = (delta: number) => {
    const main = tableScrollRef.current;
    if (!main) return;
    main.scrollBy({ left: delta, behavior: "smooth" });
  };

  const hydrateDrafts = (list: FormMappingRow[]) => {
    const next: Record<string, DraftValues> = {};
    for (const r of list) {
      next[r.formId] = {
        projectName: r.projectName ?? "",
        erpSource: r.erpSource ?? "Digital Marketing",
        erpSourceName: r.erpSourceName ?? "",
        erpSourceDescription: r.erpSourceDescription ?? "",
        erpEnabled: r.erpEnabled,
      };
    }
    setDrafts(next);
  };

  const loadForms = useCallback(async (syncFromMeta: boolean) => {
    if (syncFromMeta) setSyncing(true);
    else setLoading(true);

    try {
      const res = await fetch(`/api/form-mappings?sync=${syncFromMeta ? "true" : "false"}`);
      const text = await res.text();
      let json: {
        mappings?: FormMappingRow[];
        syncedCount?: number;
        newFormsCount?: number;
        syncWarning?: string | null;
        error?: string;
      } = {};
      try {
        json = text ? (JSON.parse(text) as typeof json) : {};
      } catch {
        throw new Error(
          `Server error (${res.status}). If the local dev server is running, restart it with npm run dev.`
        );
      }

      if (!res.ok) {
        setBanner({ type: "warn", text: json.error ?? "Failed to load form mappings." });
        return;
      }

      const list = json.mappings ?? [];
      setRows(list);
      hydrateDrafts(list);

      if (json.syncWarning) {
        setBanner({
          type: "warn",
          text: `Saved forms loaded, but Meta auto-sync reported: ${json.syncWarning}`,
        });
      } else if (syncFromMeta) {
        setBanner({
          type: "info",
          text:
            (json.newFormsCount ?? 0) > 0
              ? `Synced ${json.syncedCount ?? 0} forms from Meta — ${json.newFormsCount} new form(s) added to the top.`
              : `Synced ${json.syncedCount ?? 0} forms from Meta (latest forms on top).`,
        });
      }
    } catch (err) {
      setBanner({
        type: "warn",
        text: err instanceof Error ? err.message : "Failed to load form mappings",
      });
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  const loadProjects = useCallback(async () => {
    try {
      const res = await fetch("/api/erp-projects");
      if (!res.ok) return;
      const json = (await res.json()) as { projects?: ErpProjectItem[] };
      setProjects(json.projects ?? []);
    } catch {
      // Fallback handled by projectSuggestions merge
    }
  }, []);

  useEffect(() => {
    void loadProjects();
    void loadForms(true);
  }, [loadForms, loadProjects]);

  const handleAddProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectName.trim();
    if (!trimmed) return;
    setAddingProject(true);
    try {
      const res = await fetch("/api/erp-projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const json = (await res.json()) as { project?: ErpProjectItem; error?: string };
      if (!res.ok || !json.project) {
        throw new Error(json.error ?? "Failed to add project");
      }
      const created = json.project;
      setProjects((prev) =>
        prev.some((p) => p.name === created.name)
          ? prev
          : [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
      );
      if (pendingProjectRowId) {
        updateDraft(pendingProjectRowId, { projectName: created.name });
        setPendingProjectRowId(null);
      }
      setNewProjectName("");
      setBanner({
        type: "info",
        text: `Project "${created.name}" added to the dropdown list.`,
      });
    } catch (err) {
      setBanner({
        type: "warn",
        text: err instanceof Error ? err.message : "Failed to add project",
      });
    } finally {
      setAddingProject(false);
    }
  };

  const handleDeleteProject = async (proj: ErpProjectItem) => {
    try {
      const res = await fetch(`/api/erp-projects?id=${encodeURIComponent(proj.id)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setProjects((prev) => prev.filter((p) => p.id !== proj.id));
      }
    } catch {
      // Ignore transient delete errors
    }
  };

  const updateDraft = (formId: string, patch: Partial<DraftValues>) => {
    setDrafts((prev) => ({
      ...prev,
      [formId]: {
        ...(prev[formId] ?? {
          projectName: "",
          erpSource: "Digital Marketing",
          erpSourceName: "",
          erpSourceDescription: "",
          erpEnabled: true,
        }),
        ...patch,
      },
    }));
  };

  const handleAutoFill = (row: FormMappingRow) => {
    const suggested = suggestMappingFromForm(row.formName);
    const current = drafts[row.formId];
    updateDraft(row.formId, {
      projectName: current?.projectName || suggested.projectName || "",
      erpSource: current?.erpSource || suggested.erpSource || "Digital Marketing",
      erpSourceName: current?.erpSourceName || suggested.erpSourceName || "",
      erpSourceDescription:
        current?.erpSourceDescription || suggested.erpSourceDescription || "",
    });
  };

  const handleSaveRow = async (row: FormMappingRow) => {
    const draft = drafts[row.formId];
    if (!draft) return;

    if (!draft.projectName.trim() || !draft.erpSource.trim() || !draft.erpSourceName.trim()) {
      setBanner({
        type: "warn",
        text: `To save "${row.formName ?? row.formId}", please fill Project Name, ERP Source, and ERP Source Name.`,
      });
      return;
    }

    // Auto-enable ERP push the first time a form is mapped (unless user toggled it off after mapping)
    const shouldEnableErp = !isRowMapped(row) ? true : draft.erpEnabled;

    setSavingId(row.formId);
    try {
      const res = await fetch("/api/form-mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          formId: row.formId,
          pageId: row.pageId,
          pageName: row.pageName,
          formName: row.formName,
          formCreatedTime: row.formCreatedTime,
          projectName: draft.projectName.trim(),
          erpSource: draft.erpSource.trim(),
          erpSourceName: draft.erpSourceName.trim(),
          erpSourceDescription: draft.erpSourceDescription.trim(),
          erpEnabled: shouldEnableErp,
        }),
      });
      const json = (await res.json()) as {
        mapping?: FormMappingRow;
        retriedSkipped?: {
          total: number;
          synced: number;
          queued: number;
          failed: number;
        };
        error?: string;
      };
      if (!res.ok || !json.mapping) {
        throw new Error(json.error ?? "Save failed");
      }

      const saved = json.mapping;
      setRows((prev) => prev.map((r) => (r.formId === saved.formId ? saved : r)));
      updateDraft(row.formId, { erpEnabled: saved.erpEnabled });
      setSavedFlashId(row.formId);
      setTimeout(() => setSavedFlashId((curr) => (curr === row.formId ? null : curr)), 2500);

      const retried = json.retriedSkipped;
      let retriedSuffix = "";
      if (retried && retried.total > 0) {
        const parts: string[] = [];
        if (retried.synced > 0) parts.push(`${retried.synced} synced`);
        if (retried.queued > 0) parts.push(`${retried.queued} queued`);
        if (retried.failed > 0) parts.push(`${retried.failed} failed`);
        retriedSuffix = ` Auto-retried ${retried.total} previously skipped lead(s) (${parts.join(", ")}).`;
      }

      setBanner({
        type: "info",
        text: `Saved ERP mapping for "${saved.formName ?? saved.formId}" (${saved.projectName} → ${saved.erpSourceName}).${retriedSuffix}`,
      });
    } catch (err) {
      setBanner({
        type: "warn",
        text: err instanceof Error ? err.message : "Failed to save row",
      });
    } finally {
      setSavingId(null);
    }
  };

  const stats = useMemo(() => {
    const mapped = rows.filter(isRowMapped).length;
    const erpActive = rows.filter((r) => r.erpEnabled && isRowMapped(r)).length;
    return {
      total: rows.length,
      mapped,
      pending: rows.length - mapped,
      erpActive,
    };
  }, [rows]);

  const projectSuggestions = useMemo(() => {
    const set = new Set<string>(
      projects.length > 0 ? projects.map((p) => p.name) : KNOWN_PROJECTS
    );
    for (const r of rows) {
      if (r.projectName?.trim()) set.add(r.projectName.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [projects, rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      const mapped = isRowMapped(r);
      if (statusFilter === "MAPPED" && !mapped) return false;
      if (statusFilter === "PENDING" && mapped) return false;
      if (!q) return true;
      return (
        (r.formName ?? "").toLowerCase().includes(q) ||
        r.formId.toLowerCase().includes(q) ||
        (r.projectName ?? "").toLowerCase().includes(q) ||
        (r.erpSource ?? "").toLowerCase().includes(q) ||
        (r.erpSourceName ?? "").toLowerCase().includes(q) ||
        (r.erpSourceDescription ?? "").toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  return (
    <div className="space-y-6">
      <datalist id="erp-project-suggestions">
        {projectSuggestions.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      <datalist id="erp-source-suggestions">
        {KNOWN_SOURCES.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[#2E3133] sm:text-[30px]">
            {effectiveTab === "cross-pitch"
              ? "Cross-Pitch Mapping (Project → ERP)"
              : "Form Mapping (Meta → ERP)"}
          </h1>
          <p className="mt-1 text-sm text-[#666A6E]">
            {effectiveTab === "cross-pitch" ? (
              <>
                Configure target-project{" "}
                <strong className="text-[#2E3133]">ERP Source (Digital Marketing)</strong>,{" "}
                <strong className="text-[#2E3133]">ERP Source Name</strong>, and{" "}
                <strong className="text-[#2E3133]">ERP Source Description</strong> for one-time
                Cross-Pitch pushes.
              </>
            ) : (
              <>
                All Meta Lead Forms auto-sync in latest-first order. Map each form&apos;s exact{" "}
                <strong className="text-[#2E3133]">Project Name</strong>,{" "}
                <strong className="text-[#2E3133]">ERP Source</strong>,{" "}
                <strong className="text-[#2E3133]">ERP Source Name</strong>, and{" "}
                <strong className="text-[#2E3133]">ERP Source Description</strong>.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isEmbedOnly && (
            <select
              aria-label="Mapping mode"
              value={effectiveTab}
              onChange={(e) => {
                const next = e.target.value as "forms" | "cross-pitch";
                setActiveTab(next);
                window.history.replaceState(
                  null,
                  "",
                  next === "cross-pitch" ? "/form-mapping?tab=cross-pitch" : "/form-mapping"
                );
                window.dispatchEvent(
                  new CustomEvent("leadflow:form-mapping-tab", { detail: { tab: next } })
                );
              }}
              className="rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-3 py-2 text-xs font-bold text-[#7A4409] focus:border-[#D97D16] focus:outline-none"
            >
              <option value="forms">Form Mapping ({rows.length})</option>
              <option value="cross-pitch">Cross-Pitch Mapping</option>
            </select>
          )}

          <button
            type="button"
            onClick={() => setShowManageProjects((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E0D5] bg-white px-3.5 py-2 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6]"
          >
            <FolderPlus className="h-3.5 w-3.5 text-[#D97D16]" />
            + Add / Manage Projects ({projectSuggestions.length})
          </button>
          {effectiveTab === "forms" && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void loadForms(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#B8660C] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing Meta Forms..." : "Sync Meta Forms Now"}
            </button>
          )}
        </div>
      </div>

      {showManageProjects && (
        <div className="rounded-xl border border-[#F0CFA3] bg-[#FFFDF8] p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[#2E3133]">
                Project Dropdown List Manager
              </div>
              <div className="text-[11px] text-[#666A6E]">
                Add a new project — it immediately appears in every row&apos;s Project Name dropdown.
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowManageProjects(false);
                setPendingProjectRowId(null);
              }}
              className="rounded p-1 text-[#666A6E] hover:bg-[#F9F8F6]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleAddProject(e)} className="flex flex-wrap gap-2">
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="Enter new Project Name (e.g. Guru Punvaanii Enclave)..."
              className="min-w-[260px] flex-1 rounded-lg border border-[#E5E0D5] bg-white px-3 py-2 text-xs text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
            />
            <button
              type="submit"
              disabled={addingProject || !newProjectName.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#D97D16] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B8660C] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {addingProject ? "Adding..." : "Add to Dropdown"}
            </button>
          </form>

          {projects.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {projects.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E0D5] bg-white px-3 py-1 text-xs font-medium text-[#2E3133]"
                >
                  {p.name}
                  <button
                    type="button"
                    onClick={() => void handleDeleteProject(p)}
                    title={`Remove ${p.name}`}
                    className="rounded-full p-0.5 text-[#666A6E] hover:bg-[#FFF1F2] hover:text-[#E11D48]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {banner && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium ${
            banner.type === "warn"
              ? "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]"
              : "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]"
          }`}
        >
          {banner.type === "warn" ? (
            <AlertCircle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {effectiveTab === "cross-pitch" ? (
        <CrossPitchMappingTab externalProjects={projectSuggestions} />
      ) : (
        <>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => setStatusFilter("ALL")}
          className={`gp-card p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${
            statusFilter === "ALL"
              ? "!border-[#D97D16] !bg-[#FFF5E8] ring-2 ring-[#D97D16]/20"
              : "hover:border-[#F0CFA3]"
          }`}
        >
          <div className="text-xs font-semibold text-[#666A6E]">Total Meta Forms</div>
          <div className="mt-1.5 text-2xl font-bold text-[#2E3133] tabular-nums">{stats.total}</div>
          <div className="mt-1 text-xs text-[#666A6E]">Latest Meta forms on top</div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "MAPPED" ? "ALL" : "MAPPED")}
          className={`gp-card p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${
            statusFilter === "MAPPED"
              ? "!border-emerald-500 !bg-[#ECFDF5] ring-2 ring-emerald-500/20"
              : "hover:border-emerald-300"
          }`}
        >
          <div className="text-xs font-semibold text-[#059669]">ERP Mapped</div>
          <div className="mt-1.5 text-2xl font-bold text-[#059669] tabular-nums">{stats.mapped}</div>
          <div className="mt-1 text-xs text-[#666A6E]">Ready for ERP lead insert</div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "PENDING" ? "ALL" : "PENDING")}
          className={`gp-card p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${
            statusFilter === "PENDING"
              ? "!border-[#D97D16] !bg-[#FFF5E8] ring-2 ring-[#D97D16]/20"
              : "hover:border-[#F0CFA3]"
          }`}
        >
          <div className="text-xs font-semibold text-[#B8660C]">Pending ERP Mapping</div>
          <div className="mt-1.5 text-2xl font-bold text-[#D97D16] tabular-nums">{stats.pending}</div>
          <div className="mt-1 text-xs text-[#666A6E]">Click to filter unmapped forms</div>
        </button>

        <div className="gp-card !border-[#A7F3D0] !bg-[#ECFDF5] p-4 text-left">
          <div className="text-xs font-semibold text-[#059669]">Auto-Send to ERP ON</div>
          <div className="mt-1.5 text-2xl font-bold text-[#059669] tabular-nums">{stats.erpActive}</div>
          <div className="mt-1 text-xs text-[#059669]">Only ON forms sync to ERP</div>
        </div>
      </div>

      {/* Search & Filter */}
      <div className="gp-card p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-[260px] flex-1">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#666A6E]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search form name, form ID, project name, ERP source name..."
              className="w-full rounded-lg border border-[#E5E0D5] bg-white py-2 pl-9 pr-3 text-sm text-[#2E3133] placeholder-[#666A6E] focus:border-[#D97D16] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(["ALL", "PENDING", "MAPPED"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  statusFilter === tab
                    ? "border-[#D97D16] bg-[#FFF5E8] text-[#B8660C]"
                    : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E] hover:bg-[#F9F8F6]"
                }`}
              >
                {tab === "ALL" ? "All Forms" : tab === "PENDING" ? "Pending" : "Mapped"}
              </button>
            ))}

            <div className="ml-2 flex items-center gap-1 border-l border-[#E5E0D5] pl-2.5">
              <button
                type="button"
                disabled={!canScrollLeft}
                onClick={() => scrollHorizontally(-320)}
                title="Scroll table left"
                className="inline-flex items-center gap-0.5 rounded-lg border border-[#E5E0D5] bg-[#F9F8F6] px-2.5 py-1.5 text-xs font-semibold text-[#2E3133] hover:bg-[#F9F8F6] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Left
              </button>
              <button
                type="button"
                disabled={!canScrollRight}
                onClick={() => scrollHorizontally(320)}
                title="Scroll table right (Send to ERP & Save)"
                className="inline-flex items-center gap-0.5 rounded-lg border border-[#F0CFA3] bg-[#FFF5E8] px-2.5 py-1.5 text-xs font-semibold text-[#B8660C] hover:bg-[#FDE6C4] disabled:border-[#E5E0D5] disabled:bg-[#F9F8F6] disabled:text-[#666A6E] disabled:opacity-40"
              >
                Right
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Top Synced Horizontal Scrollbar */}
        <div
          ref={topScrollRef}
          onScroll={handleTopScroll}
          className="erp-scroll mb-2 overflow-x-auto rounded border border-[#E5E0D5] bg-[#F9F8F6]"
          aria-label="Top horizontal table scrollbar"
        >
          <div style={{ width: `${tableScrollWidth}px`, height: "1px" }} />
        </div>

        {/* Mapping Table */}
        <div
          ref={tableScrollRef}
          onScroll={handleTableScroll}
          className="erp-scroll max-h-[68vh] overflow-auto rounded-lg border border-[#E5E0D5]"
        >
          <table ref={tableRef} className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-[#E5E0D5] bg-[#F9F8F6] text-[11px] uppercase text-[#666A6E] shadow-2xs">
              <tr>
                <th className="min-w-[240px] px-3 py-2.5">Meta Form (Latest First)</th>
                <th className="min-w-[190px] px-3 py-2.5">Project Name *</th>
                <th className="min-w-[160px] px-3 py-2.5">ERP Source *</th>
                <th className="min-w-[210px] px-3 py-2.5">ERP Source Name *</th>
                <th className="min-w-[230px] px-3 py-2.5">ERP Source Description</th>
                <th className="min-w-[110px] px-3 py-2.5">Send to ERP</th>
                <th className="min-w-[150px] px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E0D5]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-[#666A6E]">
                    Syncing and loading Meta forms...
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-[#666A6E]">
                    No forms match your filter.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const draft = drafts[row.formId] ?? {
                    projectName: row.projectName ?? "",
                    erpSource: row.erpSource ?? "Digital Marketing",
                    erpSourceName: row.erpSourceName ?? "",
                    erpSourceDescription: row.erpSourceDescription ?? "",
                    erpEnabled: row.erpEnabled,
                  };
                  const mapped = isRowMapped(row);
                  const dirty =
                    draft.projectName !== (row.projectName ?? "") ||
                    draft.erpSource !== (row.erpSource ?? "Digital Marketing") ||
                    draft.erpSourceName !== (row.erpSourceName ?? "") ||
                    draft.erpSourceDescription !== (row.erpSourceDescription ?? "") ||
                    draft.erpEnabled !== row.erpEnabled;

                  return (
                    <tr
                      key={row.formId}
                      className={!mapped ? "bg-[#FFFDF8] hover:bg-[#FFF8EC]" : "hover:bg-[#FAF8F3]"}
                    >
                      <td className="px-3 py-3 align-top">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-semibold text-[#2E3133]">
                            {row.formName ?? `Form ${row.formId}`}
                          </div>
                          {mapped ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#059669]">
                              <CheckCircle2 className="h-3 w-3" />
                              Mapped
                            </span>
                          ) : (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#F0CFA3] bg-[#FFF5E8] px-2 py-0.5 text-[10px] font-semibold text-[#B8660C]">
                              <Clock className="h-3 w-3" />
                              Pending
                            </span>
                          )}
                        </div>
                        <div className="mt-1 font-mono text-[11px] text-[#666A6E]">
                          ID: {row.formId}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#666A6E]">
                          {row.formCreatedTime
                            ? `Meta Created: ${new Date(row.formCreatedTime).toLocaleString("en-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}`
                            : `Synced: ${new Date(row.createdAt).toLocaleDateString("en-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              })}`}
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        <select
                          value={draft.projectName}
                          onChange={(e) => {
                            if (e.target.value === "__ADD_NEW__") {
                              setPendingProjectRowId(row.formId);
                              setShowManageProjects(true);
                              return;
                            }
                            updateDraft(row.formId, { projectName: e.target.value });
                          }}
                          className="w-full rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
                        >
                          <option value="">Select Project...</option>
                          {projectSuggestions.map((proj) => (
                            <option key={proj} value={proj}>
                              {proj}
                            </option>
                          ))}
                          <option value="__ADD_NEW__">+ Add New Project...</option>
                        </select>
                      </td>

                      <td className="px-3 py-3 align-top">
                        <input
                          type="text"
                          list="erp-source-suggestions"
                          value={draft.erpSource}
                          onChange={(e) =>
                            updateDraft(row.formId, { erpSource: e.target.value })
                          }
                          placeholder="e.g. Digital Marketing"
                          className="w-full rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
                        />
                      </td>

                      <td className="px-3 py-3 align-top">
                        <input
                          type="text"
                          value={draft.erpSourceName}
                          onChange={(e) =>
                            updateDraft(row.formId, { erpSourceName: e.target.value })
                          }
                          placeholder="e.g. Meta_EKA_Static_Dec_14"
                          className="w-full rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
                        />
                      </td>

                      <td className="px-3 py-3 align-top">
                        <input
                          type="text"
                          value={draft.erpSourceDescription}
                          onChange={(e) =>
                            updateDraft(row.formId, { erpSourceDescription: e.target.value })
                          }
                          placeholder="e.g. EKA | Static | Dec | 14@F@FACEBOOK"
                          className="w-full rounded-lg border border-[#E5E0D5] bg-white px-2.5 py-1.5 text-xs text-[#2E3133] focus:border-[#D97D16] focus:outline-none"
                        />
                      </td>

                      <td className="px-3 py-3 align-top">
                        <button
                          type="button"
                          onClick={() =>
                            updateDraft(row.formId, { erpEnabled: !draft.erpEnabled })
                          }
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            draft.erpEnabled
                              ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669] hover:bg-emerald-100"
                              : "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E] hover:bg-[#E5E0D5]"
                          }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-full ${
                              draft.erpEnabled ? "bg-[#059669]" : "bg-[#666A6E]"
                            }`}
                          />
                          {draft.erpEnabled ? "ON" : "OFF"}
                        </button>
                      </td>

                      <td className="px-3 py-3 text-right align-top">
                        <div className="inline-flex items-center gap-1.5">
                          {(!draft.projectName || !draft.erpSourceName || !draft.erpSourceDescription) && (
                            <button
                              type="button"
                              onClick={() => handleAutoFill(row)}
                              title="Auto-suggest from Meta Form Name"
                              className="inline-flex items-center gap-1 rounded-md border border-[#F0CFA3] bg-[#FFF5E8] px-2 py-1.5 text-[11px] font-medium text-[#B8660C] hover:bg-[#FDE6C4]"
                            >
                              <Sparkles className="h-3 w-3" />
                              Suggest
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={savingId === row.formId}
                            onClick={() => void handleSaveRow(row)}
                            className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                              savedFlashId === row.formId
                                ? "bg-[#059669] text-white"
                                : dirty || !mapped
                                  ? "bg-[#D97D16] text-white hover:bg-[#B8660C]"
                                  : "border border-[#E5E0D5] bg-white text-[#2E3133] hover:bg-[#F9F8F6]"
                            }`}
                          >
                            <Save className="h-3 w-3" />
                            {savingId === row.formId
                              ? "Saving..."
                              : savedFlashId === row.formId
                                ? "Saved"
                                : "Save"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}
    </div>
  );
}
