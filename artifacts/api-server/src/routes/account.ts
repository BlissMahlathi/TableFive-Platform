import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import { auditLogsTable, categoriesTable, db, productsTable, storesTable, usersTable } from "@workspace/db";
import {
  GetAdminOverviewResponse, GetMeResponse, ListAuditLogResponse, ListUsersResponse,
  UpdateUserRoleBody, UpdateUserRoleParams, UpdateUserRoleResponse,
} from "@workspace/api-zod";
import { requireAdmin, requireUser, type AppUser } from "../middlewares/auth";

const router: IRouter = Router();

router.get("/me", requireUser, (_req, res): void => {
  res.json(GetMeResponse.parse(res.locals.user));
});

router.get("/admin/overview", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const [users, stores, products, categories] = await Promise.all([
    db.select().from(usersTable),
    db.select().from(storesTable),
    db.select({ id: productsTable.id }).from(productsTable),
    db.select({ id: categoriesTable.id }).from(categoriesTable),
  ]);
  const byRole = (role: AppUser["role"]) => users.filter((u) => u.role === role).length;
  res.json(GetAdminOverviewResponse.parse({
    customers: byRole("customer"),
    vendorUsers: byRole("vendor"),
    admins: byRole("admin"),
    approvedStores: stores.filter((s) => s.status === "approved").length,
    sampleStores: stores.filter((s) => s.isSample).length,
    products: products.length,
    categories: categories.length,
  }));
});

router.get("/admin/users", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  res.json(ListUsersResponse.parse(await db.select().from(usersTable).orderBy(desc(usersTable.createdAt))));
});

router.patch("/admin/users/:id/role", requireUser, requireAdmin, async (req, res): Promise<void> => {
  const params = UpdateUserRoleParams.safeParse(req.params);
  const body = UpdateUserRoleBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Invalid role change" });
    return;
  }
  const actor = res.locals.user as AppUser;
  if (params.data.id === actor.id) {
    res.status(400).json({ error: "You cannot change your own role" });
    return;
  }
  const updated = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(usersTable).where(eq(usersTable.id, params.data.id)).for("update");
    if (!before) return null;
    const [after] = await tx.update(usersTable).set({ role: body.data.role })
      .where(eq(usersTable.id, before.id)).returning();
    await tx.insert(auditLogsTable).values({
      actorUserId: actor.id,
      action: "user.role_changed",
      detail: `${before.email}: ${before.role} to ${body.data.role}`,
    });
    return after;
  });
  if (!updated) {
    res.status(400).json({ error: "User not found" });
    return;
  }
  res.json(UpdateUserRoleResponse.parse(updated));
});

router.get("/admin/audit-log", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db.select({
    id: auditLogsTable.id,
    actorEmail: usersTable.email,
    action: auditLogsTable.action,
    detail: auditLogsTable.detail,
    createdAt: auditLogsTable.createdAt,
  }).from(auditLogsTable)
    .innerJoin(usersTable, eq(auditLogsTable.actorUserId, usersTable.id))
    .orderBy(desc(auditLogsTable.createdAt)).limit(50);
  res.json(ListAuditLogResponse.parse(rows));
});

export default router;
