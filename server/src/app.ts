import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { env } from "./config/env";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { approvalsRouter } from "./routes/approvals";
import { authRouter } from "./routes/auth";
import { attendanceRouter } from "./routes/attendance";
import { contractorRouter } from "./routes/contractor";
import { deviceRouter } from "./routes/device";
import { hrRouter } from "./routes/hr";
import { payrollRouter } from "./routes/payroll";
import { reportsRouter } from "./routes/reports";
import { sessionsRouter } from "./routes/sessions";
import { usersRouter } from "./routes/users";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(",").map((origin) => origin.trim()),
      credentials: true,
    })
  );
  app.use(
    rateLimit({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      max: env.RATE_LIMIT_MAX,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: "Too many requests. Please try again later." },
    })
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  app.use("/api/approvals", approvalsRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/sessions", sessionsRouter);
  app.use("/api/attendance", attendanceRouter);
  app.use("/api/device", deviceRouter);
  app.use("/api/reports", reportsRouter);
  app.use("/api/hr", hrRouter);
  app.use("/api/hr", payrollRouter);
  app.use("/api/contractor", contractorRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
