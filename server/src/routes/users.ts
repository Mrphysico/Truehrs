import bcrypt from "bcrypt";
import { EmploymentEventType, EmploymentType, Role } from "@prisma/client";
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
  employmentType: true,
  phone: true,
  joinedAt: true,
  exitedAt: true,
  consentAt: true,
  active: true,
  plantId: true,
  sectionId: true,
  departmentId: true,
  designationId: true,
  contractorId: true,
  plant: { select: { id: true, name: true, code: true } },
  section: { select: { id: true, name: true, code: true } },
  department: { select: { id: true, name: true, code: true } },
  designation: { select: { id: true, name: true, code: true } },
  contractor: { select: { id: true, name: true, code: true } },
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
  employmentType: z.nativeEnum(EmploymentType).default(EmploymentType.EMPLOYEE),
  phone: z.string().trim().max(40).nullable().optional(),
  joinedAt: z.string().datetime().nullable().optional(),
  consentAt: z.string().datetime().nullable().optional(),
  active: z.boolean().default(true),
  plantId: z.string().trim().min(1).nullable().optional(),
  sectionId: z.string().trim().min(1).nullable().optional(),
  departmentId: z.string().trim().min(1).nullable().optional(),
  designationId: z.string().trim().min(1).nullable().optional(),
  contractorId: z.string().trim().min(1).nullable().optional(),
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().optional(),
  employeeCode: z.string().trim().min(1).max(64).optional(),
  password: z.string().min(8).max(128).nullable().optional(),
  role: z.nativeEnum(Role).optional(),
  employmentType: z.nativeEnum(EmploymentType).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  joinedAt: z.string().datetime().nullable().optional(),
  exitedAt: z.string().datetime().nullable().optional(),
  consentAt: z.string().datetime().nullable().optional(),
  active: z.boolean().optional(),
  plantId: z.string().trim().min(1).nullable().optional(),
  sectionId: z.string().trim().min(1).nullable().optional(),
  departmentId: z.string().trim().min(1).nullable().optional(),
  designationId: z.string().trim().min(1).nullable().optional(),
  contractorId: z.string().trim().min(1).nullable().optional(),
});

const transferUserSchema = z.object({
  eventType: z
    .enum([EmploymentEventType.TRANSFERRED, EmploymentEventType.PROMOTED])
    .default(EmploymentEventType.TRANSFERRED),
  plantId: z.string().trim().min(1).nullable().optional(),
  sectionId: z.string().trim().min(1).nullable().optional(),
  departmentId: z.string().trim().min(1).nullable().optional(),
  designationId: z.string().trim().min(1).nullable().optional(),
  contractorId: z.string().trim().min(1).nullable().optional(),
  reason: z.string().trim().max(500).optional(),
  effectiveAt: z.string().datetime().optional(),
});

const exitUserSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  exitedAt: z.string().datetime().optional(),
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
    const roleParam = typeof req.query.role === "string" ? req.query.role : undefined;
    const empTypeParam =
      typeof req.query.employmentType === "string" ? req.query.employmentType : undefined;
    const activeParam = typeof req.query.active === "string" ? req.query.active : undefined;

    const where: Record<string, unknown> = {};
    if (search) {
      where.OR = [
        { name: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { employeeCode: { contains: search, mode: "insensitive" } },
      ];
    }
    if (roleParam) where.role = z.nativeEnum(Role).parse(roleParam);
    if (empTypeParam) where.employmentType = z.nativeEnum(EmploymentType).parse(empTypeParam);
    if (activeParam === "true") where.active = true;
    if (activeParam === "false") where.active = false;
    if (typeof req.query.plantId === "string" && req.query.plantId) {
      where.plantId = req.query.plantId;
    }
    if (typeof req.query.sectionId === "string" && req.query.sectionId) {
      where.sectionId = req.query.sectionId;
    }
    if (typeof req.query.departmentId === "string" && req.query.departmentId) {
      where.departmentId = req.query.departmentId;
    }
    if (typeof req.query.designationId === "string" && req.query.designationId) {
      where.designationId = req.query.designationId;
    }
    if (typeof req.query.contractorId === "string" && req.query.contractorId) {
      where.contractorId = req.query.contractorId;
    }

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
    const joinedAt = input.joinedAt ? new Date(input.joinedAt) : new Date();

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name: input.name,
          email: input.email.toLowerCase(),
          employeeCode: input.employeeCode,
          passwordHash,
          role: input.role,
          employmentType: input.employmentType,
          phone: input.phone ?? null,
          joinedAt,
          consentAt: input.consentAt ? new Date(input.consentAt) : null,
          active: input.active,
          plantId: input.plantId ?? null,
          sectionId: input.sectionId ?? null,
          departmentId: input.departmentId ?? null,
          designationId: input.designationId ?? null,
          contractorId: input.contractorId ?? null,
        },
        select: userSelect,
      });

      await tx.employmentHistory.create({
        data: {
          userId: created.id,
          eventType: EmploymentEventType.JOINED,
          plantId: created.plantId,
          sectionId: created.sectionId,
          departmentId: created.departmentId,
          designationId: created.designationId,
          contractorId: created.contractorId,
          effectiveAt: joinedAt,
          createdById: req.user!.id,
        },
      });

      return created;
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

    const existing = await prisma.user.findUnique({ where: { id: targetId } });
    if (!existing) {
      throw new AppError(404, "User not found.");
    }

    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.email !== undefined) data.email = input.email.toLowerCase();
    if (input.employeeCode !== undefined) data.employeeCode = input.employeeCode;
    if (input.role !== undefined) data.role = input.role;
    if (input.employmentType !== undefined) data.employmentType = input.employmentType;
    if (input.phone !== undefined) data.phone = input.phone;
    if (input.active !== undefined) data.active = input.active;
    if (input.plantId !== undefined) data.plantId = input.plantId;
    if (input.sectionId !== undefined) data.sectionId = input.sectionId;
    if (input.departmentId !== undefined) data.departmentId = input.departmentId;
    if (input.designationId !== undefined) data.designationId = input.designationId;
    if (input.contractorId !== undefined) data.contractorId = input.contractorId;
    if (input.joinedAt !== undefined) {
      data.joinedAt = input.joinedAt ? new Date(input.joinedAt) : null;
    }
    if (input.exitedAt !== undefined) {
      data.exitedAt = input.exitedAt ? new Date(input.exitedAt) : null;
    }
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

    if (input.active === true && !existing.active) {
      await prisma.employmentHistory.create({
        data: {
          userId: targetId,
          eventType: EmploymentEventType.REACTIVATED,
          plantId: user.plantId,
          sectionId: user.sectionId,
          departmentId: user.departmentId,
          designationId: user.designationId,
          contractorId: user.contractorId,
          createdById: req.user!.id,
        },
      });
    }

    res.json({ user });
  })
);

// POST /api/users/:id/transfer (ADMIN) — transfer/promote & log history
usersRouter.post(
  "/:id/transfer",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);
    const input = transferUserSchema.parse(req.body);
    const existing = await prisma.user.findUnique({ where: { id: targetId } });
    if (!existing) throw new AppError(404, "User not found.");

    const effectiveAt = input.effectiveAt ? new Date(input.effectiveAt) : new Date();
    const nextPlantId = input.plantId !== undefined ? input.plantId : existing.plantId;
    const nextSectionId = input.sectionId !== undefined ? input.sectionId : existing.sectionId;
    const nextDepartmentId =
      input.departmentId !== undefined ? input.departmentId : existing.departmentId;
    const nextDesignationId =
      input.designationId !== undefined ? input.designationId : existing.designationId;
    const nextContractorId =
      input.contractorId !== undefined ? input.contractorId : existing.contractorId;

    const [user, history] = await prisma.$transaction([
      prisma.user.update({
        where: { id: targetId },
        data: {
          plantId: nextPlantId,
          sectionId: nextSectionId,
          departmentId: nextDepartmentId,
          designationId: nextDesignationId,
          contractorId: nextContractorId,
        },
        select: userSelect,
      }),
      prisma.employmentHistory.create({
        data: {
          userId: targetId,
          eventType: input.eventType,
          plantId: nextPlantId,
          sectionId: nextSectionId,
          departmentId: nextDepartmentId,
          designationId: nextDesignationId,
          contractorId: nextContractorId,
          reason: input.reason ?? null,
          effectiveAt,
          createdById: req.user!.id,
        },
      }),
    ]);

    res.json({ user, history });
  })
);

// POST /api/users/:id/exit (ADMIN) — mark exited (worker drops face on next sync)
usersRouter.post(
  "/:id/exit",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);
    const input = exitUserSchema.parse(req.body);
    const existing = await prisma.user.findUnique({ where: { id: targetId } });
    if (!existing) throw new AppError(404, "User not found.");

    const exitedAt = input.exitedAt ? new Date(input.exitedAt) : new Date();

    const [user, history] = await prisma.$transaction([
      prisma.user.update({
        where: { id: targetId },
        data: { active: false, exitedAt },
        select: userSelect,
      }),
      prisma.employmentHistory.create({
        data: {
          userId: targetId,
          eventType: EmploymentEventType.EXITED,
          plantId: existing.plantId,
          sectionId: existing.sectionId,
          departmentId: existing.departmentId,
          designationId: existing.designationId,
          contractorId: existing.contractorId,
          reason: input.reason ?? null,
          effectiveAt: exitedAt,
          createdById: req.user!.id,
        },
      }),
    ]);

    res.json({ user, history });
  })
);

// GET /api/users/:id/history (ADMIN, MANAGER, or own history for MEMBER)
usersRouter.get(
  "/:id/history",
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);
    if (req.user!.role === Role.MEMBER && req.user!.id !== targetId) {
      throw new AppError(403, "Insufficient permissions.");
    }

    const history = await prisma.employmentHistory.findMany({
      where: { userId: targetId },
      orderBy: { effectiveAt: "desc" },
    });

    res.json({ data: history });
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
