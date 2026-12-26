import {
  AttendanceStatus,
  EmploymentType,
  PayrollRunStatus,
  Prisma,
  Role,
} from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { AppError, asyncHandler } from "../utils/errors";
import { buildPaginationMeta, paginationSchema } from "../utils/pagination";

export const payrollRouter = Router();

payrollRouter.use(requireAuth, requireRole(Role.ADMIN, Role.MANAGER));

function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (text.includes(",") || text.includes('"') || text.includes("\n") || text.includes("\r")) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function getMonthRangeIST(year: number, month: number): { start: Date; end: Date } {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const dd = String(lastDay).padStart(2, "0");
  return {
    start: new Date(`${year}-${mm}-01T00:00:00.000+05:30`),
    end: new Date(`${year}-${mm}-${dd}T23:59:59.999+05:30`),
  };
}

function buildMasterWhere(query: Record<string, unknown>): Prisma.UserWhereInput {
  const where: Prisma.UserWhereInput = {};
  const search = typeof query.search === "string" ? query.search.trim() : "";
  if (search) {
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { email: { contains: search, mode: "insensitive" } },
      { employeeCode: { contains: search, mode: "insensitive" } },
    ];
  }
  if (typeof query.employmentType === "string" && query.employmentType) {
    where.employmentType = z.nativeEnum(EmploymentType).parse(query.employmentType);
  }
  if (typeof query.role === "string" && query.role) {
    where.role = z.nativeEnum(Role).parse(query.role);
  }
  if (query.active === "true") where.active = true;
  if (query.active === "false") where.active = false;
  if (typeof query.plantId === "string" && query.plantId) where.plantId = query.plantId;
  if (typeof query.sectionId === "string" && query.sectionId) where.sectionId = query.sectionId;
  if (typeof query.departmentId === "string" && query.departmentId) {
    where.departmentId = query.departmentId;
  }
  if (typeof query.designationId === "string" && query.designationId) {
    where.designationId = query.designationId;
  }
  if (typeof query.contractorId === "string" && query.contractorId) {
    where.contractorId = query.contractorId;
  }
  return where;
}

const masterListSelect = {
  id: true,
  employeeCode: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  employmentType: true,
  active: true,
  joinedAt: true,
  exitedAt: true,
  consentAt: true,
  plant: { select: { id: true, name: true, code: true } },
  section: { select: { id: true, name: true, code: true } },
  department: { select: { id: true, name: true, code: true } },
  designation: { select: { id: true, name: true, code: true } },
  contractor: { select: { id: true, name: true, code: true } },
  salaryStructure: {
    select: { basic: true, hra: true, allowances: true, deductions: true, effectiveFrom: true },
  },
  _count: { select: { faceEmbeddings: true } },
} as const;

// --- Master List ---

// GET /api/hr/master-list
payrollRouter.get(
  "/master-list",
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const where = buildMasterWhere(req.query as Record<string, unknown>);

    const [total, users] = await prisma.$transaction([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: masterListSelect,
        orderBy: [{ employeeCode: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    const data = users.map((u) => {
      const sal = u.salaryStructure;
      const monthlyGross = sal ? round2(sal.basic + sal.hra + sal.allowances) : 0;
      const monthlyNet = sal ? round2(Math.max(0, monthlyGross - sal.deductions)) : 0;
      return {
        id: u.id,
        employeeCode: u.employeeCode,
        name: u.name,
        email: u.email,
        phone: u.phone,
        role: u.role,
        employmentType: u.employmentType,
        status: u.active ? "ACTIVE" : "EXITED",
        active: u.active,
        joinedAt: u.joinedAt,
        exitedAt: u.exitedAt,
        consentGranted: u.consentAt !== null,
        consentAt: u.consentAt,
        faceSamples: u._count.faceEmbeddings,
        plant: u.plant,
        section: u.section,
        department: u.department,
        designation: u.designation,
        contractor: u.contractor,
        salary: sal
          ? {
              basic: sal.basic,
              hra: sal.hra,
              allowances: sal.allowances,
              deductions: sal.deductions,
              monthlyGross,
              monthlyNet,
              effectiveFrom: sal.effectiveFrom,
            }
          : null,
      };
    });

    res.json({
      data,
      pagination: buildPaginationMeta(page, limit, total),
    });
  })
);

// GET /api/hr/master-list/export.csv
payrollRouter.get(
  "/master-list/export.csv",
  asyncHandler(async (req, res) => {
    const where = buildMasterWhere(req.query as Record<string, unknown>);
    const users = await prisma.user.findMany({
      where,
      select: masterListSelect,
      orderBy: [{ employeeCode: "asc" }],
    });

    const header = [
      "Employee Code",
      "Name",
      "Email",
      "Phone",
      "Role",
      "Type",
      "Status",
      "Plant",
      "Section",
      "Department",
      "Designation",
      "Contractor",
      "Consent",
      "Face Samples",
      "Basic",
      "HRA",
      "Allowances",
      "Deductions",
      "Monthly Net",
    ].join(",");

    const rows = users.map((u) => {
      const sal = u.salaryStructure;
      const net = sal ? round2(Math.max(0, sal.basic + sal.hra + sal.allowances - sal.deductions)) : 0;
      return [
        csvEscape(u.employeeCode),
        csvEscape(u.name),
        csvEscape(u.email),
        csvEscape(u.phone ?? ""),
        csvEscape(u.role),
        csvEscape(u.employmentType),
        csvEscape(u.active ? "ACTIVE" : "EXITED"),
        csvEscape(u.plant?.name ?? ""),
        csvEscape(u.section?.name ?? ""),
        csvEscape(u.department?.name ?? ""),
        csvEscape(u.designation?.name ?? ""),
        csvEscape(u.contractor?.name ?? ""),
        csvEscape(u.consentAt ? "YES" : "NO"),
        csvEscape(u._count.faceEmbeddings),
        csvEscape(sal?.basic ?? ""),
        csvEscape(sal?.hra ?? ""),
        csvEscape(sal?.allowances ?? ""),
        csvEscape(sal?.deductions ?? ""),
        csvEscape(sal ? net.toFixed(2) : ""),
      ].join(",");
    });

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="hr-master-list.csv"');
    res.status(200).send([header, ...rows].join("\n") + "\n");
  })
);

// --- Salary Structures ---

const salarySchema = z.object({
  basic: z.number().finite().min(0),
  hra: z.number().finite().min(0).default(0),
  allowances: z.number().finite().min(0).default(0),
  deductions: z.number().finite().min(0).default(0),
  effectiveFrom: z.string().datetime().optional(),
});

// GET /api/hr/salary-structures (ADMIN)
payrollRouter.get(
  "/salary-structures",
  requireRole(Role.ADMIN),
  asyncHandler(async (_req, res) => {
    const data = await prisma.salaryStructure.findMany({
      include: {
        user: {
          select: {
            id: true,
            employeeCode: true,
            name: true,
            email: true,
            employmentType: true,
            active: true,
            department: { select: { id: true, name: true } },
            designation: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { user: { employeeCode: "asc" } },
    });
    res.json({ data });
  })
);

// PUT /api/hr/salary-structures/:userId (ADMIN)
payrollRouter.put(
  "/salary-structures/:userId",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const userId = String(req.params.userId);
    const input = salarySchema.parse(req.body);

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new AppError(404, "User not found.");

    const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : new Date();
    const salaryStructure = await prisma.salaryStructure.upsert({
      where: { userId },
      update: {
        basic: input.basic,
        hra: input.hra,
        allowances: input.allowances,
        deductions: input.deductions,
        effectiveFrom,
      },
      create: {
        userId,
        basic: input.basic,
        hra: input.hra,
        allowances: input.allowances,
        deductions: input.deductions,
        effectiveFrom,
      },
    });

    res.json({ salaryStructure });
  })
);

// --- Run Payroll ---

const runPayrollSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  workingDays: z.number().int().min(1).max(31).default(26),
  attendanceMode: z.enum(["AUTO", "PRORATED", "FULL"]).default("AUTO"),
});

const updatePayrollStatusSchema = z.object({
  status: z.enum([PayrollRunStatus.APPROVED, PayrollRunStatus.PAID]),
});

// POST /api/hr/payroll/run (ADMIN)
payrollRouter.post(
  "/payroll/run",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = runPayrollSchema.parse(req.body);

    const existing = await prisma.payrollRun.findUnique({
      where: { year_month: { year: input.year, month: input.month } },
    });
    if (existing && existing.status !== PayrollRunStatus.DRAFT) {
      throw new AppError(
        409,
        `Payroll for ${input.year}-${String(input.month).padStart(2, "0")} is already ${existing.status} and cannot be re-run.`
      );
    }

    const { start, end } = getMonthRangeIST(input.year, input.month);

    // Employee payroll covers active EMPLOYEE records (contractor billing is separate)
    const [employees, attendanceRecords] = await prisma.$transaction([
      prisma.user.findMany({
        where: { active: true, employmentType: EmploymentType.EMPLOYEE },
        include: { salaryStructure: true },
        orderBy: { employeeCode: "asc" },
      }),
      prisma.attendance.findMany({
        where: { markedAt: { gte: start, lte: end } },
        select: { userId: true, status: true },
      }),
    ]);

    const attByUser = new Map<
      string,
      { present: number; late: number; absent: number; excused: number }
    >();
    for (const rec of attendanceRecords) {
      const bucket = attByUser.get(rec.userId) ?? { present: 0, late: 0, absent: 0, excused: 0 };
      if (rec.status === AttendanceStatus.PRESENT) bucket.present += 1;
      else if (rec.status === AttendanceStatus.LATE) bucket.late += 1;
      else if (rec.status === AttendanceStatus.ABSENT) bucket.absent += 1;
      else if (rec.status === AttendanceStatus.EXCUSED) bucket.excused += 1;
      attByUser.set(rec.userId, bucket);
    }

    const hasAttendance = attendanceRecords.length > 0;
    const useProrated =
      input.attendanceMode === "PRORATED" || (input.attendanceMode === "AUTO" && hasAttendance);

    let totalGross = 0;
    let totalDeductions = 0;
    let totalNet = 0;

    const slipRows = employees.map((emp) => {
      const counts = attByUser.get(emp.id) ?? { present: 0, late: 0, absent: 0, excused: 0 };
      const payableDays = useProrated
        ? Math.min(input.workingDays, counts.present + counts.late + counts.excused)
        : input.workingDays;
      const ratio = input.workingDays > 0 ? payableDays / input.workingDays : 0;

      const sal = emp.salaryStructure;
      const basic = sal?.basic ?? 0;
      const hra = sal?.hra ?? 0;
      const allowances = sal?.allowances ?? 0;
      const deductions = sal?.deductions ?? 0;

      const grossPay = round2((basic + hra + allowances) * ratio);
      const netPay = round2(Math.max(0, grossPay - deductions));

      totalGross += grossPay;
      totalDeductions += deductions;
      totalNet += netPay;

      return {
        userId: emp.id,
        presentDays: counts.present,
        lateDays: counts.late,
        absentDays: counts.absent,
        excusedDays: counts.excused,
        payableDays,
        basic,
        hra,
        allowances,
        grossPay,
        deductions,
        netPay,
      };
    });

    const payrollRun = await prisma.$transaction(async (tx) => {
      const run = existing
        ? await tx.payrollRun.update({
            where: { id: existing.id },
            data: {
              workingDays: input.workingDays,
              employeeCount: slipRows.length,
              totalGross: round2(totalGross),
              totalDeductions: round2(totalDeductions),
              totalNet: round2(totalNet),
              runById: req.user!.id,
            },
          })
        : await tx.payrollRun.create({
            data: {
              year: input.year,
              month: input.month,
              workingDays: input.workingDays,
              status: PayrollRunStatus.DRAFT,
              employeeCount: slipRows.length,
              totalGross: round2(totalGross),
              totalDeductions: round2(totalDeductions),
              totalNet: round2(totalNet),
              runById: req.user!.id,
            },
          });

      await tx.payslip.deleteMany({ where: { payrollRunId: run.id } });
      if (slipRows.length > 0) {
        await tx.payslip.createMany({
          data: slipRows.map((row) => ({ ...row, payrollRunId: run.id })),
        });
      }

      return tx.payrollRun.findUnique({
        where: { id: run.id },
        include: {
          payslips: {
            include: {
              user: {
                select: {
                  id: true,
                  employeeCode: true,
                  name: true,
                  email: true,
                  department: { select: { name: true } },
                  designation: { select: { name: true } },
                },
              },
            },
            orderBy: { user: { employeeCode: "asc" } },
          },
        },
      });
    });

    res.status(existing ? 200 : 201).json({
      attendanceModeUsed: useProrated ? "PRORATED" : "FULL",
      payrollRun,
    });
  })
);

// GET /api/hr/payroll/runs
payrollRouter.get(
  "/payroll/runs",
  asyncHandler(async (_req, res) => {
    const data = await prisma.payrollRun.findMany({
      orderBy: [{ year: "desc" }, { month: "desc" }],
    });
    res.json({ data });
  })
);

// GET /api/hr/payroll/runs/:id
payrollRouter.get(
  "/payroll/runs/:id",
  asyncHandler(async (req, res) => {
    const run = await prisma.payrollRun.findUnique({
      where: { id: String(req.params.id) },
      include: {
        payslips: {
          include: {
            user: {
              select: {
                id: true,
                employeeCode: true,
                name: true,
                email: true,
                department: { select: { id: true, name: true } },
                designation: { select: { id: true, name: true } },
                plant: { select: { id: true, name: true } },
              },
            },
          },
          orderBy: { user: { employeeCode: "asc" } },
        },
      },
    });
    if (!run) throw new AppError(404, "Payroll run not found.");
    res.json({ payrollRun: run });
  })
);

// PATCH /api/hr/payroll/runs/:id/status (ADMIN) — DRAFT -> APPROVED -> PAID
payrollRouter.patch(
  "/payroll/runs/:id/status",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id);
    const { status } = updatePayrollStatusSchema.parse(req.body);

    const existing = await prisma.payrollRun.findUnique({ where: { id } });
    if (!existing) throw new AppError(404, "Payroll run not found.");

    if (status === PayrollRunStatus.APPROVED && existing.status !== PayrollRunStatus.DRAFT) {
      throw new AppError(409, `Cannot approve payroll run in status ${existing.status}.`);
    }
    if (status === PayrollRunStatus.PAID && existing.status !== PayrollRunStatus.APPROVED) {
      throw new AppError(409, "Payroll run must be APPROVED before marking PAID.");
    }

    const payrollRun = await prisma.payrollRun.update({
      where: { id },
      data: {
        status,
        ...(status === PayrollRunStatus.APPROVED
          ? { approvedById: req.user!.id, approvedAt: new Date() }
          : {}),
      },
    });

    res.json({ payrollRun });
  })
);

// GET /api/hr/payroll/runs/:id/export.csv
payrollRouter.get(
  "/payroll/runs/:id/export.csv",
  asyncHandler(async (req, res) => {
    const run = await prisma.payrollRun.findUnique({
      where: { id: String(req.params.id) },
      include: {
        payslips: {
          include: {
            user: {
              select: {
                employeeCode: true,
                name: true,
                email: true,
                department: { select: { name: true } },
                designation: { select: { name: true } },
              },
            },
          },
          orderBy: { user: { employeeCode: "asc" } },
        },
      },
    });
    if (!run) throw new AppError(404, "Payroll run not found.");

    const header = [
      "Employee Code",
      "Name",
      "Email",
      "Department",
      "Designation",
      "Present",
      "Late",
      "Absent",
      "Excused",
      "Payable Days",
      "Basic",
      "HRA",
      "Allowances",
      "Gross Pay",
      "Deductions",
      "Net Pay",
    ].join(",");

    const rows = run.payslips.map((p) =>
      [
        csvEscape(p.user.employeeCode),
        csvEscape(p.user.name),
        csvEscape(p.user.email),
        csvEscape(p.user.department?.name ?? ""),
        csvEscape(p.user.designation?.name ?? ""),
        csvEscape(p.presentDays),
        csvEscape(p.lateDays),
        csvEscape(p.absentDays),
        csvEscape(p.excusedDays),
        csvEscape(p.payableDays),
        csvEscape(p.basic.toFixed(2)),
        csvEscape(p.hra.toFixed(2)),
        csvEscape(p.allowances.toFixed(2)),
        csvEscape(p.grossPay.toFixed(2)),
        csvEscape(p.deductions.toFixed(2)),
        csvEscape(p.netPay.toFixed(2)),
      ].join(",")
    );

    const filename = `payroll-${run.year}-${String(run.month).padStart(2, "0")}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.status(200).send([header, ...rows].join("\n") + "\n");
  })
);
