import { EmploymentType, Role } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth, requireRole } from "../middleware/auth";
import { AppError, asyncHandler } from "../utils/errors";
import { buildPaginationMeta, paginationSchema } from "../utils/pagination";

export const hrRouter = Router();

hrRouter.use(requireAuth, requireRole(Role.ADMIN, Role.MANAGER));

// --- Zod schemas ---

const companyCreateSchema = z.object({
  name: z.string().trim().min(1).max(160),
  code: z.string().trim().min(1).max(40),
  active: z.boolean().default(true),
});
const companyUpdateSchema = companyCreateSchema.partial();

const plantCreateSchema = z.object({
  companyId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(160),
  code: z.string().trim().min(1).max(40),
  location: z.string().trim().max(200).nullable().optional(),
  active: z.boolean().default(true),
});
const plantUpdateSchema = plantCreateSchema.partial();

const sectionCreateSchema = z.object({
  plantId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(160),
  code: z.string().trim().min(1).max(40),
  active: z.boolean().default(true),
});
const sectionUpdateSchema = sectionCreateSchema.partial();

const departmentCreateSchema = z.object({
  sectionId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(160),
  code: z.string().trim().min(1).max(40),
  active: z.boolean().default(true),
});
const departmentUpdateSchema = departmentCreateSchema.partial();

const designationCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(1).max(40),
  level: z.string().trim().max(60).nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  active: z.boolean().default(true),
});
const designationUpdateSchema = designationCreateSchema.partial();

const contractorCreateSchema = z.object({
  name: z.string().trim().min(1).max(160),
  code: z.string().trim().min(1).max(40),
  contactName: z.string().trim().max(120).nullable().optional(),
  contactEmail: z.string().trim().email().nullable().optional(),
  contactPhone: z.string().trim().max(40).nullable().optional(),
  contractScope: z.string().trim().max(500).nullable().optional(),
  validFrom: z.string().datetime().nullable().optional(),
  validUntil: z.string().datetime().nullable().optional(),
  approvedManpower: z.number().int().min(0).nullable().optional(),
  active: z.boolean().default(true),
});
const contractorUpdateSchema = contractorCreateSchema.partial();

// --- Overview & Org Tree ---

// GET /api/hr/overview — quick dashboard counts for HR Admin frontend
hrRouter.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    const [
      totalPeople,
      activePeople,
      employees,
      contractWorkers,
      exitedPeople,
      consentedPeople,
      companies,
      plants,
      sections,
      departments,
      designations,
      contractors,
    ] = await prisma.$transaction([
      prisma.user.count(),
      prisma.user.count({ where: { active: true } }),
      prisma.user.count({ where: { employmentType: EmploymentType.EMPLOYEE, active: true } }),
      prisma.user.count({ where: { employmentType: EmploymentType.CONTRACT_WORKER, active: true } }),
      prisma.user.count({ where: { active: false } }),
      prisma.user.count({ where: { consentAt: { not: null }, active: true } }),
      prisma.company.count({ where: { active: true } }),
      prisma.plant.count({ where: { active: true } }),
      prisma.section.count({ where: { active: true } }),
      prisma.department.count({ where: { active: true } }),
      prisma.designation.count({ where: { active: true } }),
      prisma.contractor.count({ where: { active: true } }),
    ]);

    res.json({
      workforce: {
        totalPeople,
        activePeople,
        employees,
        contractWorkers,
        exitedPeople,
        consentedPeople,
      },
      masters: {
        companies,
        plants,
        sections,
        departments,
        designations,
        contractors,
      },
    });
  })
);

// GET /api/hr/org-tree — nested Company -> Plant -> Section -> Department for dropdowns
hrRouter.get(
  "/org-tree",
  asyncHandler(async (_req, res) => {
    const companies = await prisma.company.findMany({
      orderBy: { name: "asc" },
      include: {
        plants: {
          orderBy: { name: "asc" },
          include: {
            sections: {
              orderBy: { name: "asc" },
              include: {
                departments: {
                  orderBy: { name: "asc" },
                },
              },
            },
          },
        },
      },
    });

    res.json({ data: companies });
  })
);

// --- Companies ---

hrRouter.get(
  "/companies",
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const [total, data] = await prisma.$transaction([
      prisma.company.count(),
      prisma.company.findMany({
        orderBy: { name: "asc" },
        skip: (page - 1) * limit,
        take: limit,
        include: { _count: { select: { plants: true } } },
      }),
    ]);
    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  })
);

hrRouter.post(
  "/companies",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = companyCreateSchema.parse(req.body);
    const company = await prisma.company.create({ data: input });
    res.status(201).json({ company });
  })
);

hrRouter.patch(
  "/companies/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = companyUpdateSchema.parse(req.body);
    const company = await prisma.company.update({
      where: { id: String(req.params.id) },
      data: input,
    });
    res.json({ company });
  })
);

hrRouter.delete(
  "/companies/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    await prisma.company.delete({ where: { id: String(req.params.id) } });
    res.status(204).send();
  })
);

// --- Plants ---

hrRouter.get(
  "/plants",
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const companyId = typeof req.query.companyId === "string" ? req.query.companyId : undefined;
    const where = companyId ? { companyId } : {};

    const [total, data] = await prisma.$transaction([
      prisma.plant.count({ where }),
      prisma.plant.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          company: { select: { id: true, name: true, code: true } },
          _count: { select: { sections: true, users: true } },
        },
      }),
    ]);
    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  })
);

hrRouter.post(
  "/plants",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = plantCreateSchema.parse(req.body);
    const company = await prisma.company.findUnique({ where: { id: input.companyId }, select: { id: true } });
    if (!company) throw new AppError(404, "Company not found.");
    const plant = await prisma.plant.create({ data: input });
    res.status(201).json({ plant });
  })
);

hrRouter.patch(
  "/plants/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = plantUpdateSchema.parse(req.body);
    if (input.companyId) {
      const company = await prisma.company.findUnique({ where: { id: input.companyId }, select: { id: true } });
      if (!company) throw new AppError(404, "Company not found.");
    }
    const plant = await prisma.plant.update({
      where: { id: String(req.params.id) },
      data: input,
    });
    res.json({ plant });
  })
);

hrRouter.delete(
  "/plants/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    await prisma.plant.delete({ where: { id: String(req.params.id) } });
    res.status(204).send();
  })
);

// --- Sections ---

hrRouter.get(
  "/sections",
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const plantId = typeof req.query.plantId === "string" ? req.query.plantId : undefined;
    const where = plantId ? { plantId } : {};

    const [total, data] = await prisma.$transaction([
      prisma.section.count({ where }),
      prisma.section.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          plant: { select: { id: true, name: true, code: true } },
          _count: { select: { departments: true, users: true } },
        },
      }),
    ]);
    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  })
);

hrRouter.post(
  "/sections",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = sectionCreateSchema.parse(req.body);
    const plant = await prisma.plant.findUnique({ where: { id: input.plantId }, select: { id: true } });
    if (!plant) throw new AppError(404, "Plant not found.");
    const section = await prisma.section.create({ data: input });
    res.status(201).json({ section });
  })
);

hrRouter.patch(
  "/sections/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = sectionUpdateSchema.parse(req.body);
    if (input.plantId) {
      const plant = await prisma.plant.findUnique({ where: { id: input.plantId }, select: { id: true } });
      if (!plant) throw new AppError(404, "Plant not found.");
    }
    const section = await prisma.section.update({
      where: { id: String(req.params.id) },
      data: input,
    });
    res.json({ section });
  })
);

hrRouter.delete(
  "/sections/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    await prisma.section.delete({ where: { id: String(req.params.id) } });
    res.status(204).send();
  })
);

// --- Departments ---

hrRouter.get(
  "/departments",
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const sectionId = typeof req.query.sectionId === "string" ? req.query.sectionId : undefined;
    const where = sectionId ? { sectionId } : {};

    const [total, data] = await prisma.$transaction([
      prisma.department.count({ where }),
      prisma.department.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          section: { select: { id: true, name: true, code: true, plantId: true } },
          _count: { select: { users: true } },
        },
      }),
    ]);
    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  })
);

hrRouter.post(
  "/departments",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = departmentCreateSchema.parse(req.body);
    const section = await prisma.section.findUnique({ where: { id: input.sectionId }, select: { id: true } });
    if (!section) throw new AppError(404, "Section not found.");
    const department = await prisma.department.create({ data: input });
    res.status(201).json({ department });
  })
);

hrRouter.patch(
  "/departments/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = departmentUpdateSchema.parse(req.body);
    if (input.sectionId) {
      const section = await prisma.section.findUnique({ where: { id: input.sectionId }, select: { id: true } });
      if (!section) throw new AppError(404, "Section not found.");
    }
    const department = await prisma.department.update({
      where: { id: String(req.params.id) },
      data: input,
    });
    res.json({ department });
  })
);

hrRouter.delete(
  "/departments/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    await prisma.department.delete({ where: { id: String(req.params.id) } });
    res.status(204).send();
  })
);

// --- Designations ---

hrRouter.get(
  "/designations",
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const [total, data] = await prisma.$transaction([
      prisma.designation.count(),
      prisma.designation.findMany({
        orderBy: { name: "asc" },
        skip: (page - 1) * limit,
        take: limit,
        include: { _count: { select: { users: true } } },
      }),
    ]);
    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  })
);

hrRouter.post(
  "/designations",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = designationCreateSchema.parse(req.body);
    const designation = await prisma.designation.create({ data: input });
    res.status(201).json({ designation });
  })
);

hrRouter.patch(
  "/designations/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = designationUpdateSchema.parse(req.body);
    const designation = await prisma.designation.update({
      where: { id: String(req.params.id) },
      data: input,
    });
    res.json({ designation });
  })
);

hrRouter.delete(
  "/designations/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    await prisma.designation.delete({ where: { id: String(req.params.id) } });
    res.status(204).send();
  })
);

// --- Contractors ---

hrRouter.get(
  "/contractors",
  asyncHandler(async (req, res) => {
    const { page, limit } = paginationSchema.parse(req.query);
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const where = search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { code: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {};

    const [total, data] = await prisma.$transaction([
      prisma.contractor.count({ where }),
      prisma.contractor.findMany({
        where,
        orderBy: { name: "asc" },
        skip: (page - 1) * limit,
        take: limit,
        include: { _count: { select: { users: true } } },
      }),
    ]);
    res.json({ data, pagination: buildPaginationMeta(page, limit, total) });
  })
);

hrRouter.post(
  "/contractors",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = contractorCreateSchema.parse(req.body);
    const validFrom = input.validFrom ? new Date(input.validFrom) : null;
    const validUntil = input.validUntil ? new Date(input.validUntil) : null;
    if (validFrom && validUntil && validFrom >= validUntil) {
      throw new AppError(400, "validFrom must be before validUntil.");
    }
    const contractor = await prisma.contractor.create({
      data: {
        ...input,
        validFrom,
        validUntil,
      },
    });
    res.status(201).json({ contractor });
  })
);

hrRouter.patch(
  "/contractors/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    const input = contractorUpdateSchema.parse(req.body);
    const data: Record<string, unknown> = { ...input };
    if (input.validFrom !== undefined) {
      data.validFrom = input.validFrom ? new Date(input.validFrom) : null;
    }
    if (input.validUntil !== undefined) {
      data.validUntil = input.validUntil ? new Date(input.validUntil) : null;
    }
    const contractor = await prisma.contractor.update({
      where: { id: String(req.params.id) },
      data,
    });
    res.json({ contractor });
  })
);

hrRouter.delete(
  "/contractors/:id",
  requireRole(Role.ADMIN),
  asyncHandler(async (req, res) => {
    await prisma.contractor.delete({ where: { id: String(req.params.id) } });
    res.status(204).send();
  })
);
