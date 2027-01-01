import { Router, type IRouter } from "express";
import { logger } from "../lib/logger";
import { requireAdmin, requireUser } from "../middlewares/auth";
import { checkStorageConnection } from "../services/storage.service";

const router: IRouter = Router();

router.get("/storage/health", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  try {
    await checkStorageConnection();
    res.json({ status: "ok" });
  } catch (error) {
    logger.warn({ err: error }, "Object storage health check failed");
    res.status(503).json({ status: "unavailable" });
  }
});

export default router;