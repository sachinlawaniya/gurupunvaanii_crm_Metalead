import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: {
    service: "meta-ads-leads-system",
  },
  redact: {
    paths: [
      "accessToken",
      "access_token",
      "encryptedAccessToken",
      "appSecret",
      "META_APP_SECRET",
      "TOKEN_ENCRYPTION_KEY",
      "ERP_API_KEY",
      "headers.authorization",
      "headers['x-erp-webhook-secret']",
    ],
    censor: "[REDACTED]",
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});
