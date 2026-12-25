import { prisma } from "@/lib/db";

let tablesEnsured = false;

/**
 * Ensures Cross-Pitch tables exist even if Prisma db push hasn't been run yet
 * on a fresh environment deployment.
 */
export async function ensureCrossPitchTables(): Promise<void> {
  if (tablesEnsured) return;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "cross_pitch_mappings" (
        "id" TEXT NOT NULL,
        "targetProject" TEXT NOT NULL,
        "erpSource" TEXT NOT NULL DEFAULT 'Digital Marketing',
        "erpSourceName" TEXT NOT NULL,
        "erpSourceDescription" TEXT NOT NULL DEFAULT '',
        "isActive" BOOLEAN NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "cross_pitch_mappings_pkey" PRIMARY KEY ("id")
      );
    `);
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "cross_pitch_mappings_targetProject_key"
      ON "cross_pitch_mappings"("targetProject");
    `);

    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "cross_pitch_records" (
        "id" TEXT NOT NULL,
        "leadKey" TEXT NOT NULL,
        "leadgenId" TEXT,
        "recordOrigin" TEXT NOT NULL DEFAULT 'META_CRM',
        "fromProject" TEXT,
        "targetProject" TEXT NOT NULL,
        "erpSource" TEXT NOT NULL,
        "erpSourceName" TEXT NOT NULL,
        "erpSourceDescription" TEXT NOT NULL DEFAULT '',
        "erpStatus" "SyncStatus" NOT NULL DEFAULT 'PENDING',
        "erpLeadId" TEXT,
        "erpError" TEXT,
        "crossPitchedAt" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "cross_pitch_records_pkey" PRIMARY KEY ("id")
      );
    `);
    await prisma.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "cross_pitch_records_leadKey_key"
      ON "cross_pitch_records"("leadKey");
    `);
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "cross_pitch_records_targetProject_idx"
      ON "cross_pitch_records"("targetProject");
    `);
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "cross_pitch_records_crossPitchedAt_idx"
      ON "cross_pitch_records"("crossPitchedAt");
    `);

    tablesEnsured = true;
  } catch {
    // Allow callers to surface genuine DB errors if database is unreachable
  }
}

export function normalizeProjectKey(name?: string | null): string {
  return (name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function inferProjectLabel(
  mappedProject?: string | null,
  erpProjectName?: string | null,
  campaignName?: string | null,
  formName?: string | null
): string {
  if (mappedProject?.trim()) return mappedProject.trim();
  if (erpProjectName?.trim()) return erpProjectName.trim();
  const hay = `${campaignName ?? ""} ${formName ?? ""}`.toUpperCase();
  if (hay.includes("EKA")) return "Guru Punvaanii EKA";
  if (hay.includes("EUREKA")) return "Guru Punvaanii Eureka";
  if (hay.includes("ELEGANCE")) return "Guru Punvaanii Elegance";
  if (hay.includes("ERNIKA")) return "Guru Punvaanii Ernika";
  if (hay.includes("EXOTICA")) return "Guru Punvaanii Exotica";
  if (hay.includes("ELANZA")) return "Guru Punvaanii Elanza";
  return "Unmapped Project";
}
