import { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, count, desc, eq, isNull } from "drizzle-orm";
import { auditLogsTable, categoriesTable, db, productsTable, storesTable, usersTable } from "@workspace/db";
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

// ---- Stores: list + suspend/reactivate ----

router.get("/admin/stores", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const [stores, counts] = await Promise.all([
    db.select({
      id: storesTable.id,
      slug: storesTable.slug,
      name: storesTable.name,
      area: storesTable.area,
      businessType: storesTable.businessType,
      status: storesTable.status,
      isSample: storesTable.isSample,
      createdAt: storesTable.createdAt,
      ownerEmail: usersTable.email,
      ownerName: usersTable.name,
    })
      .from(storesTable)
      .leftJoin(usersTable, eq(storesTable.ownerUserId, usersTable.id))
      .orderBy(desc(storesTable.createdAt), asc(storesTable.id)),
    db.select({ storeId: productsTable.storeId, total: count() })
      .from(productsTable)
      .groupBy(productsTable.storeId),
  ]);

  const countByStore = new Map(counts.map((c) => [c.storeId, Number(c.total)]));
  res.json(stores.map((s) => ({ ...s, productCount: countByStore.get(s.id) ?? 0 })));
});

router.patch("/admin/stores/:id/status", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const storeId = parseId(req.params.id);
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const nextStatus = raw.status;
  const reason = typeof raw.reason === "string" ? raw.reason.trim().slice(0, 500) : "";

  if (nextStatus !== "approved" && nextStatus !== "suspended") {
    throw new Refusal(400, "Status must be approved or suspended");
  }

  const actor = res.locals.user as AppUser;
  const updated = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(storesTable).where(eq(storesTable.id, storeId)).for("update");
    if (!before) return null;
    if (before.status !== "approved" && before.status !== "suspended") {
      throw new Refusal(409, "Only approved or suspended stores can be toggled here");
    }
    const [after] = await tx.update(storesTable).set({ status: nextStatus })
      .where(eq(storesTable.id, storeId)).returning();
    await tx.insert(auditLogsTable).values({
      actorUserId: actor.id,
      action: nextStatus === "suspended" ? "store.suspended" : "store.reactivated",
      detail: `${before.name} (store ${before.id})${reason ? `: ${reason}` : ""}`,
    });
    return after!;
  });

  if (!updated) throw new Refusal(404, "Store not found");
  res.json(updated);
}));

// ---- Global marketplace categories ----

router.get("/admin/categories", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db.select().from(categoriesTable)
    .where(isNull(categoriesTable.storeId))
    .orderBy(asc(categoriesTable.sortOrder), asc(categoriesTable.name), asc(categoriesTable.id));
  res.json(rows);
});

router.post("/admin/categories", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 80) : "";
  const isActive = raw.isActive !== false;
  const parentId = raw.parentId === null || raw.parentId === undefined ? null : parseId(raw.parentId);
  if (name.length < 2) throw new Refusal(400, "Category name must be at least 2 characters");

  if (parentId !== null) {
    const [parent] = await db.select().from(categoriesTable)
      .where(and(eq(categoriesTable.id, parentId), isNull(categoriesTable.storeId)));
    if (!parent || parent.parentId !== null) throw new Refusal(400, "Choose a top-level global category");
  }

  const existing = await db.select({ sortOrder: categoriesTable.sortOrder }).from(categoriesTable)
    .where(isNull(categoriesTable.storeId));
  const baseSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "category";
  const slug = `${baseSlug}-${crypto.randomUUID().slice(0, 6)}`;
  const [created] = await db.insert(categoriesTable).values({
    storeId: null,
    parentId,
    name,
    slug,
    sortOrder: Math.max(0, ...existing.map((c) => c.sortOrder)) + 1,
    isActive,
  }).returning();

  const actor = res.locals.user as AppUser;
  await db.insert(auditLogsTable).values({
    actorUserId: actor.id,
    action: "category.created",
    detail: `Global category "${created!.name}" (${created!.id})`,
  });
  res.status(201).json(created);
}));

router.patch("/admin/categories/:id", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const categoryId = parseId(req.params.id);
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const updates: Partial<typeof categoriesTable.$inferInsert> = {};
  if (raw.name !== undefined) {
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 80) : "";
    if (name.length < 2) throw new Refusal(400, "Category name must be at least 2 characters");
    updates.name = name;
  }
  if (typeof raw.isActive === "boolean") updates.isActive = raw.isActive;
  if (typeof raw.sortOrder === "number" && Number.isInteger(raw.sortOrder) && raw.sortOrder >= 0) {
    updates.sortOrder = raw.sortOrder;
  }
  if (!Object.keys(updates).length) throw new Refusal(400, "Nothing to update");

  const [updated] = await db.update(categoriesTable).set(updates)
    .where(and(eq(categoriesTable.id, categoryId), isNull(categoriesTable.storeId)))
    .returning();
  if (!updated) throw new Refusal(404, "Global category not found");
  res.json(updated);
}));

// ---- Product moderation ----

router.get("/admin/products", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db.select({
    id: productsTable.id,
    name: productsTable.name,
    storeId: storesTable.id,
    storeName: storesTable.name,
    storeStatus: storesTable.status,
    basePriceCents: productsTable.basePriceCents,
    isAvailable: productsTable.isAvailable,
    isPublished: productsTable.isPublished,
  })
    .from(productsTable)
    .innerJoin(storesTable, eq(productsTable.storeId, storesTable.id))
    .orderBy(desc(productsTable.id))
    .limit(200);
  res.json(rows);
});

router.patch("/admin/products/:id/visibility", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const productId = parseId(req.params.id);
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  if (typeof raw.isPublished !== "boolean") throw new Refusal(400, "isPublished must be a boolean");
  const isPublished = raw.isPublished;
  const reason = typeof raw.reason === "string" ? raw.reason.trim().slice(0, 500) : "";

  const actor = res.locals.user as AppUser;
  const [updated] = await db.transaction(async (tx) => {
    const [after] = await tx.update(productsTable).set({ isPublished })
      .where(eq(productsTable.id, productId)).returning();
    if (!after) return [null];
    await tx.insert(auditLogsTable).values({
      actorUserId: actor.id,
      action: isPublished ? "product.published" : "product.hidden",
      detail: `${after.name} (product ${after.id})${reason ? `: ${reason}` : ""}`,
    });
    return [after];
  });
  if (!updated) throw new Refusal(404, "Product not found");
  res.json(updated);
}));

export default router;
