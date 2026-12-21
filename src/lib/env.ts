import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1).default("postgresql://postgres:postgres@localhost:5432/meta_leads_db?schema=public"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  TOKEN_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "TOKEN_ENCRYPTION_KEY must be a 64-char hex string (32 bytes)")
    .default("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
  TOKEN_EXPIRY_ALERT_DAYS: z.coerce.number().int().positive().default(7),
  ALERT_WEBHOOK_URL: z.string().optional().default(""),

  META_APP_ID: z.string().default(""),
  META_APP_SECRET: z.string().default(""),
  META_GRAPH_VERSION: z.string().default("v21.0"),
  META_OAUTH_REDIRECT_URI: z.string().default("http://localhost:3000/api/meta/oauth/callback"),
  META_WEBHOOK_VERIFY_TOKEN: z.string().default(""),
  META_SYSTEM_USER_TOKEN: z.string().optional().default(""),
  META_CAPI_DATASET_ID: z.string().optional().default(""),
  META_CAPI_TEST_EVENT_CODE: z.string().optional().default(""),

  DEFAULT_COUNTRY_CODE: z.string().default("IN"),
  ERP_SYNC_ENABLED: z
    .string()
    .default("true")
    .transform((v) => v.toLowerCase() === "true"),
  ERP_SYNC_ENDPOINT: z.string().optional().default(""),
  ERP_API_KEY: z.string().optional().default(""),
  ERP_SYNC_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  ERP_RETURN_WEBHOOK_SECRET: z.string().optional().default(""),

  RECONCILIATION_LOOKBACK_HOURS: z.coerce.number().int().positive().default(48),
  RECONCILIATION_CRON: z.string().default("0 2 * * *"),
  RECONCILIATION_SECRET: z.string().optional().default(""),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function requireEnvVar(key: keyof AppEnv): string {
  const value = getEnv()[key];
  if (!value || (typeof value === "string" && value.trim() === "")) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return String(value);
}
