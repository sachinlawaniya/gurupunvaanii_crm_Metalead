import mysql from "mysql2/promise";
import { getOrSetCache } from "@/lib/cache";
import { prisma } from "@/lib/db";
import {
  findErpRuleInList,
  listErpStatusRulesWithFlags,
  resolveRuleLeadStage,
  resolveWinningErpRule,
} from "@/lib/erp-return";
import type { LeadStageValue } from "@/lib/lead-stage";
import { logger } from "@/lib/logger";
import { normalizePhone } from "@/lib/normalize";

export type PlatformKey =
  | "META_LEAD_ADS"
  | "SEO"
  | "GOOGLE_ADS"
  | "META_WEBSITE";

export interface RawWebsiteLeadRow {
  id: number;
  name: string;
  phone: string;
  email: string;
  project_name: string;
  comments: string | null;
  channel: string;
  api_source: string;
  erp_source: string;
  erp_sub_source: string;
  page_url: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  submitted_at: string;
  client_lead_id: string;
  otp_status: string;
  otp_last_response: string;
  reconciled_in_erp: number;
  erp_sync_status: string;
  erp_attempts: number;
  erp_last_attempt_at: string | null;
  erp_synced_at: string | null;
  erp_last_response: string;
  created_at: string;
}

export interface NormalizedWebsiteLead {
  id: string;
  recordOrigin: "WEBSITE_MYSQL";
  leadgenId: string;
  pageId: string | null;
  formId: string | null;
  campaignId: string | null;
  campaignName: string | null;
  mappedProjectName: string;
  mappedFormName: string;
  adName: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  phone10Digit: string | null;
  city: string | null;
  platform: PlatformKey;
  platformLabel: string;
  source: string;
  customFields: Record<string, string> | null;
  rawFieldData: Array<{ name: string; values: string[] }>;
  status: "RAW" | "QUALIFIED" | "DISQUALIFIED" | "CONVERTED";
  leadStage: LeadStageValue;
  erpLeadId: string | null;
  erpStatus: string | null;
  erpLeadStage: string | null;
  erpAnalysisParam: string | null;
  erpSyncStatus: "PENDING" | "SYNCED" | "FAILED" | "SKIPPED";
  erpInDlq: boolean;
  erpLastError: string | null;
  capiSyncStatus: "PENDING" | "SYNCED" | "FAILED" | "SKIPPED";
  capiInDlq: boolean;
  capiLastError: string | null;
  capiEventsSent: number;
  metaCreatedTime: string;
  createdAt: string;
  pageUrl: string | null;
  otpStatus: string;
}

const globalForMysql = globalThis as unknown as {
  websiteMysqlPool: mysql.Pool | undefined;
};

export function isWebsiteMysqlConfigured(): boolean {
  return Boolean(
    process.env.WEBSITE_MYSQL_HOST?.trim() &&
      process.env.WEBSITE_MYSQL_USER?.trim() &&
      process.env.WEBSITE_MYSQL_PASSWORD &&
      process.env.WEBSITE_MYSQL_DATABASE?.trim()
  );
}

function getWebsiteMysqlPool(): mysql.Pool {
  if (globalForMysql.websiteMysqlPool) {
    return globalForMysql.websiteMysqlPool;
  }
  const pool = mysql.createPool({
    host: process.env.WEBSITE_MYSQL_HOST!.trim(),
    user: process.env.WEBSITE_MYSQL_USER!.trim(),
    password: process.env.WEBSITE_MYSQL_PASSWORD!,
    database: process.env.WEBSITE_MYSQL_DATABASE!.trim(),
    port: Number(process.env.WEBSITE_MYSQL_PORT ?? "3306"),
    waitForConnections: true,
    connectionLimit: 3,
    connectTimeout: 6000,
    dateStrings: true,
  });
  globalForMysql.websiteMysqlPool = pool;
  return pool;
}

const META_UTM_TOKENS = new Set([
  "ig",
  "fb",
  "f",
  "meta",
  "facebook",
  "instagram",
  "fbads",
  "meta_website",
]);

/**
 * Classifies a `gp_backup_leads` website lead into Google Ads, Meta Website, or SEO
 * using the exact UTM, page URL (`gclid` / `gid`), and `api_source` / `erp_source` rules.
 */
export function classifyWebsiteLeadPlatform(row: {
  api_source?: string | null;
  erp_source?: string | null;
  utm_source?: string | null;
  utm_medium?: string | null;
  page_url?: string | null;
}): { platform: Exclude<PlatformKey, "META_LEAD_ADS">; label: string } {
  const api = (row.api_source ?? "").trim().toLowerCase();
  const erp = (row.erp_source ?? "").trim().toLowerCase();
  const utm = (row.utm_source ?? "").trim().toLowerCase();
  const url = (row.page_url ?? "").trim().toLowerCase();

  if (
    api.includes("google") ||
    erp.includes("google") ||
    utm.includes("google") ||
    utm.includes("adwords") ||
    utm === "gads" ||
    /[?&](gclid|gad_source|gid)=/i.test(url)
  ) {
    return { platform: "GOOGLE_ADS", label: "Google Ads" };
  }

  if (
    api.includes("meta") ||
    api.includes("facebook") ||
    api.includes("instagram") ||
    erp.includes("meta") ||
    erp.includes("facebook") ||
    erp.includes("instagram") ||
    META_UTM_TOKENS.has(utm) ||
    utm.includes("facebook") ||
    utm.includes("instagram")
  ) {
    return { platform: "META_WEBSITE", label: "Meta (Website)" };
  }

  return { platform: "SEO", label: "SEO (Website)" };
}

function normalizeProjectLabel(raw?: string | null): string {
  const cleaned = (raw ?? "").replace(/\s+/g, " ").trim();
  return cleaned || "Guru Punvaanii Website";
}

function extractPagePathLabel(rawUrl?: string | null): { id: string; label: string } {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return { id: "web-direct", label: "Website Direct Form" };
  try {
    const parsed = new URL(trimmed);
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return { id: `webpath:${path}`, label: path === "/" ? "Home Page (/)" : path };
  } catch {
    return { id: `webpath:${trimmed.slice(0, 60)}`, label: trimmed.slice(0, 60) };
  }
}

function istSqlToIso(sqlDt?: string | null): string {
  const raw = (sqlDt ?? "").trim();
  if (!raw) return new Date().toISOString();
  const isoCandidate = raw.includes("T") ? raw : `${raw.replace(" ", "T")}+05:30`;
  const dt = new Date(isoCandidate);
  return Number.isNaN(dt.getTime()) ? new Date().toISOString() : dt.toISOString();
}

function mapWebsiteRow(row: RawWebsiteLeadRow): NormalizedWebsiteLead {
  const { platform, label } = classifyWebsiteLeadPlatform(row);
  const projectName = normalizeProjectLabel(row.project_name);
  const pageInfo = extractPagePathLabel(row.page_url);
  const createdIso = istSqlToIso(row.created_at);
  const digits = (row.phone ?? "").replace(/\D+/g, "").slice(-10);

  const erpSyncStatus: NormalizedWebsiteLead["erpSyncStatus"] =
    Number(row.reconciled_in_erp) === 1
      ? "SYNCED"
      : row.erp_sync_status === "failed"
        ? "FAILED"
        : "PENDING";

  const cleanUtmCampaign = (row.utm_campaign ?? "").trim();
  const cleanApiSource = (row.api_source ?? "").trim() || label;
  const campaignId = cleanUtmCampaign
    ? `webcamp:${platform}:${cleanUtmCampaign}`
    : `websrc:${platform}:${cleanApiSource}`;
  const campaignName = cleanUtmCampaign
    ? `${label}: ${cleanUtmCampaign}`
    : `${cleanApiSource}${row.utm_source ? ` (${row.utm_source})` : ""}`;

  const customFields: Record<string, string> = {};
  if (row.page_url) customFields["Page URL"] = row.page_url;
  if (row.api_source) customFields["API Source"] = row.api_source;
  if (row.erp_source) customFields["ERP Source"] = row.erp_source;
  if (row.erp_sub_source) customFields["ERP Sub-Source"] = row.erp_sub_source;
  if (row.utm_source) customFields["UTM Source"] = row.utm_source;
  if (row.utm_medium) customFields["UTM Medium"] = row.utm_medium;
  if (row.utm_campaign) customFields["UTM Campaign"] = row.utm_campaign;
  if (row.otp_status) customFields["OTP Status"] = row.otp_status;
  if (row.comments) customFields["Comments"] = row.comments;
  if (row.erp_last_response) customFields["ERP Response"] = row.erp_last_response;

  return {
    id: `web-${row.id}`,
    recordOrigin: "WEBSITE_MYSQL",
    leadgenId: row.client_lead_id?.trim() || `WEB-${row.id}`,
    pageId: null,
    formId: pageInfo.id,
    campaignId,
    campaignName,
    mappedProjectName: projectName,
    mappedFormName: pageInfo.label,
    adName: row.utm_medium ? `Medium: ${row.utm_medium}` : null,
    name: row.name?.trim() || null,
    email: row.email?.trim() || null,
    phone: digits ? `+91${digits}` : row.phone || null,
    phone10Digit: digits || null,
    city: null,
    platform,
    platformLabel: label,
    source: `${cleanApiSource}${row.utm_source ? ` • ${row.utm_source}` : ""}`,
    customFields,
    rawFieldData: [],
    status: "RAW",
    leadStage: "DRAFT",
    erpLeadId: Number(row.reconciled_in_erp) === 1 ? `WEB-ERP-${row.id}` : null,
    erpStatus: row.otp_status === "verified" ? "OTP Verified" : "Website Lead",
    erpLeadStage: row.api_source || null,
    erpAnalysisParam: row.utm_source || null,
    erpSyncStatus,
    erpInDlq: erpSyncStatus === "FAILED",
    erpLastError: erpSyncStatus === "FAILED" ? row.erp_last_response || "ERP push failed" : null,
    capiSyncStatus: "SKIPPED",
    capiInDlq: false,
    capiLastError: null,
    capiEventsSent: 0,
    metaCreatedTime: createdIso,
    createdAt: createdIso,
    pageUrl: row.page_url?.trim() || null,
    otpStatus: row.otp_status || "not_verified",
  };
}

/**
 * Reads website leads strictly READ-ONLY from `gp_backup_leads` without touching
 * or altering any PHP tables.
 */
export async function fetchAllWebsiteLeadsSafe(options?: {
  force?: boolean;
}): Promise<{
  leads: NormalizedWebsiteLead[];
  warning: string | null;
}> {
  if (!isWebsiteMysqlConfigured()) {
    return { leads: [], warning: null };
  }
  const { data } = await getOrSetCache(
    "website-mysql:all",
    60_000,
    async () => {
      try {
        const pool = getWebsiteMysqlPool();
        const [rows] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT
            id, name, phone, email, project_name, comments,
            channel, api_source, erp_source, erp_sub_source,
            page_url, utm_source, utm_medium, utm_campaign,
            submitted_at, client_lead_id, otp_status, otp_last_response,
            reconciled_in_erp, erp_sync_status, erp_attempts,
            erp_last_attempt_at, erp_synced_at, erp_last_response,
            created_at
          FROM gp_backup_leads
          ORDER BY id DESC
          LIMIT 2000`
        );
        return {
          leads: (rows as unknown as RawWebsiteLeadRow[]).map(mapWebsiteRow),
          warning: null,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Hostinger MySQL connection failed";
        logger.warn({ err }, "Read-only fetch from Hostinger gp_backup_leads failed");
        return { leads: [], warning: msg };
      }
    },
    { force: options?.force }
  );
  return data;
}

export async function fetchWebsiteLeadDetailById(prefixedId: string) {
  const numericId = Number(prefixedId.replace(/^web-/, ""));
  if (!Number.isInteger(numericId) || numericId <= 0 || !isWebsiteMysqlConfigured()) {
    return null;
  }
  try {
    const pool = getWebsiteMysqlPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT
        id, name, phone, email, project_name, comments,
        channel, api_source, erp_source, erp_sub_source,
        page_url, utm_source, utm_medium, utm_campaign,
        submitted_at, client_lead_id, otp_status, otp_last_response,
        reconciled_in_erp, erp_sync_status, erp_attempts,
        erp_last_attempt_at, erp_synced_at, erp_last_response,
        created_at
      FROM gp_backup_leads
      WHERE id = ?
      LIMIT 1`,
      [numericId]
    );
    const raw = (rows as unknown as RawWebsiteLeadRow[])[0];
    if (!raw) return null;
    const base = mapWebsiteRow(raw);
    const events: Array<{
      id: string;
      eventType: string;
      source: string;
      payload: unknown;
      errorMessage: string | null;
      createdAt: string;
    }> = [
      {
        id: `web-ev-cap-${raw.id}`,
        eventType: "WEBSITE_FORM_CAPTURED",
        source: base.platformLabel.toUpperCase(),
        payload: base.customFields,
        errorMessage: null,
        createdAt: base.createdAt,
      },
    ];
    if (raw.erp_last_attempt_at || raw.erp_synced_at) {
      events.unshift({
        id: `web-ev-erp-${raw.id}`,
        eventType:
          base.erpSyncStatus === "SYNCED" ? "ERP_SYNCED" : "ERP_SYNC_ATTEMPT",
        source: "PHP_WEBSITE_ERP",
        payload: {
          attempts: raw.erp_attempts,
          response: raw.erp_last_response,
        },
        errorMessage: base.erpSyncStatus === "FAILED" ? raw.erp_last_response : null,
        createdAt: istSqlToIso(raw.erp_synced_at ?? raw.erp_last_attempt_at),
      });
    }
    return { ...base, events };
  } catch (err) {
    logger.warn({ err, prefixedId }, "Failed reading single website lead from MySQL");
    return null;
  }
}

function normalizeProjectTokenForErp(raw?: string | null): string {
  return (raw ?? "")
    .toLowerCase()
    .replace(/guru\s*punvaanii/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function projectsOverlapForErp(a?: string | null, b?: string | null): boolean {
  const ta = normalizeProjectTokenForErp(a);
  const tb = normalizeProjectTokenForErp(b);
  if (!ta || !tb) return true;
  if (ta.includes(tb) || tb.includes(ta)) return true;
  if (ta.includes("general") || ta.includes("our projects")) return true;
  const wordsA = ta.split(/\s+/).filter((w) => w.length >= 3);
  return wordsA.some((w) => tb.includes(w));
}

/**
 * Overlays qualification stage (IN PROCESS / QUALIFIED / DISQUALIFIED / CONVERTED) onto
 * read-only Website MySQL leads using incoming ERP webhook logs + current ERP Status Rules.
 */
export async function overlayErpStatusOnWebsiteLeads(
  leads: NormalizedWebsiteLead[]
): Promise<NormalizedWebsiteLead[]> {
  if (leads.length === 0) return leads;

  try {
    const [erpLogs, rules] = await Promise.all([
      prisma.webhookLog.findMany({
        where: { source: "ERP" },
        orderBy: { receivedAt: "desc" },
        take: 600,
        select: { rawPayload: true },
      }),
      listErpStatusRulesWithFlags(),
    ]);

    if (erpLogs.length === 0) return leads;

    type ParsedErpEntry = {
      mobile10: string;
      projectName: string | null;
      erpStatus: string | null;
      analysisParam: string | null;
      stage: NormalizedWebsiteLead["status"];
      leadStage: LeadStageValue;
    };

    const entriesByMobile = new Map<string, ParsedErpEntry[]>();
    for (const log of erpLogs) {
      const raw = (log.rawPayload ?? {}) as Record<string, unknown>;
      const rawMobile = String(
        raw.mobile ?? raw.MobileNo ?? raw.phone ?? ""
      ).trim();
      const { tenDigit } = normalizePhone(rawMobile);
      if (!tenDigit) continue;

      const erpStatusStr =
        typeof raw.status === "string" && raw.status.trim() ? raw.status.trim() : null;
      const paramStr =
        typeof raw.analysis_parameter === "string" && raw.analysis_parameter.trim()
          ? raw.analysis_parameter.trim()
          : typeof raw.analysisParameter === "string" && raw.analysisParameter.trim()
            ? raw.analysisParameter.trim()
            : null;
      if (!erpStatusStr && !paramStr) continue;

      const statusRule = erpStatusStr
        ? findErpRuleInList(rules, erpStatusStr, "STATUS")
        : null;
      const paramRule = paramStr
        ? findErpRuleInList(rules, paramStr, "ANALYSIS_PARAMETER")
        : null;
      const winning = resolveWinningErpRule(statusRule, paramRule);
      const stage = (winning?.isActive ? winning.crmStage : "RAW") as NormalizedWebsiteLead["status"];
      const leadStage: LeadStageValue = winning?.isActive
        ? resolveRuleLeadStage(winning)
        : "DRAFT";

      const list = entriesByMobile.get(tenDigit) ?? [];
      list.push({
        mobile10: tenDigit,
        projectName:
          typeof raw.project_name === "string" ? raw.project_name.trim() : null,
        erpStatus: erpStatusStr,
        analysisParam: paramStr,
        stage,
        leadStage,
      });
      entriesByMobile.set(tenDigit, list);
    }

    return leads.map((lead) => {
      if (!lead.phone10Digit) return lead;
      const matches = entriesByMobile.get(lead.phone10Digit);
      if (!matches || matches.length === 0) return lead;

      const best =
        matches.find((m) => projectsOverlapForErp(lead.mappedProjectName, m.projectName)) ??
        null;
      if (!best) return lead;

      return {
        ...lead,
        status: best.stage,
        leadStage: best.leadStage,
        erpStatus: best.erpStatus || lead.erpStatus,
        erpLeadStage: best.erpStatus ?? lead.erpLeadStage,
        erpAnalysisParam: best.analysisParam ?? lead.erpAnalysisParam,
      };
    });
  } catch (err) {
    logger.warn({ err }, "Failed overlaying ERP webhook logs on website leads");
    return leads;
  }
}
