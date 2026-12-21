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
    max: 3,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });
}

function createPrismaClient(): PrismaClient {
  const pool = globalForPrisma.pgPool ?? createPgPool();
  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.pgPool = pool;
  }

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
