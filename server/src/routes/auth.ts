import bcrypt from "bcrypt";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth } from "../middleware/auth";
import { AppError, asyncHandler } from "../utils/errors";
import {
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from "../utils/jwt";

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});

const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  employeeCode: true,
  role: true,
  consentAt: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} as const;

authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });
    if (!user || !user.active || !user.passwordHash) {
      throw new AppError(401, "Invalid email or password.");
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, "Invalid email or password.");
    }

    const accessToken = signAccessToken(user);
    const refresh = signRefreshToken(user.id);

    await prisma.refreshToken.create({
      data: {
        tokenHash: hashToken(refresh.token),
        userId: user.id,
        expiresAt: refresh.expiresAt,
      },
    });

    res.json({
      accessToken,
      refreshToken: refresh.token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        employeeCode: user.employeeCode,
        role: user.role,
        consentAt: user.consentAt,
        active: user.active,
      },
    });
  })
);

authRouter.post(
  "/refresh",
  asyncHandler(async (req, res) => {
    const { refreshToken } = refreshSchema.parse(req.body);

    let payload;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      throw new AppError(401, "Invalid or expired refresh token.");
    }

    const tokenHash = hashToken(refreshToken);
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (
      !stored ||
      stored.revokedAt !== null ||
      stored.expiresAt <= new Date() ||
      stored.userId !== payload.sub ||
      !stored.user.active
    ) {
      throw new AppError(401, "Refresh token is revoked or invalid.");
    }

    // Rotate refresh token
    const nextRefresh = signRefreshToken(stored.user.id);
    await prisma.$transaction([
      prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      }),
      prisma.refreshToken.create({
        data: {
          tokenHash: hashToken(nextRefresh.token),
          userId: stored.user.id,
          expiresAt: nextRefresh.expiresAt,
        },
      }),
    ]);

    const accessToken = signAccessToken(stored.user);
    res.json({
      accessToken,
      refreshToken: nextRefresh.token,
    });
  })
);

authRouter.post(
  "/logout",
  asyncHandler(async (req, res) => {
    const { refreshToken } = refreshSchema.parse(req.body);
    const tokenHash = hashToken(refreshToken);

    await prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    res.status(204).send();
  })
);

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        ...publicUserSelect,
        _count: { select: { faceEmbeddings: true } },
      },
    });
    if (!user) {
      throw new AppError(404, "User not found.");
    }
    res.json({ user });
  })
);
