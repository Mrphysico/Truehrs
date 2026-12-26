-- Converge the two approvals layouts without copying or replacing any records.
BEGIN;

DO $reconcile$
BEGIN
  IF to_regclass('"AttendanceCorrection"') IS NOT NULL THEN
    -- Initial Git migration. Keep all existing correction IDs and review history.
    ALTER TABLE "AttendanceCorrection" RENAME TO "AttendanceCorrectionRequest";
    ALTER TABLE "AttendanceCorrectionRequest" RENAME CONSTRAINT "AttendanceCorrection_pkey" TO "AttendanceCorrectionRequest_pkey";
    ALTER TABLE "AttendanceCorrectionRequest" RENAME CONSTRAINT "AttendanceCorrection_userId_fkey" TO "AttendanceCorrectionRequest_userId_fkey";
    ALTER TABLE "AttendanceCorrectionRequest" RENAME CONSTRAINT "AttendanceCorrection_sessionId_fkey" TO "AttendanceCorrectionRequest_sessionId_fkey";
    ALTER TABLE "AttendanceCorrectionRequest" RENAME CONSTRAINT "AttendanceCorrection_requestedById_fkey" TO "AttendanceCorrectionRequest_requestedById_fkey";
    ALTER TABLE "AttendanceCorrectionRequest" RENAME CONSTRAINT "AttendanceCorrection_reviewedById_fkey" TO "AttendanceCorrectionRequest_reviewedById_fkey";
    ALTER TABLE "AttendanceCorrectionRequest" ADD COLUMN "updatedAt" TIMESTAMP(3);
    UPDATE "AttendanceCorrectionRequest" SET "updatedAt" = COALESCE("reviewedAt", "createdAt");
    ALTER TABLE "AttendanceCorrectionRequest" ALTER COLUMN "updatedAt" SET NOT NULL;
    ALTER TABLE "AuditLog" RENAME COLUMN "before" TO "oldValue";
    ALTER TABLE "AuditLog" RENAME COLUMN "after" TO "newValue";
    ALTER TABLE "AuditLog" ADD COLUMN "actorRole" TEXT, ADD COLUMN "reason" TEXT;
    ALTER TYPE "FlagStatus" RENAME VALUE 'IN_PROGRESS' TO 'IN_REVIEW';
    ALTER TYPE "FlagCategory" ADD VALUE 'ATTENDANCE' BEFORE 'CONTRACT_EXPIRY';
    ALTER TYPE "FlagCategory" ADD VALUE 'DUPLICATE_IDENTITY' BEFORE 'CONTRACT_EXPIRY';
    ALTER TYPE "FlagCategory" ADD VALUE 'PAYROLL_BILL' BEFORE 'OTHER';
    ALTER TABLE "ExceptionFlag" ALTER COLUMN "description" DROP NOT NULL,
      ADD COLUMN "entityType" TEXT, ADD COLUMN "entityId" TEXT, ADD COLUMN "evidence" JSONB,
      ADD COLUMN "resolvedById" TEXT, ADD COLUMN "resolvedAt" TIMESTAMP(3);

    CREATE INDEX "AttendanceCorrectionRequest_status_idx" ON "AttendanceCorrectionRequest" ("status");
    CREATE INDEX "AttendanceCorrectionRequest_userId_idx" ON "AttendanceCorrectionRequest" ("userId");
    CREATE INDEX "AttendanceCorrectionRequest_sessionId_idx" ON "AttendanceCorrectionRequest" ("sessionId");
    CREATE INDEX "ExceptionFlag_status_severity_idx" ON "ExceptionFlag" ("status", "severity");
    CREATE INDEX "ExceptionFlag_category_entityType_entityId_idx" ON "ExceptionFlag" ("category", "entityType", "entityId");
    CREATE INDEX "AuditLog_actorId_idx" ON "AuditLog" ("actorId");
    DROP INDEX "AttendanceCorrection_status_createdAt_idx", "AttendanceCorrection_userId_createdAt_idx",
      "ExceptionFlag_status_createdAt_idx", "AuditLog_actorId_createdAt_idx";
  ELSE
    -- Existing approvals_flags_audit installation. Its table names and enum labels stay intact.
    ALTER TYPE "FlagCategory" ADD VALUE 'OTHER';
    ALTER TABLE "ExceptionFlag" ADD COLUMN "scanKey" TEXT;
    CREATE UNIQUE INDEX "ExceptionFlag_scanKey_key" ON "ExceptionFlag" ("scanKey");

    ALTER TABLE "AttendanceCorrectionRequest"
      ADD CONSTRAINT "AttendanceCorrectionRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      ADD CONSTRAINT "AttendanceCorrectionRequest_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      ADD CONSTRAINT "AttendanceCorrectionRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
      ADD CONSTRAINT "AttendanceCorrectionRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    ALTER TABLE "ExceptionFlag" ADD CONSTRAINT "ExceptionFlag_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $reconcile$;

COMMIT;
