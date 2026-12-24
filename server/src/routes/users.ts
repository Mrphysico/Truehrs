import bcrypt from "bcrypt";
import { Role } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { AppError, asyncHandler } from "../utils/errors";
import { buildPaginationMeta, paginationSchema } from "../utils/pagination";

export const usersRouter = Router();

const userSelect = {
  id: true,
  name: true,
  email: true,
  employeeCode: true,
  role: true,
  consentAt: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { faceEmbeddings: true } },
} as const;

const createUserSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email(),
  employeeCode: z.string().trim().min(1).max(64),
  password: z.string().min(8).max(128).optional(),
  role: z.nativeEnum(Role).default(Role.MEMBER),
  consentAt: z.string().datetime().nullable().optional(),
  active: z.boolean().default(true),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().optional(),
  employeeCode: z.string().trim().min(1).max(64).optional(),
  password: z.string().min(8).max(128).nullable().optional(),
  role: z.nativeEnum(Role).optional(),
  consentAt: z.string().datetime().nullable().optional(),
  active: z.boolean().optional(),
});

// Accepts embeddings only — never images or video
const addFaceEmbeddingSchema = z.object({
  vector: z.array(z.number().finite()).min(64).max(1024),
  model: z.string().trim().min(1).max(64).default("sface_2021dec"),
});

usersRouter.use(requireAuth);

// GET /api/users (ADMIN, MANAGER)
usersRouter.get(
  "/",
  requireRole(Role.ADMIN, Role.MANAGER),
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";

    const where = search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { email: { contains: search, mode: "insensitive" as const } },
            { employeeCode: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {};

    const [total, users] = await prisma.$transaction([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: userSelect,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    res.json({
      data: users,
      pagination: buildPaginationMeta(page, limit, total),
    });
  })
);

// GET /api/users/:id (ADMIN, MANAGER, or own record for MEMBER)
usersRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);
    if (req.user!.role === Role.MEMBER && req.user!.id !== targetId) {
      throw new AppError(403, "Insufficient permissions.");
    }

    const user = await prisma.user.findUnique({
      where: { id: targetId },
      select: userSelect,
    });
    if (!user) {
      throw new AppError(404, "User not found.");
    }
    res.json({ user });
  })
);

// POST /api/users (ADMIN)
usersRouter.post(
  "/",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = createUserSchema.parse(req.body);
    const passwordHash = input.password ? await bcrypt.hash(input.password, 12) : null;

    const user = await prisma.user.create({
      data: {
        name: input.name,
        email: input.email.toLowerCase(),
        employeeCode: input.employeeCode,
        passwordHash,
        role: input.role,
        consentAt: input.consentAt ? new Date(input.consentAt) : null,
        active: input.active,
      },
      select: userSelect,
    });

    res.status(201).json({ user });
  })
);

// PATCH /api/users/:id (ADMIN)
usersRouter.patch(
  "/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);
    const input = updateUserSchema.parse(req.body);

    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.email !== undefined) data.email = input.email.toLowerCase();
    if (input.employeeCode !== undefined) data.employeeCode = input.employeeCode;
    if (input.role !== undefined) data.role = input.role;
    if (input.active !== undefined) data.active = input.active;
    if (input.consentAt !== undefined) {
      data.consentAt = input.consentAt ? new Date(input.consentAt) : null;
    }
    if (input.password !== undefined) {
      data.passwordHash = input.password ? await bcrypt.hash(input.password, 12) : null;
    }

    const user = await prisma.user.update({
      where: { id: targetId },
      data,
      select: userSelect,
    });

    res.json({ user });
  })
);

// DELETE /api/users/:id (ADMIN) — cascades and removes face embeddings
usersRouter.delete(
  "/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);
    await prisma.user.delete({ where: { id: targetId } });
    res.status(204).send();
  })
);

// POST /api/users/:id/faces (ADMIN) — accepts embeddings only, requires consent
usersRouter.post(
  "/:id/faces",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);

    // Explicitly reject image uploads
    const contentType = req.headers["content-type"] || "";
    if (contentType.includes("multipart/form-data")) {
      throw new AppError(
        400,
        "Images are not accepted. Send a JSON body with { vector, model }."
      );
    }

    const input = addFaceEmbeddingSchema.parse(req.body);

    const user = await prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true, consentAt: true, active: true },
    });
    if (!user) {
      throw new AppError(404, "User not found.");
    }
    if (!user.consentAt) {
      throw new AppError(
        409,
        "Face consent is required before enrolling embeddings. Set consentAt on the user first."
      );
    }

    const embedding = await prisma.faceEmbedding.create({
      data: {
        userId: user.id,
        vector: input.vector,
        model: input.model,
      },
      select: {
        id: true,
        userId: true,
        model: true,
        createdAt: true,
      },
    });

    const totalSamples = await prisma.faceEmbedding.count({ where: { userId: user.id } });
    res.status(201).json({ embedding, totalSamples });
  })
);

// DELETE /api/users/:id/faces (ADMIN) — removes all embeddings for the user
usersRouter.delete(
  "/:id/faces",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);
    const user = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
    if (!user) {
      throw new AppError(404, "User not found.");
    }

    const result = await prisma.faceEmbedding.deleteMany({
      where: { userId: targetId },
    });

    res.json({ deletedCount: result.count });
  })
);

// GET /api/users/:id/attendance (ADMIN, MANAGER, or own records for MEMBER)
usersRouter.get(
  "/:id/attendance",
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);
    if (req.user!.role === Role.MEMBER && req.user!.id !== targetId) {
      throw new AppError(403, "Insufficient permissions.");
    }

    const { page, limit } = paginationSchema.parse(req.query);
    const [total, records] = await prisma.$transaction([
      prisma.attendance.count({ where: { userId: targetId } }),
      prisma.attendance.findMany({
        where: { userId: targetId },
        orderBy: { markedAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          session: {
            select: { id: true, title: true, startsAt: true, lateAfter: true, endsAt: true },
          },
        },
      }),
    ]);

    res.json({
      data: records,
      pagination: buildPaginationMeta(page, limit, total),
    });
  })
);
