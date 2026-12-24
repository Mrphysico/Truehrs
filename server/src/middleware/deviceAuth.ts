import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import { AppError } from "../utils/errors";

export function requireDeviceKey(req: Request, _res: Response, next: NextFunction): void {
  const provided = req.headers["x-device-key"];
  if (typeof provided !== "string" || !provided) {
    next(new AppError(401, "Missing X-Device-Key header."));
    return;
  }

  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(env.DEVICE_API_KEY, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    next(new AppError(401, "Invalid X-Device-Key header."));
    return;
  }

  next();
}
