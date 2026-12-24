import { AttendanceStatus, Prisma, Role } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { AppError, asyncHandler } from "../utils/errors";

export const reportsRouter = Router();

const REPORT_TIMEZONE = "Asia/Kolkata";

const reportQuerySchema = z.object({
  sessionId: z.string().trim().min(1).optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
});

const istFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORT_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function formatIST(date: Date): string {
  const parts = istFormatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
}

function parseDateBoundary(raw: string, isEnd: boolean): Date {
  // Accept YYYY-MM-DD (interpreted in Asia/Kolkata IST +05:30) or full ISO datetime
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return new Date(isEnd ? `${raw}T23:59:59.999+05:30` : `${raw}T00:00:00.000+05:30`);
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, `Invalid date value: ${raw}`);
  }
  return parsed;
}

function buildWhereClause(query: z.infer<typeof reportQuerySchema>): Prisma.AttendanceWhereInput {
  const where: Prisma.AttendanceWhereInput = {};
  if (query.sessionId) {
    where.sessionId = query.sessionId;
  }
  if (query.from || query.to) {
    where.markedAt = {
      ...(query.from ? { gte: parseDateBoundary(query.from, false) } : {}),
      ...(query.to ? { lte: parseDateBoundary(query.to, true) } : {}),
    };
  }
  return where;
}

function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (text.includes(",") || text.includes('"') || text.includes("\n") || text.includes("\r")) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

reportsRouter.use(requireAuth, requireRole(Role.ADMIN, Role.MANAGER));

// GET /api/reports/summary (ADMIN, MANAGER)
reportsRouter.get(
  "/summary",
  asyncHandler(async (req, res) => {
    const query = reportQuerySchema.parse(req.query);
    const where = buildWhereClause(query);

    const records = await prisma.attendance.findMany({
      where,
      include: {
        session: { select: { id: true, title: true, startsAt: true, endsAt: true } },
      },
      orderBy: { markedAt: "asc" },
    });

    const totals = {
      present: 0,
      late: 0,
      absent: 0,
      excused: 0,
      totalRecords: records.length,
    };

    const sessionMap = new Map<
      string,
      {
        sessionId: string;
        title: string;
        startsAtIST: string;
        endsAtIST: string;
        present: number;
        late: number;
        absent: number;
        excused: number;
        total: number;
      }
    >();

    for (const r of records) {
      if (r.status === AttendanceStatus.PRESENT) totals.present += 1;
      else if (r.status === AttendanceStatus.LATE) totals.late += 1;
      else if (r.status === AttendanceStatus.ABSENT) totals.absent += 1;
      else if (r.status === AttendanceStatus.EXCUSED) totals.excused += 1;

      let bucket = sessionMap.get(r.sessionId);
      if (!bucket) {
        bucket = {
          sessionId: r.session.id,
          title: r.session.title,
          startsAtIST: formatIST(r.session.startsAt),
          endsAtIST: formatIST(r.session.endsAt),
          present: 0,
          late: 0,
          absent: 0,
          excused: 0,
          total: 0,
        };
        sessionMap.set(r.sessionId, bucket);
      }

      bucket.total += 1;
      if (r.status === AttendanceStatus.PRESENT) bucket.present += 1;
      else if (r.status === AttendanceStatus.LATE) bucket.late += 1;
      else if (r.status === AttendanceStatus.ABSENT) bucket.absent += 1;
      else if (r.status === AttendanceStatus.EXCUSED) bucket.excused += 1;
    }

    res.json({
      timezone: REPORT_TIMEZONE,
      filters: {
        sessionId: query.sessionId ?? null,
        from: query.from ?? null,
        to: query.to ?? null,
      },
      totals,
      bySession: Array.from(sessionMap.values()),
    });
  })
);

// GET /api/reports/export.csv (ADMIN, MANAGER)
reportsRouter.get(
  "/export.csv",
  asyncHandler(async (req, res) => {
    const query = reportQuerySchema.parse(req.query);
    const where = buildWhereClause(query);

    const records = await prisma.attendance.findMany({
      where,
      include: {
        user: { select: { employeeCode: true, name: true, email: true } },
        session: { select: { title: true, startsAt: true } },
      },
      orderBy: [{ markedAt: "asc" }],
    });

    const header = [
      "Employee Code",
      "Name",
      "Email",
      "Session",
      "Session Start (IST)",
      "Status",
      "Method",
      "Score",
      "Marked At (IST)",
    ].join(",");

    const rows = records.map((r) =>
      [
        csvEscape(r.user.employeeCode),
        csvEscape(r.user.name),
        csvEscape(r.user.email),
        csvEscape(r.session.title),
        csvEscape(formatIST(r.session.startsAt)),
        csvEscape(r.status),
        csvEscape(r.method),
        csvEscape(r.score !== null ? r.score.toFixed(4) : ""),
        csvEscape(formatIST(r.markedAt)),
      ].join(",")
    );

    const csvContent = [header, ...rows].join("\n") + "\n";
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="attendance-report-ist.csv"');
    res.status(200).send(csvContent);
  })
);
