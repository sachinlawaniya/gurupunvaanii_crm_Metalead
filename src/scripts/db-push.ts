import { execSync } from "node:child_process";
import { Pool } from "pg";

async function main() {
  const connectionString = process.env.DATABASE_URL ?? "";
  if (!connectionString) {
    throw new Error("DATABASE_URL is missing in .env");
  }

  const u = new URL(connectionString);
  if (!u.password) {
    throw new Error("DATABASE_URL is missing the database password");
  }

  console.log(`Generating DDL from prisma/schema.prisma for ${u.hostname}...`);
  const sql = execSync(
    "npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script",
    { encoding: "utf8" }
  );

  const isLocal = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  u.searchParams.delete("sslmode");
  u.searchParams.delete("sslaccept");
  const cleanUrl = u.toString();

  const pool = new Pool({
    connectionString: cleanUrl,
    ssl: isLocal ? undefined : { rejectUnauthorized: false },
  });

  try {
    console.log("Applying schema to PostgreSQL...");
    // Make DDL idempotent by checking if core table already exists
    const check = await pool.query<{ exists: boolean }>(
      "SELECT to_regclass('public.meta_connections') IS NOT NULL AS exists"
    );
    if (check.rows[0]?.exists) {
      console.log("Schema tables already exist. Verifying connection OK.");
      return;
    }

    await pool.query(sql);
    console.log("Database schema created successfully!");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("db-push failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
