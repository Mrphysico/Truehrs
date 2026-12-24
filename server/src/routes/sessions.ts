import { Role } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { AppError, asyncHandler } from "../utils/errors";
import { buildPaginationMeta, paginationSchema } from "../utils/pagination";

export const sessionsRouter = Router();

const createSessionSchema = z.object({
  title: z.string().trim().min(1).max(160),
  startsAt: z.string().datetime(),
  lateAfter: z.string().datetime(),
  endsAt: z.string().datetime(),
});

const updateSessionSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  startsAt: z.string().datetime().optional(),
  lateAfter: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
});

function validateSessionWindow(startsAt: Date, lateAfter: Date, endsAt: Date): void {
  if (startsAt >= endsAt) {
    throw new AppError(400, "startsAt must be before endsAt.");
  }
  if (lateAfter < startsAt || lateAfter > endsAt) {
    throw new AppError(400, "lateAfter must be between startsAt and endsAt.");
  }
}

async function assertNoOverlap(
  startsAt: Date,
  endsAt: Date,
  excludeId?: string
): Promise<void> {
  const overlapping = await prisma.session.findFirst({
    where: {
      ...(excludeId ? { id: { not: excludeId } } : {}),
      startsAt: { lt: endsAt },
      endsAt: { gt: startsAt },
    },
    select: { id: true, title: true, startsAt: true, endsAt: true },
  });

  if (overlapping) {
    throw new AppError(
      409,
      `Session overlaps with existing session '${overlapping.title}'.`,
      { conflictingSessionId: overlapping.id }
    );
  }
}

sessionsRouter.use(requireAuth);

// GET /api/sessions (authenticated, paginated)
sessionsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const [total, sessions] = await prisma.$transaction([
      prisma.session.count(),
      prisma.session.findMany({
        orderBy: { startsAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: { _count: { select: { attendances: true } } },
      }),
    ]);

    res.json({
      data: sessions,
      pagination: buildPaginationMeta(page, limit, total),
    });
  })
);

// POST /api/sessions (ADMIN, MANAGER)
sessionsRouter.post(
  "/",
  requireRole(Role.ADMIN, Role.MANAGER),
  asyncHandler(async (req, res) => {
    const input = createSessionSchema.parse(req.body);
    const startsAt = new Date(input.startsAt);
    const lateAfter = new Date(input.lateAfter);
    const endsAt = new Date(input.endsAt);

    validateSessionWindow(startsAt, lateAfter, endsAt);
    await assertNoOverlap(startsAt, endsAt);

    const session = await prisma.session.create({
      data: {
        title: input.title,
        startsAt,
        lateAfter,
        endsAt,
      },
    });

    res.status(201).json({ session });
  })
);

// PATCH /api/sessions/:id (ADMIN, MANAGER)
sessionsRouter.patch(
  "/:id",
  requireRole(Role.ADMIN, Role.MANAGER),
  asyncHandler(async (req, res) => {
    const sessionId = String(req.params.id);
    const input = updateSessionSchema.parse(req.body);

    const existing = await prisma.session.findUnique({ where: { id: sessionId } });
    if (!existing) {
      throw new AppError(404, "Session not found.");
    }

    const startsAt = input.startsAt ? new Date(input.startsAt) : existing.startsAt;
    const lateAfter = input.lateAfter ? new Date(input.lateAfter) : existing.lateAfter;
    const endsAt = input.endsAt ? new Date(input.endsAt) : existing.endsAt;

    validateSessionWindow(startsAt, lateAfter, endsAt);
    await assertNoOverlap(startsAt, endsAt, sessionId);

    const session = await prisma.session.update({
      where: { id: sessionId },
      data: {
        title: input.title ?? existing.title,
        startsAt,
        lateAfter,
        endsAt,
      },
    });

    res.json({ session });
  })
);
