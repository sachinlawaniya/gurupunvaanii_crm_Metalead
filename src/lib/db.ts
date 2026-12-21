import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  pgPool: Pool | undefined;
};

function createPgPool(): Pool {
  const connectionString = process.env.DATABASE_URL ?? "";
  let cleanUrl = connectionString;
  let isLocal = true;

  if (connectionString) {
    try {
      const parsed = new URL(connectionString);
      isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      // Supabase pooler port 5432 is Session Mode (max 15 clients total across all apps).
      // Use port 6543 (Transaction Mode) at runtime so Vercel/workers never hit EMAXCONNSESSION.
      if (parsed.hostname.endsWith(".pooler.supabase.com") && (!parsed.port || parsed.port === "5432")) {
        parsed.port = "6543";
      }
      parsed.searchParams.delete("sslmode");
      parsed.searchParams.delete("sslaccept");
      cleanUrl = parsed.toString();
    } catch {
      isLocal =
        connectionString.includes("localhost") || connectionString.includes("127.0.0.1");
    }
  }

  return new Pool({
    connectionString: cleanUrl,
    max: 2,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });
}

function createPrismaClient(): PrismaClient {
  const pool = globalForPrisma.pgPool ?? createPgPool();
  globalForPrisma.pgPool = pool;

  const adapter = new PrismaPg(pool);
  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
