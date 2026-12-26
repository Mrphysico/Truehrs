import {
  AttendanceStatus,
  ContractorBillStatus,
  EmploymentEventType,
  EmploymentType,
  LeaveStatus,
  Prisma,
  Role,
} from "@prisma/client";
import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { AppError, asyncHandler } from "../utils/errors";
import { buildPaginationMeta, paginationSchema } from "../utils/pagination";

export const contractorRouter = Router();

contractorRouter.use(requireAuth, requireRole(Role.CONTRACTOR, Role.ADMIN, Role.MANAGER));

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (text.includes(",") || text.includes('"') || text.includes("\n") || text.includes("\r")) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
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

function getTodayRangeIST(): { start: Date; end: Date } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const dateStr = `${map.year}-${map.month}-${map.day}`;
  return {
    start: new Date(`${dateStr}T00:00:00.000+05:30`),
    end: new Date(`${dateStr}T23:59:59.999+05:30`),
  };
}

/**
 * Enforces strict tenant isolation:
 * - CONTRACTOR users are always locked to their own User.contractorId.
 * - ADMIN / MANAGER pass contractorId via query/body.
 */
async function resolveContractorId(req: Request, explicitId?: string): Promise<string> {
  if (req.user!.role === Role.CONTRACTOR) {
    const me = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: { contractorId: true },
    });
    if (!me?.contractorId) {
      throw new AppError(403, "Your account is not linked to a contractor record.");
    }
    return me.contractorId;
  }

  const candidate =
    explicitId ||
    (typeof req.query.contractorId === "string" ? req.query.contractorId : undefined) ||
    (typeof req.body?.contractorId === "string" ? req.body.contractorId : undefined);

  if (!candidate) {
    throw new AppError(400, "contractorId is required for ADMIN/MANAGER requests.");
  }
  return candidate;
}

async function assertWorkerBelongsToContractor(userId: string, contractorId: string) {
  const worker = await prisma.user.findFirst({
    where: { id: userId, contractorId, employmentType: EmploymentType.CONTRACT_WORKER },
    select: { id: true, name: true, employeeCode: true, contractorId: true },
  });
  if (!worker) {
    throw new AppError(404, "Contract worker not found under this contractor.");
  }
  return worker;
}

const workerSelect = {
  id: true,
  employeeCode: true,
  name: true,
  email: true,
  phone: true,
  active: true,
  joinedAt: true,
  exitedAt: true,
  consentAt: true,
  plantId: true,
  sectionId: true,
  departmentId: true,
  designationId: true,
  contractorId: true,
  plant: { select: { id: true, name: true, code: true } },
  section: { select: { id: true, name: true, code: true } },
  department: { select: { id: true, name: true, code: true } },
  designation: { select: { id: true, name: true, code: true } },
  workerWageRate: {
    select: { dailyRate: true, overtimeHourlyRate: true, effectiveFrom: true },
  },
  _count: { select: { faceEmbeddings: true } },
} as const;

const createWorkerSchema = z.object({
  contractorId: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email(),
  employeeCode: z.string().trim().min(1).max(64),
  phone: z.string().trim().max(40).nullable().optional(),
  joinedAt: z.string().datetime().optional(),
  consentAt: z.string().datetime().nullable().optional(),
  plantId: z.string().trim().min(1).nullable().optional(),
  sectionId: z.string().trim().min(1).nullable().optional(),
  departmentId: z.string().trim().min(1).nullable().optional(),
  designationId: z.string().trim().min(1).nullable().optional(),
  dailyRate: z.number().finite().min(0).optional(),
  overtimeHourlyRate: z.number().finite().min(0).optional(),
});

const updateWorkerSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  active: z.boolean().optional(),
  plantId: z.string().trim().min(1).nullable().optional(),
  sectionId: z.string().trim().min(1).nullable().optional(),
  departmentId: z.string().trim().min(1).nullable().optional(),
  designationId: z.string().trim().min(1).nullable().optional(),
});

const rosterSchema = z.object({
  contractorId: z.string().trim().min(1).optional(),
  userId: z.string().trim().min(1),
  shiftName: z.string().trim().min(1).max(80),
  shiftDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  startsAt: z.string().trim().min(1).max(10),
  endsAt: z.string().trim().min(1).max(10),
});

const leaveCreateSchema = z.object({
  contractorId: z.string().trim().min(1).optional(),
  userId: z.string().trim().min(1),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  reason: z.string().trim().max(500).optional(),
});

const leaveReviewSchema = z.object({
  status: z.enum([LeaveStatus.APPROVED, LeaveStatus.REJECTED]),
  reviewNote: z.string().trim().max(500).optional(),
});

const wageRateSchema = z.object({
  dailyRate: z.number().finite().min(0),
  overtimeHourlyRate: z.number().finite().min(0).default(0),
  effectiveFrom: z.string().datetime().optional(),
});

const generateBillSchema = z.object({
  contractorId: z.string().trim().min(1).optional(),
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  serviceCharge: z.number().finite().min(0).default(0),
  deductions: z.number().finite().min(0).default(0),
  notes: z.string().trim().max(500).optional(),
});

const billReviewSchema = z.object({
  status: z.enum([
    ContractorBillStatus.APPROVED,
    ContractorBillStatus.REJECTED,
    ContractorBillStatus.PAID,
  ]),
  reviewNote: z.string().trim().max(500).optional(),
});

// --- 1. Dashboard Overview ---

contractorRouter.get(
  "/overview",
  asyncHandler(async (req, res) => {
    const contractorId = await resolveContractorId(req);
    const contractor = await prisma.contractor.findUnique({ where: { id: contractorId } });
    if (!contractor) throw new AppError(404, "Contractor not found.");

    const { start: todayStart, end: todayEnd } = getTodayRangeIST();

    const [
      activeWorkers,
      consentedWorkers,
      presentToday,
      pendingLeaves,
      draftBills,
      submittedBills,
      approvedBills,
    ] = await prisma.$transaction([
      prisma.user.count({
        where: { contractorId, employmentType: EmploymentType.CONTRACT_WORKER, active: true },
      }),
      prisma.user.count({
        where: {
          contractorId,
          employmentType: EmploymentType.CONTRACT_WORKER,
          active: true,
          consentAt: { not: null },
        },
      }),
      prisma.attendance.count({
        where: {
          markedAt: { gte: todayStart, lte: todayEnd },
          status: { in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE] },
          user: { contractorId, employmentType: EmploymentType.CONTRACT_WORKER },
        },
      }),
      prisma.leaveRequest.count({
        where: { contractorId, status: LeaveStatus.PENDING },
      }),
      prisma.contractorBill.count({ where: { contractorId, status: ContractorBillStatus.DRAFT } }),
      prisma.contractorBill.count({
        where: { contractorId, status: ContractorBillStatus.SUBMITTED },
      }),
      prisma.contractorBill.count({
        where: { contractorId, status: ContractorBillStatus.APPROVED },
      }),
    ]);

    const approvedManpower = contractor.approvedManpower;
    res.json({
      contractor: {
        id: contractor.id,
        name: contractor.name,
        code: contractor.code,
        validFrom: contractor.validFrom,
        validUntil: contractor.validUntil,
        approvedManpower,
      },
      manpower: {
        activeWorkers,
        approvedManpower,
        availableSlots:
          approvedManpower !== null ? Math.max(0, approvedManpower - activeWorkers) : null,
        overLimit: approvedManpower !== null ? activeWorkers > approvedManpower : false,
        consentedWorkers,
        presentToday,
      },
      pendingLeaves,
      bills: { draftBills, submittedBills, approvedBills },
    });
  })
);

// --- 2. Worker Registration & Deployment Mapping ---

contractorRouter.get(
  "/workers",
  asyncHandler(async (req, res) => {
    const contractorId = await resolveContractorId(req);
    const { page, limit } = paginationSchema.parse(req.query);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where: Prisma.UserWhereInput = {
      contractorId,
      employmentType: EmploymentType.CONTRACT_WORKER,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
              { employeeCode: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [total, data] = await prisma.$transaction([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: workerSelect,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  })
);

contractorRouter.post(
  "/workers",
  asyncHandler(async (req, res) => {
    const input = createWorkerSchema.parse(req.body);
    const contractorId = await resolveContractorId(req, input.contractorId);

    const contractor = await prisma.contractor.findUnique({ where: { id: contractorId } });
    if (!contractor || !contractor.active) {
      throw new AppError(404, "Active contractor not found.");
    }

    if (contractor.approvedManpower !== null) {
      const activeCount = await prisma.user.count({
        where: { contractorId, employmentType: EmploymentType.CONTRACT_WORKER, active: true },
      });
      if (activeCount >= contractor.approvedManpower) {
        throw new AppError(
          409,
          `Approved manpower limit reached (${contractor.approvedManpower}). Contact HR Admin to increase the limit.`
        );
      }
    }

    const joinedAt = input.joinedAt ? new Date(input.joinedAt) : new Date();
    const worker = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name: input.name,
          email: input.email.toLowerCase(),
          employeeCode: input.employeeCode,
          phone: input.phone ?? null,
          role: Role.MEMBER,
          employmentType: EmploymentType.CONTRACT_WORKER,
          contractorId,
          plantId: input.plantId ?? null,
          sectionId: input.sectionId ?? null,
          departmentId: input.departmentId ?? null,
          designationId: input.designationId ?? null,
          joinedAt,
          consentAt: input.consentAt ? new Date(input.consentAt) : null,
          active: true,
        },
        select: workerSelect,
      });

      if (input.dailyRate !== undefined) {
        await tx.workerWageRate.create({
          data: {
            userId: created.id,
            dailyRate: input.dailyRate,
            overtimeHourlyRate: input.overtimeHourlyRate ?? 0,
          },
        });
      }

      await tx.employmentHistory.create({
        data: {
          userId: created.id,
          eventType: EmploymentEventType.JOINED,
          contractorId,
          plantId: created.plantId,
          sectionId: created.sectionId,
          departmentId: created.departmentId,
          designationId: created.designationId,
          effectiveAt: joinedAt,
          createdById: req.user!.id,
        },
      });

      return tx.user.findUnique({ where: { id: created.id }, select: workerSelect });
    });

    res.status(201).json({ worker });
  })
);

contractorRouter.patch(
  "/workers/:id",
  asyncHandler(async (req, res) => {
    const workerId = String(req.params.id);
    const contractorId = await resolveContractorId(req);
    await assertWorkerBelongsToContractor(workerId, contractorId);

    const input = updateWorkerSchema.parse(req.body);
    const worker = await prisma.user.update({
      where: { id: workerId },
      data: input,
      select: workerSelect,
    });
    res.json({ worker });
  })
);

// --- 3. Shift Rosters ---

contractorRouter.get(
  "/rosters",
  asyncHandler(async (req, res) => {
    const contractorId = await resolveContractorId(req);
    const userId = typeof req.query.userId === "string" ? req.query.userId : undefined;
    const from = typeof req.query.from === "string" ? new Date(`${req.query.from}T00:00:00.000Z`) : undefined;
    const to = typeof req.query.to === "string" ? new Date(`${req.query.to}T23:59:59.999Z`) : undefined;

    const where: Prisma.ShiftRosterWhereInput = {
      contractorId,
      ...(userId ? { userId } : {}),
      ...(from || to ? { shiftDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
    };

    const data = await prisma.shiftRoster.findMany({
      where,
      orderBy: [{ shiftDate: "asc" }, { user: { employeeCode: "asc" } }],
      include: {
        user: { select: { id: true, name: true, employeeCode: true, department: { select: { name: true } } } },
      },
    });
    res.json({ data });
  })
);

contractorRouter.post(
  "/rosters",
  asyncHandler(async (req, res) => {
    const input = rosterSchema.parse(req.body);
    const contractorId = await resolveContractorId(req, input.contractorId);
    await assertWorkerBelongsToContractor(input.userId, contractorId);

    const shiftDate = new Date(`${input.shiftDate}T00:00:00.000Z`);
    const roster = await prisma.shiftRoster.upsert({
      where: { userId_shiftDate: { userId: input.userId, shiftDate } },
      update: {
        shiftName: input.shiftName,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
      },
      create: {
        contractorId,
        userId: input.userId,
        shiftName: input.shiftName,
        shiftDate,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
      },
      include: {
        user: { select: { id: true, name: true, employeeCode: true } },
      },
    });

    res.status(201).json({ roster });
  })
);

contractorRouter.delete(
  "/rosters/:id",
  asyncHandler(async (req, res) => {
    const contractorId = await resolveContractorId(req);
    const rosterId = String(req.params.id);
    const existing = await prisma.shiftRoster.findFirst({
      where: { id: rosterId, contractorId },
      select: { id: true },
    });
    if (!existing) throw new AppError(404, "Shift roster entry not found.");
    await prisma.shiftRoster.delete({ where: { id: rosterId } });
    res.status(204).send();
  })
);

// --- 4. Worker Leave Requests (No Self-Approval) ---

contractorRouter.get(
  "/leaves",
  asyncHandler(async (req, res) => {
    const contractorId = await resolveContractorId(req);
    const statusParam = typeof req.query.status === "string" ? req.query.status : undefined;
    const status = statusParam ? z.nativeEnum(LeaveStatus).parse(statusParam) : undefined;

    const data = await prisma.leaveRequest.findMany({
      where: { contractorId, ...(status ? { status } : {}) },
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: { id: true, name: true, employeeCode: true } },
      },
    });
    res.json({ data });
  })
);

contractorRouter.post(
  "/leaves",
  asyncHandler(async (req, res) => {
    const input = leaveCreateSchema.parse(req.body);
    const contractorId = await resolveContractorId(req, input.contractorId);
    await assertWorkerBelongsToContractor(input.userId, contractorId);

    const fromDate = new Date(`${input.fromDate}T00:00:00.000Z`);
    const toDate = new Date(`${input.toDate}T23:59:59.999Z`);
    if (fromDate > toDate) {
      throw new AppError(400, "fromDate must be on or before toDate.");
    }

    const leave = await prisma.leaveRequest.create({
      data: {
        userId: input.userId,
        contractorId,
        fromDate,
        toDate,
        reason: input.reason ?? null,
        status: LeaveStatus.PENDING,
      },
      include: {
        user: { select: { id: true, name: true, employeeCode: true } },
      },
    });

    res.status(201).json({ leave });
  })
);

// Only ADMIN / MANAGER can approve or reject leave (maker-checker)
contractorRouter.patch(
  "/leaves/:id/review",
  requireRole(Role.ADMIN, Role.MANAGER),
  asyncHandler(async (req, res) => {
    const leaveId = String(req.params.id);
    const input = leaveReviewSchema.parse(req.body);
    const existing = await prisma.leaveRequest.findUnique({ where: { id: leaveId } });
    if (!existing) throw new AppError(404, "Leave request not found.");
    if (existing.status !== LeaveStatus.PENDING) {
      throw new AppError(409, `Leave request is already ${existing.status}.`);
    }

    const leave = await prisma.leaveRequest.update({
      where: { id: leaveId },
      data: {
        status: input.status,
        reviewNote: input.reviewNote ?? null,
        reviewedById: req.user!.id,
        reviewedAt: new Date(),
      },
    });
    res.json({ leave });
  })
);

// --- 5. Worker Wages & Contractor Billing ---

contractorRouter.put(
  "/wages/:userId",
  asyncHandler(async (req, res) => {
    const userId = String(req.params.userId);
    const contractorId = await resolveContractorId(req);
    await assertWorkerBelongsToContractor(userId, contractorId);

    const input = wageRateSchema.parse(req.body);
    const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : new Date();
    const wageRate = await prisma.workerWageRate.upsert({
      where: { userId },
      update: {
        dailyRate: input.dailyRate,
        overtimeHourlyRate: input.overtimeHourlyRate,
        effectiveFrom,
      },
      create: {
        userId,
        dailyRate: input.dailyRate,
        overtimeHourlyRate: input.overtimeHourlyRate,
        effectiveFrom,
      },
    });

    res.json({ wageRate });
  })
);

contractorRouter.post(
  "/bills/generate",
  asyncHandler(async (req, res) => {
    const input = generateBillSchema.parse(req.body);
    const contractorId = await resolveContractorId(req, input.contractorId);

    const existing = await prisma.contractorBill.findUnique({
      where: { contractorId_year_month: { contractorId, year: input.year, month: input.month } },
    });
    if (
      existing &&
      existing.status !== ContractorBillStatus.DRAFT &&
      existing.status !== ContractorBillStatus.REJECTED
    ) {
      throw new AppError(
        409,
        `Bill for ${input.year}-${String(input.month).padStart(2, "0")} is ${existing.status} and cannot be regenerated.`
      );
    }

    const { start, end } = getMonthRangeIST(input.year, input.month);

    const [workers, attendance] = await prisma.$transaction([
      prisma.user.findMany({
        where: { contractorId, employmentType: EmploymentType.CONTRACT_WORKER, active: true },
        include: { workerWageRate: true },
        orderBy: { employeeCode: "asc" },
      }),
      prisma.attendance.findMany({
        where: {
          markedAt: { gte: start, lte: end },
          status: {
            in: [AttendanceStatus.PRESENT, AttendanceStatus.LATE, AttendanceStatus.EXCUSED],
          },
          user: { contractorId, employmentType: EmploymentType.CONTRACT_WORKER },
        },
        select: { userId: true },
      }),
    ]);

    const daysByUser = new Map<string, number>();
    for (const row of attendance) {
      daysByUser.set(row.userId, (daysByUser.get(row.userId) ?? 0) + 1);
    }

    let totalDays = 0;
    let totalWages = 0;
    const itemRows = workers.map((w) => {
      const payableDays = daysByUser.get(w.id) ?? 0;
      const dailyRate = w.workerWageRate?.dailyRate ?? 0;
      const wageAmount = round2(payableDays * dailyRate);
      totalDays += payableDays;
      totalWages += wageAmount;
      return { userId: w.id, payableDays, dailyRate, wageAmount };
    });

    const netAmount = round2(Math.max(0, totalWages + input.serviceCharge - input.deductions));

    const bill = await prisma.$transaction(async (tx) => {
      const saved = existing
        ? await tx.contractorBill.update({
            where: { id: existing.id },
            data: {
              status: ContractorBillStatus.DRAFT,
              workerCount: itemRows.length,
              totalDays,
              totalWages: round2(totalWages),
              serviceCharge: input.serviceCharge,
              deductions: input.deductions,
              netAmount,
              notes: input.notes ?? null,
            },
          })
        : await tx.contractorBill.create({
            data: {
              contractorId,
              year: input.year,
              month: input.month,
              status: ContractorBillStatus.DRAFT,
              workerCount: itemRows.length,
              totalDays,
              totalWages: round2(totalWages),
              serviceCharge: input.serviceCharge,
              deductions: input.deductions,
              netAmount,
              notes: input.notes ?? null,
            },
          });

      await tx.contractorBillItem.deleteMany({ where: { billId: saved.id } });
      if (itemRows.length > 0) {
        await tx.contractorBillItem.createMany({
          data: itemRows.map((item) => ({ ...item, billId: saved.id })),
        });
      }

      return tx.contractorBill.findUnique({
        where: { id: saved.id },
        include: {
          items: {
            include: {
              user: { select: { id: true, name: true, employeeCode: true } },
            },
            orderBy: { user: { employeeCode: "asc" } },
          },
        },
      });
    });

    res.status(existing ? 200 : 201).json({ bill });
  })
);

contractorRouter.get(
  "/bills",
  asyncHandler(async (req, res) => {
    const contractorId = await resolveContractorId(req);
    const data = await prisma.contractorBill.findMany({
      where: { contractorId },
      orderBy: [{ year: "desc" }, { month: "desc" }],
    });
    res.json({ data });
  })
);

contractorRouter.get(
  "/bills/:id",
  asyncHandler(async (req, res) => {
    const contractorId = await resolveContractorId(req);
    const bill = await prisma.contractorBill.findFirst({
      where: { id: String(req.params.id), contractorId },
      include: {
        contractor: { select: { id: true, name: true, code: true } },
        items: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                employeeCode: true,
                department: { select: { name: true } },
                designation: { select: { name: true } },
              },
            },
          },
          orderBy: { user: { employeeCode: "asc" } },
        },
      },
    });
    if (!bill) throw new AppError(404, "Contractor bill not found.");
    res.json({ bill });
  })
);

contractorRouter.post(
  "/bills/:id/submit",
  asyncHandler(async (req, res) => {
    const contractorId = await resolveContractorId(req);
    const billId = String(req.params.id);
    const existing = await prisma.contractorBill.findFirst({
      where: { id: billId, contractorId },
    });
    if (!existing) throw new AppError(404, "Contractor bill not found.");
    if (
      existing.status !== ContractorBillStatus.DRAFT &&
      existing.status !== ContractorBillStatus.REJECTED
    ) {
      throw new AppError(409, `Cannot submit bill in status ${existing.status}.`);
    }

    const bill = await prisma.contractorBill.update({
      where: { id: billId },
      data: {
        status: ContractorBillStatus.SUBMITTED,
        submittedAt: new Date(),
      },
    });
    res.json({ bill });
  })
);

// Only ADMIN / MANAGER can approve, reject, or mark PAID (no self-approval)
contractorRouter.patch(
  "/bills/:id/review",
  requireRole(Role.ADMIN, Role.MANAGER),
  asyncHandler(async (req, res) => {
    const billId = String(req.params.id);
    const input = billReviewSchema.parse(req.body);
    const existing = await prisma.contractorBill.findUnique({ where: { id: billId } });
    if (!existing) throw new AppError(404, "Contractor bill not found.");

    if (
      (input.status === ContractorBillStatus.APPROVED ||
        input.status === ContractorBillStatus.REJECTED) &&
      existing.status !== ContractorBillStatus.SUBMITTED
    ) {
      throw new AppError(409, "Only SUBMITTED bills can be approved or rejected.");
    }
    if (
      input.status === ContractorBillStatus.PAID &&
      existing.status !== ContractorBillStatus.APPROVED
    ) {
      throw new AppError(409, "Bill must be APPROVED before marking PAID.");
    }

    const bill = await prisma.contractorBill.update({
      where: { id: billId },
      data: {
        status: input.status,
        reviewNote: input.reviewNote ?? null,
        reviewedById: req.user!.id,
        reviewedAt: new Date(),
      },
    });
    res.json({ bill });
  })
);

contractorRouter.get(
  "/bills/:id/export.csv",
  asyncHandler(async (req, res) => {
    const contractorId = await resolveContractorId(req);
    const bill = await prisma.contractorBill.findFirst({
      where: { id: String(req.params.id), contractorId },
      include: {
        contractor: { select: { name: true, code: true } },
        items: {
          include: {
            user: { select: { employeeCode: true, name: true } },
          },
          orderBy: { user: { employeeCode: "asc" } },
        },
      },
    });
    if (!bill) throw new AppError(404, "Contractor bill not found.");

    const header = ["Contractor", "Employee Code", "Worker Name", "Payable Days", "Daily Rate", "Wage Amount"].join(",");
    const rows = bill.items.map((item) =>
      [
        csvEscape(bill.contractor.name),
        csvEscape(item.user.employeeCode),
        csvEscape(item.user.name),
        csvEscape(item.payableDays),
        csvEscape(item.dailyRate.toFixed(2)),
        csvEscape(item.wageAmount.toFixed(2)),
      ].join(",")
    );

    const filename = `contractor-bill-${bill.contractor.code}-${bill.year}-${String(bill.month).padStart(2, "0")}.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.status(200).send([header, ...rows].join("\n") + "\n");
  })
);
