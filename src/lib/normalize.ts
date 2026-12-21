import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
import { getEnv } from "./env";

export interface MetaFieldDataItem {
  name: string;
  values: string[];
}

export interface FieldMappingRules {
  name?: string;
  email?: string;
  phone?: string;
  city?: string;
  source?: string;
  customFields?: Record<string, string>;
}

export interface DefaultMappingValues {
  name?: string;
  email?: string;
  phone?: string;
  city?: string;
  source?: string;
  customFields?: Record<string, string>;
}

export interface NormalizedLeadFields {
  name: string | null;
  email: string | null;
  phone: string | null;
  phone10Digit: string | null;
  city: string | null;
  source: string;
  customFields: Record<string, string>;
}

export function normalizeEmail(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  return cleaned.length > 0 ? cleaned : null;
}

export function normalizePhone(
  raw?: string | null,
  defaultCountry?: CountryCode
): { e164: string | null; tenDigit: string | null } {
  if (!raw) return { e164: null, tenDigit: null };
  const cleaned = raw.trim();
  if (!cleaned) return { e164: null, tenDigit: null };

  const country = (defaultCountry ?? (getEnv().DEFAULT_COUNTRY_CODE as CountryCode)) || "IN";
  const parsed = parsePhoneNumberFromString(cleaned, country);

  if (parsed && parsed.isValid()) {
    const e164 = parsed.number;
    const nationalDigits = parsed.nationalNumber.replace(/\D/g, "");
    const tenDigit = nationalDigits.length >= 10 ? nationalDigits.slice(-10) : nationalDigits;
    return { e164, tenDigit };
  }

  // Fallback digits-only normalization if international prefix was malformed
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length === 10) {
    return { e164: country === "IN" ? `+91${digits}` : `+${digits}`, tenDigit: digits };
  }
  if (digits.length > 10) {
    return { e164: `+${digits}`, tenDigit: digits.slice(-10) };
  }

  return { e164: cleaned, tenDigit: digits || null };
}

function extractFirstValue(fieldMap: Map<string, string>, key?: string): string | undefined {
  if (!key) return undefined;
  const exact = fieldMap.get(key);
  if (exact !== undefined && exact.trim() !== "") return exact.trim();
  const lower = fieldMap.get(key.toLowerCase());
  if (lower !== undefined && lower.trim() !== "") return lower.trim();
  return undefined;
}

function heuristicPick(fieldMap: Map<string, string>, candidates: string[]): string | undefined {
  for (const key of candidates) {
    const val = extractFirstValue(fieldMap, key);
    if (val) return val;
  }
  return undefined;
}

/**
 * Applies configured MetaFormMapping rules (with heuristic fallback & defaults)
 * to normalize Meta field_data into Dashboard + ERP schema.
 */
export function applyFormMappingAndNormalize(
  rawFieldData: MetaFieldDataItem[],
  mapping?: FieldMappingRules | null,
  defaults?: DefaultMappingValues | null
): NormalizedLeadFields {
  const fieldMap = new Map<string, string>();
  for (const item of rawFieldData ?? []) {
    if (item?.name && Array.isArray(item.values) && item.values.length > 0) {
      fieldMap.set(item.name, String(item.values[0] ?? "").trim());
      fieldMap.set(item.name.toLowerCase(), String(item.values[0] ?? "").trim());
    }
  }

  const rawName =
    extractFirstValue(fieldMap, mapping?.name) ??
    heuristicPick(fieldMap, ["full_name", "name", "first_name"]) ??
    defaults?.name ??
    null;

  const rawEmail =
    extractFirstValue(fieldMap, mapping?.email) ??
    heuristicPick(fieldMap, ["email", "email_address", "work_email"]) ??
    defaults?.email ??
    null;

  const rawPhone =
    extractFirstValue(fieldMap, mapping?.phone) ??
    heuristicPick(fieldMap, ["phone_number", "phone", "mobile", "mobile_number"]) ??
    defaults?.phone ??
    null;

  const rawCity =
    extractFirstValue(fieldMap, mapping?.city) ??
    heuristicPick(fieldMap, ["city", "location", "state"]) ??
    defaults?.city ??
    null;

  const source =
    extractFirstValue(fieldMap, mapping?.source) ??
    defaults?.source ??
    "Meta Lead Ad";

  const customFields: Record<string, string> = {
    ...(defaults?.customFields ?? {}),
  };

  if (mapping?.customFields && Object.keys(mapping.customFields).length > 0) {
    for (const [erpField, metaKey] of Object.entries(mapping.customFields)) {
      const val = extractFirstValue(fieldMap, metaKey);
      if (val !== undefined) {
        customFields[erpField] = val;
      }
    }
  } else {
    // Capture unmapped non-standard fields automatically so nothing is lost
    const standardKeys = new Set([
      "full_name",
      "name",
      "first_name",
      "email",
      "email_address",
      "work_email",
      "phone_number",
      "phone",
      "mobile",
      "mobile_number",
      "city",
      "location",
    ]);
    for (const item of rawFieldData ?? []) {
      if (item?.name && !standardKeys.has(item.name.toLowerCase()) && item.values?.[0]) {
        customFields[item.name] = String(item.values[0]).trim();
      }
    }
  }

  const email = normalizeEmail(rawEmail);
  const { e164: phone, tenDigit: phone10Digit } = normalizePhone(rawPhone);

  return {
    name: rawName ? rawName.trim() : null,
    email,
    phone,
    phone10Digit,
    city: rawCity ? rawCity.trim() : null,
    source: source.trim() || "Meta Lead Ad",
    customFields,
  };
}
