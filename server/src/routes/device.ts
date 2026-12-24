import { Router } from "express";
import { prisma } from "../config/prisma";
import { requireDeviceKey } from "../middleware/deviceAuth";
import { asyncHandler } from "../utils/errors";

export const deviceRouter = Router();

deviceRouter.use(requireDeviceKey);

// GET /api/device/embeddings — active consented users + their vectors
deviceRouter.get(
  "/embeddings",
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({
      where: {
        active: true,
        consentAt: { not: null },
        faceEmbeddings: { some: {} },
      },
      select: {
        id: true,
        name: true,
        employeeCode: true,
        faceEmbeddings: {
          select: { id: true, vector: true, model: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { id: "asc" },
    });

    res.json({
      syncedAt: new Date().toISOString(),
      users: users.map((u) => ({
        userId: u.id,
        name: u.name,
        employeeCode: u.employeeCode,
        embeddings: u.faceEmbeddings.map((e) => e.vector),
        model: u.faceEmbeddings[0]?.model ?? "sface_2021dec",
      })),
    });
  })
);
