import { Router, type IRouter, type Request, type Response } from "express";
import { and, avg, count, desc, eq } from "drizzle-orm";
import { auditLogsTable, db, notificationsTable, ordersTable, reviewsTable, storesTable, usersTable } from "@workspace/db";
import { requireAdmin, requireUser, type AppUser } from "../middlewares/auth";

const router: IRouter = Router();

class Refusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function withRefusal(handler: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await handler(req, res);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      res.status(error.status).json({ error: error.message });
    }
  };
}

function parseId(value: unknown): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw new Refusal(404, "Not found");
  return id;
}

// ---- Reviews (post-purchase only, one review per order) ----

router.post("/orders/:id/review", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const orderId = parseId(req.params.id);
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const rating = Number(raw.rating);
  const comment = typeof raw.comment === "string" ? raw.comment.trim().slice(0, 1000) : "";

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new Refusal(400, "Rating must be a whole number from 1 to 5");
  }

  const [order] = await db.select().from(ordersTable)
    .where(and(eq(ordersTable.id, orderId), eq(ordersTable.customerUserId, user.id)));
  if (!order) throw new Refusal(404, "Order not found");
  if (order.status !== "delivered" && order.status !== "completed") {
    throw new Refusal(409, "You can review an order once it has been delivered or completed");
  }

  try {
    const [created] = await db.insert(reviewsTable).values({
      orderId: order.id,
      storeId: order.storeId,
      customerUserId: user.id,
      rating,
      comment: comment || null,
    }).returning();
    res.status(201).json(created);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      throw new Refusal(409, "You have already reviewed this order");
    }
    throw error;
  }
}));

router.get("/stores/:slug/reviews", async (req, res): Promise<void> => {
  const [store] = await db.select({ id: storesTable.id }).from(storesTable)
    .where(and(
    eq(storesTable.slug, String(req.params.slug)),
    eq(storesTable.status, "approved"),
    eq(storesTable.setupStatus, "active"),
  ));
  if (!store) {
    res.status(404).json({ error: "Store not found" });
    return;
  }

  const rows = await db.select({
    id: reviewsTable.id,
    rating: reviewsTable.rating,
    comment: reviewsTable.comment,
    createdAt: reviewsTable.createdAt,
  })
    .from(reviewsTable)
    .where(and(eq(reviewsTable.storeId, store.id), eq(reviewsTable.isVisible, true)))
    .orderBy(desc(reviewsTable.createdAt), desc(reviewsTable.id))
    .limit(50);
  const [aggregate] = await db.select({
    count: count(reviewsTable.id),
    averageRating: avg(reviewsTable.rating),
  }).from(reviewsTable).where(and(
    eq(reviewsTable.storeId, store.id),
    eq(reviewsTable.isVisible, true),
  ));
  const reviewCount = Number(aggregate?.count ?? 0);
  const averageRating = aggregate?.averageRating === null
    ? null
    : aggregate?.averageRating
      ? Number(Number(aggregate.averageRating).toFixed(1))
      : null;
  res.json({ averageRating, count: reviewCount, reviews: rows });
});

router.patch("/admin/reviews/:id/visibility", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const reviewId = parseId(req.params.id);
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  if (typeof raw.isVisible !== "boolean") throw new Refusal(400, "isVisible must be a boolean");
  const isVisible = raw.isVisible;
  const actor = res.locals.user as AppUser;

  const [updated] = await db.transaction(async (tx) => {
    const [after] = await tx.update(reviewsTable).set({ isVisible })
      .where(eq(reviewsTable.id, reviewId)).returning();
    if (!after) return [null];
    await tx.insert(auditLogsTable).values({
      actorUserId: actor.id,
      action: isVisible ? "review.shown" : "review.hidden",
      detail: `Review ${after.id} (store ${after.storeId})`,
    });
    return [after];
  });
  if (!updated) throw new Refusal(404, "Review not found");
  res.json(updated);
}));

// ---- In-app notifications ----

router.get("/notifications", requireUser, async (_req, res): Promise<void> => {
  const user = res.locals.user as AppUser;
  const rows = await db.select().from(notificationsTable)
    .where(eq(notificationsTable.userId, user.id))
    .orderBy(desc(notificationsTable.createdAt), desc(notificationsTable.id))
    .limit(50);
  res.json(rows);
});

router.patch("/notifications/:id/read", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const id = parseId(req.params.id);
  const [updated] = await db.update(notificationsTable).set({ isRead: true })
    .where(and(eq(notificationsTable.id, id), eq(notificationsTable.userId, user.id)))
    .returning();
  if (!updated) throw new Refusal(404, "Notification not found");
  res.json(updated);
}));

export default router;
