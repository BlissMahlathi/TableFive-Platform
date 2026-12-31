import { clerkClient, getAuth } from "@clerk/express";
import type { NextFunction, Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";

export type AppUser = typeof usersTable.$inferSelect;

const adminEmails = () =>
  (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);

async function loadUser(clerkId: string): Promise<AppUser> {
  let [user] = await db.select().from(usersTable).where(eq(usersTable.clerkId, clerkId));
  const needsAdminCheck = () => !user!.adminSeeded && adminEmails().includes(user!.email.toLowerCase());
  if (user && !needsAdminCheck()) return user;

  const profile = await clerkClient.users.getUser(clerkId);
  const primary = profile.emailAddresses.find((e) => e.id === profile.primaryEmailAddressId);
  const verified = primary?.verification?.status === "verified";
  if (!user) {
    await db.insert(usersTable).values({
      clerkId,
      email: primary?.emailAddress ?? "",
      name: [profile.firstName, profile.lastName].filter(Boolean).join(" ") || null,
    }).onConflictDoNothing();
    [user] = await db.select().from(usersTable).where(eq(usersTable.clerkId, clerkId));
  }
  // First-administrator bootstrap: only for a verified address listed by the owner.
  if (verified && needsAdminCheck() && primary!.emailAddress.toLowerCase() === user!.email.toLowerCase()) {
    const [promoted] = await db.update(usersTable)
      .set({ role: "admin", adminSeeded: true })
      .where(and(eq(usersTable.id, user!.id), eq(usersTable.adminSeeded, false)))
      .returning();
    if (promoted) user = promoted;
  }
  return user!;
}

export async function requireUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  const { userId } = getAuth(req);
  if (!userId) {
    res.status(401).json({ error: "Please sign in" });
    return;
  }
  res.locals.user = await loadUser(userId);
  next();
}

export function requireAdmin(_req: Request, res: Response, next: NextFunction): void {
  if ((res.locals.user as AppUser).role !== "admin") {
    res.status(403).json({ error: "Administrator access required" });
    return;
  }
  next();
}
