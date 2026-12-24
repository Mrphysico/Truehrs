import { AttendanceMethod, AttendanceStatus, EventResult, Prisma, Role } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { requireDeviceKey } from "../middleware/deviceAuth";
import { AppError, asyncHandler } from "../utils/errors";
import { buildPaginationMeta, paginationSchema } from "../utils/pagination";

export const attendanceRouter = Router();

const manualAttendanceSchema = z.object({
  userId: z.string().min(1),
  sessionId: z.string().min(1),
  status: z.nativeEnum(AttendanceStatus),
  markedAt: z.string().datetime().optional(),
});

const correctAttendanceSchema = z.object({
  status: z.nativeEnum(AttendanceStatus),
  score: z.number().min(0).max(1).nullable().optional(),
});

const singleEventSchema = z.object({
  eventId: z.string().trim().min(1).max(128),
  userId: z.string().trim().min(1).max(128),
  score: z.number().finite().min(0).max(1),
  seenAt: z.string().datetime(),
});

const ingestBodySchema = z.union([
  singleEventSchema,
  z.object({ events: z.array(singleEventSchema).min(1).max(100) }),
]);

export async function processAttendanceEvent(input: z.infer<typeof singleEventSchema>) {
  const seenAt = new Date(input.seenAt);

  // Idempotency check by eventId
  const existingEvent = await prisma.attendanceEvent.findUnique({
    where: { eventId: input.eventId },
  });
  if (existingEvent) {
    return {
      eventId: existingEvent.eventId,
      result: existingEvent.result,
      duplicate: true,
    };
  }

  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, active: true },
  });

  if (!user) {
    const saved = await prisma.attendanceEvent.create({
      data: {
        eventId: input.eventId,
        userId: null,
        score: input.score,
        seenAt,
        result: EventResult.USER_NOT_FOUND,
      },
    });
    return { eventId: saved.eventId, result: saved.result, duplicate: false };
  }

  if (!user.active) {
    const saved = await prisma.attendanceEvent.create({
      data: {
        eventId: input.eventId,
        userId: user.id,
        score: input.score,
        seenAt,
        result: EventResult.USER_INACTIVE,
      },
    });
    return { eventId: saved.eventId, result: saved.result, duplicate: false };
  }

  // Match session by seenAt (UTC), NOT arrival time
  const session = await prisma.session.findFirst({
    where: {
      startsAt: { lte: seenAt },
      endsAt: { gte: seenAt },
    },
    orderBy: { startsAt: "asc" },
  });

  if (!session) {
    const saved = await prisma.attendanceEvent.create({
      data: {
        eventId: input.eventId,
        userId: user.id,
        score: input.score,
        seenAt,
        result: EventResult.NO_ACTIVE_SESSION,
      },
    });
    return { eventId: saved.eventId, result: saved.result, duplicate: false };
  }

  const status =
    seenAt > session.lateAfter ? AttendanceStatus.LATE : AttendanceStatus.PRESENT;
  const eventResult =
    status === AttendanceStatus.LATE
      ? EventResult.MARKED_LATE
      : EventResult.MARKED_PRESENT;

  try {
    return await prisma.$transaction(async (tx) => {
      const alreadyMarked = await tx.attendance.findUnique({
        where: {
          userId_sessionId: { userId: user.id, sessionId: session.id },
        },
      });

      if (alreadyMarked) {
        const saved = await tx.attendanceEvent.create({
          data: {
            eventId: input.eventId,
            userId: user.id,
            score: input.score,
            seenAt,
            result: EventResult.DUPLICATE_IGNORED,
          },
        });
        return {
          eventId: saved.eventId,
          result: saved.result,
          sessionId: session.id,
          duplicate: false,
        };
      }

      const attendance = await tx.attendance.create({
        data: {
          userId: user.id,
          sessionId: session.id,
          status,
          method: AttendanceMethod.FACE,
          score: input.score,
          markedAt: seenAt,
        },
      });

      const saved = await tx.attendanceEvent.create({
        data: {
          eventId: input.eventId,
          userId: user.id,
          score: input.score,
          seenAt,
          result: eventResult,
        },
      });

      return {
        eventId: saved.eventId,
        result: saved.result,
        sessionId: session.id,
        attendanceId: attendance.id,
        status: attendance.status,
        duplicate: false,
      };
    });
  } catch (err) {
    // Handle concurrent duplicate eventId cleanly
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const raced = await prisma.attendanceEvent.findUnique({
        where: { eventId: input.eventId },
      });
      if (raced) {
        return { eventId: raced.eventId, result: raced.result, duplicate: true };
      }
    }
    throw err;
  }
}

// POST /api/attendance/events (protected by X-Device-Key)
attendanceRouter.post(
  "/events",
  requireDeviceKey,
  asyncHandler(async (req, res) => {
    const parsed = ingestBodySchema.parse(req.body);
    if ("events" in parsed) {
      const results = [];
      for (const item of parsed.events) {
        results.push(await processAttendanceEvent(item));
      }
      res.status(200).json({ results });
      return;
    }

    const result = await processAttendanceEvent(parsed);
    res.status(result.duplicate ? 200 : 201).json(result);
  })
);

// GET /api/attendance (ADMIN, MANAGER)
attendanceRouter.get(
  "/",
  requireAuth,
  requireRole(Role.ADMIN, Role.MANAGER),
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const sessionId = typeof req.query.sessionId === "string" ? req.query.sessionId : undefined;
    const userId = typeof req.query.userId === "string" ? req.query.userId : undefined;
    const statusParam = typeof req.query.status === "string" ? req.query.status : undefined;
    const status = statusParam
      ? z.nativeEnum(AttendanceStatus).parse(statusParam)
      : undefined;

    const where: Prisma.AttendanceWhereInput = {
      ...(sessionId ? { sessionId } : {}),
      ...(userId ? { userId } : {}),
      ...(status ? { status } : {}),
    };

    const [total, records] = await prisma.$transaction([
      prisma.attendance.count({ where }),
      prisma.attendance.findMany({
        where,
        orderBy: { markedAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          user: { select: { id: true, name: true, email: true, employeeCode: true } },
          session: { select: { id: true, title: true, startsAt: true, lateAfter: true, endsAt: true } },
        },
      }),
    ]);

    res.json({
      data: records,
      pagination: buildPaginationMeta(page, limit, total),
    });
  })
);

// POST /api/attendance (ADMIN, MANAGER — manual add)
attendanceRouter.post(
  "/",
  requireAuth,
  requireRole(Role.ADMIN, Role.MANAGER),
  asyncHandler(async (req, res) => {
    const input = manualAttendanceSchema.parse(req.body);
    const [user, session] = await Promise.all([
      prisma.user.findUnique({ where: { id: input.userId }, select: { id: true } }),
      prisma.session.findUnique({ where: { id: input.sessionId }, select: { id: true } }),
    ]);
    if (!user) throw new AppError(404, "User not found.");
    if (!session) throw new AppError(404, "Session not found.");

    const attendance = await prisma.attendance.create({
      data: {
        userId: input.userId,
        sessionId: input.sessionId,
        status: input.status,
        method: AttendanceMethod.MANUAL,
        score: null,
        markedAt: input.markedAt ? new Date(input.markedAt) : new Date(),
      },
      include: {
        user: { select: { id: true, name: true, employeeCode: true } },
        session: { select: { id: true, title: true } },
      },
    });

    res.status(201).json({ attendance });
  })
);

// PATCH /api/attendance/:id (ADMIN, MANAGER — correct status/score)
attendanceRouter.patch(
  "/:id",
  requireAuth,
  requireRole(Role.ADMIN, Role.MANAGER),
  asyncHandler(async (req, res) => {
    const attendanceId = String(req.params.id);
    const input = correctAttendanceSchema.parse(req.body);

    const attendance = await prisma.attendance.update({
      where: { id: attendanceId },
      data: {
        status: input.status,
        ...(input.score !== undefined ? { score: input.score } : {}),
      },
      include: {
        user: { select: { id: true, name: true, employeeCode: true } },
        session: { select: { id: true, title: true } },
      },
    });

    res.json({ attendance });
  })
);
