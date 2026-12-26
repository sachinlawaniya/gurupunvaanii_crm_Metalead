export type MacroLeadStatus = "RAW" | "QUALIFIED" | "DISQUALIFIED" | "CONVERTED";

export type LeadStageValue =
  | "DRAFT"
  | "IN_PROGRESS"
  | "META_QUALIFIED"
  | "PROJECT_QUALIFIED"
  | "JUNK"
  | "SITE_VISITED"
  | "BOOKED"
  | "NOT_INTERESTED";

export interface LeadStageMeta {
  value: LeadStageValue;
  label: string;
  shortLabel: string;
  macroStatus: MacroLeadStatus;
  pushToMeta: boolean;
  defaultCapiEvent: "QualifiedLead" | "Purchase";
  badgeClass: string;
}

export const LEAD_STAGE_LIST: LeadStageMeta[] = [
  {
    value: "DRAFT",
    label: "Draft",
    shortLabel: "Draft",
    macroStatus: "RAW",
    pushToMeta: false,
    defaultCapiEvent: "QualifiedLead",
    badgeClass: "border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]",
  },
  {
    value: "IN_PROGRESS",
    label: "In Progress",
    shortLabel: "In Progress",
    macroStatus: "RAW",
    pushToMeta: false,
    defaultCapiEvent: "QualifiedLead",
    badgeClass: "border-[#F0CFA3] bg-[#FFF5E8] text-[#B8660C]",
  },
  {
    value: "META_QUALIFIED",
    label: "Meta Qualified",
    shortLabel: "MQ",
    macroStatus: "QUALIFIED",
    pushToMeta: true,
    defaultCapiEvent: "QualifiedLead",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-700",
  },
  {
    value: "PROJECT_QUALIFIED",
    label: "Project Qualified",
    shortLabel: "PQ",
    macroStatus: "QUALIFIED",
    pushToMeta: true,
    defaultCapiEvent: "QualifiedLead",
    badgeClass: "border-[#D97D16]/40 bg-[#FFF5E8] text-[#D97D16]",
  },
  {
    value: "JUNK",
    label: "Junk",
    shortLabel: "Junk",
    macroStatus: "DISQUALIFIED",
    pushToMeta: false,
    defaultCapiEvent: "QualifiedLead",
    badgeClass: "border-[#FECDD3] bg-[#FFF1F2] text-[#E11D48]",
  },
  {
    value: "SITE_VISITED",
    label: "Site Visited",
    shortLabel: "Site Visited",
    macroStatus: "CONVERTED",
    pushToMeta: true,
    defaultCapiEvent: "Purchase",
    badgeClass: "border-teal-200 bg-teal-50 text-teal-700",
  },
  {
    value: "BOOKED",
    label: "Booked",
    shortLabel: "Booked",
    macroStatus: "CONVERTED",
    pushToMeta: true,
    defaultCapiEvent: "Purchase",
    badgeClass: "border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]",
  },
  {
    value: "NOT_INTERESTED",
    label: "Not Interested",
    shortLabel: "NI",
    macroStatus: "DISQUALIFIED",
    pushToMeta: false,
    defaultCapiEvent: "QualifiedLead",
    badgeClass: "border-[#E5E0D5] bg-[#F9F8F6] text-[#666A6E]",
  },
];

export const LEAD_STAGE_META_MAP: Record<LeadStageValue, LeadStageMeta> = Object.fromEntries(
  LEAD_STAGE_LIST.map((m) => [m.value, m])
) as Record<LeadStageValue, LeadStageMeta>;

export function isValidLeadStage(val: unknown): val is LeadStageValue {
  return typeof val === "string" && val in LEAD_STAGE_META_MAP;
}

export function stageToMacroStatus(stage: LeadStageValue): MacroLeadStatus {
  return LEAD_STAGE_META_MAP[stage].macroStatus;
}

export function isCapiEligibleStage(stage: LeadStageValue): boolean {
  return LEAD_STAGE_META_MAP[stage].pushToMeta;
}

export function formatLeadStageLabel(stage: LeadStageValue): string {
  return LEAD_STAGE_META_MAP[stage].label;
}

/**
 * Resolves the 8-stage value to display for any lead (including pre-migration leads
 * where `leadStage` may be null) without needing to mutate existing DB rows.
 */
export function resolveDisplayLeadStage(lead: {
  leadStage?: string | null;
  status: MacroLeadStatus;
  erpStatus?: string | null;
  erpLeadStage?: string | null;
  erpAnalysisParam?: string | null;
}): LeadStageValue {
  if (isValidLeadStage(lead.leadStage)) {
    return lead.leadStage;
  }

  const rawErp = (lead.erpLeadStage || lead.erpStatus || "").trim().toLowerCase();
  const rawParam = (lead.erpAnalysisParam || "").trim().toLowerCase();

  if (lead.status === "CONVERTED") {
    if (rawErp === "booked" || rawErp === "won" || rawErp === "converted") {
      return "BOOKED";
    }
    return "SITE_VISITED";
  }

  if (lead.status === "DISQUALIFIED") {
    if (rawParam.includes("junk") || rawErp.includes("junk")) {
      return "JUNK";
    }
    return "NOT_INTERESTED";
  }

  if (lead.status === "QUALIFIED") {
    if (
      rawParam.includes("mismatch") ||
      rawParam === "pm" ||
      rawParam === "lm" ||
      rawParam.includes("other gpp project") ||
      rawParam.includes("inventory")
    ) {
      return "META_QUALIFIED";
    }
    return "PROJECT_QUALIFIED";
  }

  // Macro RAW
  if (!rawErp || rawErp === "draft" || rawErp === "new lead") {
    return "DRAFT";
  }
  return "IN_PROGRESS";
}
