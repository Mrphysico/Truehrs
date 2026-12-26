import {
  AttendanceStatus,
  CorrectionStatus,
  FlagCategory,
  FlagSeverity,
  FlagStatus,
  Prisma,
  Role,
} from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { AppError, asyncHandler } from "../utils/errors";
import { buildPaginationMeta, paginationSchema } from "../utils/pagination";

export const approvalsRouter = Router();
approvalsRouter.use(requireAuth);
const reviewers = requireRole(Role.ADMIN, Role.MANAGER);
const person = { select: { id: true, name: true, employeeCode: true } };
const details = {
  user: person,
  requestedBy: person,
  session: { select: { id: true, title: true, startsAt: true } },
};
const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
const id = z.string().trim().min(1).max(200);
const note = z.string().trim().min(1).max(2000);
const canReview = (role: Role) => role === Role.ADMIN || role === Role.MANAGER;

function audit(
  tx: Prisma.TransactionClient,
  actorId: string,
  entityType: string,
  entityId: string,
  action: string,
  before: unknown,
  after: unknown,
) {
  return tx.auditLog.create({
    data: {
      actorId,
      entityType,
      entityId,
      action,
      before: before == null ? Prisma.JsonNull : JSON.parse(JSON.stringify(before)),
      after: JSON.parse(JSON.stringify(after)),
    },
  });
}

approvalsRouter.get(
  "/inbox",
  reviewers,
  asyncHandler(async (_req, res) => {
    const [pendingCorrections, pendingLeaves, submittedBills, openFlagCount] = await prisma.$transaction([
      prisma.attendanceCorrection.findMany({ where: { status: "PENDING" }, include: details, orderBy }),
      prisma.leaveRequest.findMany({ where: { status: "PENDING" }, include: { user: person }, orderBy }),
      prisma.contractorBill.findMany({
        where: { status: "SUBMITTED" },
        include: { contractor: { select: { id: true, name: true } } },
        orderBy,
      }),
      prisma.exceptionFlag.count({ where: { status: "OPEN" } }),
    ]);
    res.json({ pendingCorrections, pendingLeaves, submittedBills, openFlagCount });
  }),
);

approvalsRouter.get(
  "/corrections",
  asyncHandler(async (req, res) => {
    const { page, limit, status } = paginationSchema
      .extend({ status: z.nativeEnum(CorrectionStatus).optional() })
      .parse(req.query);
    const where = { status, userId: canReview(req.user!.role) ? undefined : req.user!.id };
    const [total, data] = await prisma.$transaction([
      prisma.attendanceCorrection.count({ where }),
      prisma.attendanceCorrection.findMany({
        where,
        include: details,
        orderBy,
        take: limit,
        skip: (page - 1) * limit,
      }),
    ]);
    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  }),
);

approvalsRouter.post(
  "/corrections",
  asyncHandler(async (req, res) => {
    const actor = req.user!;
    const input = z
      .object({
        userId: id.optional(),
        sessionId: id,
        requestedStatus: z.nativeEnum(AttendanceStatus),
        reason: note,
      })
      .strict()
      .parse(req.body);
    const userId = input.userId ?? actor.id;
    if (userId !== actor.id && !canReview(actor.role))
      throw new AppError(403, "You can only request corrections for yourself.");
    const correction = await prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({ where: { id: input.sessionId }, select: { id: true } });
      if (!session) throw new AppError(404, "Session not found.");
      if (!(await tx.user.count({ where: { id: userId, active: true } })))
        throw new AppError(404, "Active employee not found.");
      const row = await tx.attendanceCorrection.create({
        data: { ...input, userId, requestedById: actor.id },
      });
      await audit(tx, actor.id, "AttendanceCorrection", row.id, "SUBMITTED", null, row);
      return row;
    });
    res.status(201).json({ correction });
  }),
);

approvalsRouter.patch(
  "/corrections/:id/review",
  reviewers,
  asyncHandler(async (req, res) => {
    const actor = req.user!.id;
    const key = String(req.params.id);
    const input = z
      .object({ status: z.enum(["APPROVED", "REJECTED"]), reviewNote: note.optional() })
      .strict()
      .parse(req.body);
    const correction = await prisma.$transaction(
      async (tx) => {
        const old = await tx.attendanceCorrection.findUnique({ where: { id: key } });
        if (!old) throw new AppError(404, "Correction not found.");
        if (old.requestedById === actor) throw new AppError(403, "You cannot review your own request.");
        const changed = await tx.attendanceCorrection.updateMany({
          where: { id: key, status: "PENDING" },
          data: { ...input, reviewedById: actor, reviewedAt: new Date() },
        });
        if (!changed.count) throw new AppError(409, "This request was already reviewed.");
        const row = await tx.attendanceCorrection.findUniqueOrThrow({ where: { id: key } });
        if (input.status === "APPROVED") {
          const { userId, sessionId, requestedStatus: status } = row;
          const where = { userId_sessionId: { userId, sessionId } };
          const before = await tx.attendance.findUnique({ where });
          const after = await tx.attendance.upsert({
            where,
            create: { userId, sessionId, status, method: "MANUAL" },
            update: { status, method: "MANUAL", score: null },
          });
          await audit(tx, actor, "Attendance", after.id, "CORRECTED", before, after);
        }
        await audit(tx, actor, "AttendanceCorrection", key, input.status, old, row);
        return row;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    res.json({ correction });
  }),
);

const category = z.nativeEnum(FlagCategory);
const severity = z.nativeEnum(FlagSeverity);
const status = z.nativeEnum(FlagStatus);
const assignment = {
  ownerId: id.nullish(),
  dueAt: z.string().datetime().nullish(),
  severity: severity.optional(),
};
approvalsRouter.get(
  "/flags",
  reviewers,
  asyncHandler(async (req, res) => {
    const { page, limit, ...where } = paginationSchema
      .extend({ category: category.optional(), severity: severity.optional(), status: status.optional() })
      .parse(req.query);
    const [total, data] = await prisma.$transaction([
      prisma.exceptionFlag.count({ where }),
      prisma.exceptionFlag.findMany({
        where,
        include: { owner: person },
        orderBy,
        take: limit,
        skip: (page - 1) * limit,
      }),
    ]);
    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  }),
);

async function checkOwner(tx: Prisma.TransactionClient, ownerId?: string | null) {
  if (ownerId && !(await tx.user.count({ where: { id: ownerId, active: true } })))
    throw new AppError(400, "Select an active owner.");
}

approvalsRouter.post(
  "/flags",
  reviewers,
  asyncHandler(async (req, res) => {
    const input = z
      .object({ ...assignment, title: z.string().trim().min(1).max(250), description: note, category })
      .strict()
      .parse(req.body);
    const flag = await prisma.$transaction(async (tx) => {
      await checkOwner(tx, input.ownerId);
      const row = await tx.exceptionFlag.create({ data: input });
      await audit(tx, req.user!.id, "ExceptionFlag", row.id, "CREATED", null, row);
      return row;
    });
    res.status(201).json({ flag });
  }),
);

approvalsRouter.patch(
  "/flags/:id",
  reviewers,
  asyncHandler(async (req, res) => {
    const key = String(req.params.id);
    const input = z
      .object({ ...assignment, status: status.optional(), resolutionNote: note.optional() })
      .strict()
      .parse(req.body);
    if (!Object.keys(input).length) throw new AppError(400, "Provide at least one change.");
    const flag = await prisma.$transaction(
      async (tx) => {
        const old = await tx.exceptionFlag.findUnique({ where: { id: key } });
        if (!old) throw new AppError(404, "Flag not found.");
        await checkOwner(tx, input.ownerId);
        const closing = ["RESOLVED", "DISMISSED"].includes(input.status ?? old.status);
        if (closing && !input.resolutionNote && input.status !== undefined)
          throw new AppError(400, "Provide a resolution note.");
        if (!closing && input.resolutionNote)
          throw new AppError(400, "Resolve or dismiss the flag to record a resolution.");
        const row = await tx.exceptionFlag.update({
          where: { id: key },
          data: {
            ...input,
            resolutionNote: closing ? input.resolutionNote : null,
            resolvedById: closing ? (input.status ? req.user!.id : old.resolvedById) : null,
            resolvedAt: closing ? (input.status ? new Date() : old.resolvedAt) : null,
          },
        });
        await audit(tx, req.user!.id, "ExceptionFlag", key, input.status ?? "UPDATED", old, row);
        return row;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    res.json({ flag });
  }),
);

approvalsRouter.post(
  "/flags/scan",
  reviewers,
  asyncHandler(async (req, res) => {
    const cutoff = new Date(Date.now() + 30 * 86400000);
    const contractors = await prisma.contractor.findMany({
      where: { active: true },
      select: {
        id: true,
        name: true,
        validUntil: true,
        approvedManpower: true,
        _count: { select: { users: { where: { active: true, employmentType: "CONTRACT_WORKER" } } } },
      },
    });
    const candidates: Prisma.ExceptionFlagCreateManyInput[] = [];
    for (const c of contractors) {
      if (c.validUntil && c.validUntil <= cutoff) {
        const expiry = c.validUntil.toISOString().slice(0, 10);
        candidates.push({
          category: "CONTRACT_EXPIRY",
          severity: "HIGH",
          title: c.name + " · Contract expiry",
          description: "Contract end date: " + expiry,
          scanKey: "expiry:" + c.id + ":" + expiry,
          dueAt: c.validUntil,
        });
      }
      if (c.approvedManpower !== null && c.approvedManpower !== c._count.users) {
        candidates.push({
          category: "MANPOWER_VARIANCE",
          title: c.name + " · Manpower variance",
          description: c._count.users + " active workers, " + c.approvedManpower + " approved.",
          scanKey: ["staff", c.id, c._count.users, c.approvedManpower].join(":"),
        });
      }
    }
    // Shift and leave dates are stored at midnight UTC. Match both ends inclusively.
    const conflicts = await prisma.$queryRaw<
      { leaveId: string; shiftId: string; name: string; shiftDate: Date }[]
    >`
   SELECT l.id AS "leaveId", s.id AS "shiftId", u.name, s."shiftDate"
   FROM "LeaveRequest" l JOIN "ShiftRoster" s ON s."userId"=l."userId"
     AND s."shiftDate" BETWEEN l."fromDate" AND l."toDate"
   JOIN "User" u ON u.id=l."userId"
   WHERE l.status='APPROVED'`;
    for (const c of conflicts) {
      candidates.push({
        category: "LEAVE_CONFLICT",
        severity: "HIGH",
        title: c.name + " · Leave conflict",
        description: "Scheduled shift during approved leave on " + c.shiftDate.toISOString().slice(0, 10),
        scanKey: "leave:" + c.leaveId + ":" + c.shiftId,
      });
    }
    const created = await prisma.$transaction(async (tx) => {
      const rows = await tx.exceptionFlag.createManyAndReturn({ data: candidates, skipDuplicates: true });
      if (rows.length)
        await tx.auditLog.createMany({
          data: rows.map((row) => ({
            actorId: req.user!.id,
            entityType: "ExceptionFlag",
            entityId: row.id,
            action: "AUTO_FLAGGED",
            after: { category: row.category, title: row.title, description: row.description },
          })),
        });
      return rows.length;
    });
    res.json({ created });
  }),
);

approvalsRouter.get(
  "/audit",
  reviewers,
  asyncHandler(async (req, res) => {
    const filter = id.optional();
    const { page, limit, ...where } = paginationSchema
      .extend({ actorId: filter, entityType: filter, entityId: filter, action: filter })
      .parse(req.query);
    const [total, data] = await prisma.$transaction([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        include: { actor: person },
        orderBy,
        take: limit,
        skip: (page - 1) * limit,
      }),
    ]);
    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  }),
);
