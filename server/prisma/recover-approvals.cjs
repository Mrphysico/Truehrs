// One-time recovery before Render runs "prisma migrate deploy" in its start command.
// No application data is written here. Only the exact failed first statement is eligible.
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");

async function recover(db) {
  const [tables] = await db.$queryRaw`
    SELECT to_regclass('"_prisma_migrations"') IS NOT NULL AS history,
           to_regclass('"AttendanceCorrectionRequest"') IS NOT NULL AS original,
           to_regclass('"AttendanceCorrection"') IS NULL AS untouched,
           to_regclass('"ExceptionFlag"') IS NOT NULL AS flags,
           to_regclass('"AuditLog"') IS NOT NULL AS audit`;
  if (!tables.history || !tables.original || !tables.untouched || !tables.flags || !tables.audit) return;
  const [check] = await db.$queryRaw`
    SELECT
      COUNT(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::int AS failed,
      bool_or(migration_name = '20261226030000_approvals_flags_audit'
              AND finished_at IS NOT NULL AND rolled_back_at IS NULL) AS legacy,
      bool_or(migration_name = '20261226030000_approvals'
              AND checksum = '6cc85cd78a49615ccba1a0d9e8b36db389179904379db68e33954d52b67132ce'
              AND finished_at IS NULL AND rolled_back_at IS NULL AND applied_steps_count = 0
              AND logs LIKE '%42710%' AND logs LIKE '%type "CorrectionStatus" already exists%') AS duplicate
    FROM "_prisma_migrations"`;
  if (check.failed !== 1 || !check.legacy || !check.duplicate) return;
  await db.$disconnect();
  execFileSync(process.execPath, [
    require.resolve("../node_modules/prisma/build/index.js"), "migrate", "resolve",
    "--rolled-back", "20261226030000_approvals"
  ], { stdio: "inherit" });
}

if (process.env.RENDER === "true" && process.env.RENDER_GIT_BRANCH === "main") {
  const db = new PrismaClient();
  recover(db).catch(() => {
    console.error("Could not verify or resolve the approvals migration.");
    process.exitCode = 1;
  }).finally(() => db.$disconnect());
}
