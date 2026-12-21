import { logger } from "@/lib/logger";
import { runLeadReconciliation } from "@/lib/reconciliation";
import { prisma } from "@/lib/db";

async function main() {
  const hoursArg = process.argv[2] ? Number(process.argv[2]) : undefined;
  const summary = await runLeadReconciliation(hoursArg);
  logger.info({ summary }, "Manual reconciliation finished");
  console.log(JSON.stringify(summary, null, 2));
  await prisma.$disconnect();
}

main().catch(async (err) => {
  logger.error({ err }, "Manual reconciliation failed");
  await prisma.$disconnect();
  process.exit(1);
});
