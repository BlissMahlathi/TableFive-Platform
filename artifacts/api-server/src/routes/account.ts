import express, { Router, type IRouter } from "express";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import type { Request, Response } from "express";
import {
  auditLogsTable, categoriesTable, db, productsTable, storesTable, usersTable, vendorApplicationsTable,
  vendorApplicationDocumentsTable, vendorDocumentRequirementsTable,
} from "@workspace/db";
import {
  GetAdminOverviewResponse, GetMeResponse, ListAuditLogResponse, ListUsersResponse,
  type VendorApplicationInput,
  CreateVendorDocumentRequirementBody, CreateVendorDocumentRequirementResponse,
  GetVendorApplicationResponse, ListVendorApplicationDocumentsParams, ListVendorApplicationDocumentsResponse,
  ListVendorDocumentRequirementsResponse, ListVendorApplicationsResponse, PatchVendorApplicationDraftBody,
  PatchVendorApplicationDraftResponse, ReviewVendorApplicationBody,
  ReviewVendorApplicationDocumentBody, ReviewVendorApplicationDocumentParams, ReviewVendorApplicationDocumentResponse,
  ReviewVendorApplicationParams, ReviewVendorApplicationResponse, SubmitVendorApplicationBody,
  UpdateVendorDocumentRequirementBody, UpdateVendorDocumentRequirementParams, UpdateVendorDocumentRequirementResponse,
  UploadVendorApplicationDocumentParams, UploadVendorApplicationDocumentHeader, UploadVendorApplicationDocumentResponse,
  SubmitVendorApplicationResponse, UpdateUserRoleBody, UpdateUserRoleParams, UpdateUserRoleResponse,
} from "@workspace/api-zod";
import {
  canResubmitVendorApplication, canReviewVendorApplication, detectVendorDocumentMime,
  normalizeVendorApplication, safeDocumentFileName,
} from "../lib/vendorApplicationPolicy";
import { logger } from "../lib/logger";
import { deleteObject, getObject, StorageUnavailable, uploadDocument } from "../services/storage.service";
import { requireAdmin, requireUser, type AppUser } from "../middlewares/auth";
import {
  applicationDatabaseValues, applicationForResponse, currentDraftValues,
  normalizeVendorApplicationSubmission, placeholderApplicationValues,
} from "../lib/vendorOnboarding";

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
      if (error instanceof StorageUnavailable) {
        res.status(503).json({ error: "Private file storage is not available" });
        return;
      }
      if (!(error instanceof Refusal)) throw error;
      res.status(error.status).json({ error: error.message });
    }
  };
}

router.get("/me", requireUser, (_req, res): void => {
  res.json(GetMeResponse.parse(res.locals.user));
});

router.get("/vendor/application", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  const [application] = await db.select().from(vendorApplicationsTable)
    .where(eq(vendorApplicationsTable.userId, user.id)).limit(1);
  const [requirements, documentRows] = await Promise.all([
    db.select().from(vendorDocumentRequirementsTable)
      .where(eq(vendorDocumentRequirementsTable.isActive, true))
      .orderBy(asc(vendorDocumentRequirementsTable.sortOrder), asc(vendorDocumentRequirementsTable.id)),
    application
      ? db.select({ document: vendorApplicationDocumentsTable, requirementLabel: vendorDocumentRequirementsTable.label })
        .from(vendorApplicationDocumentsTable)
        .innerJoin(vendorDocumentRequirementsTable, eq(vendorApplicationDocumentsTable.requirementId, vendorDocumentRequirementsTable.id))
        .where(eq(vendorApplicationDocumentsTable.applicationId, application.id))
        .orderBy(asc(vendorDocumentRequirementsTable.sortOrder), asc(vendorApplicationDocumentsTable.id))
      : Promise.resolve([]),
  ]);
  const documents = documentRows.map(({ document, requirementLabel }) => ({ ...document, requirementLabel }));
  res.json(GetVendorApplicationResponse.parse({ application: application ? applicationForResponse(application) : null, requirements, documents }));
}));

router.post(
  "/vendor/application/documents/:requirementId",
  requireUser,
  express.raw({ type: ["application/pdf", "image/jpeg", "image/png", "image/webp"], limit: "10mb" }),
  withRefusal(async (req, res) => {
    const user = res.locals.user as AppUser;
    if (user.role !== "customer") throw new Refusal(409, "This account cannot upload application documents");
    const params = UploadVendorApplicationDocumentParams.safeParse(req.params);
    const header = UploadVendorApplicationDocumentHeader.safeParse({ "x-file-name": req.get("x-file-name") });
    if (!params.success || !header.success || !Buffer.isBuffer(req.body)) {
      throw new Refusal(400, "Upload a PDF, JPEG, PNG or WebP file");
    }
    const data = req.body as Buffer;
    const detectedType = detectVendorDocumentMime(data);
    const declaredType = (req.get("content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase();
    if (!detectedType || declaredType !== detectedType) throw new Refusal(400, "The file contents do not match its type");
    const filename = safeDocumentFileName(header.data["x-file-name"]);

    const [application] = await db.select().from(vendorApplicationsTable)
      .where(eq(vendorApplicationsTable.userId, user.id)).limit(1);
    if (!application || !canResubmitVendorApplication(application.status)) {
      throw new Refusal(409, "Save or reopen your application before uploading documents");
    }
    const [requirement] = await db.select().from(vendorDocumentRequirementsTable)
      .where(and(eq(vendorDocumentRequirementsTable.id, params.data.requirementId), eq(vendorDocumentRequirementsTable.isActive, true)));
    if (!requirement) throw new Refusal(404, "Document requirement not found");
    if (!requirement.acceptedMimeTypes.includes(detectedType)) throw new Refusal(400, "This document type is not accepted for that requirement");
    if (data.byteLength < 1 || data.byteLength > requirement.maxBytes) throw new Refusal(400, "This file is over the configured size limit");

    const objectKey = `vendor-applications/${application.id}/${crypto.randomUUID()}`;
    try { await uploadDocument(objectKey, data, detectedType); }
    catch (error) {
      if (error instanceof StorageUnavailable) throw error;
      logger.warn({ applicationId: application.id, err: error }, "Vendor document upload failed");
      throw new Refusal(503, "Private file storage is not available");
    }

    let previousObjectKey: string | undefined;
    let saved;
    try {
      saved = await db.transaction(async (tx) => {
        const [lockedApplication] = await tx.select().from(vendorApplicationsTable)
          .where(and(eq(vendorApplicationsTable.id, application.id), eq(vendorApplicationsTable.userId, user.id))).for("update");
        if (!lockedApplication || !canResubmitVendorApplication(lockedApplication.status)) {
          throw new Refusal(409, "This application can no longer accept document uploads");
        }
        const [current] = await tx.select().from(vendorApplicationDocumentsTable)
          .where(and(
            eq(vendorApplicationDocumentsTable.applicationId, application.id),
            eq(vendorApplicationDocumentsTable.requirementId, requirement.id),
          )).for("update");
        previousObjectKey = current?.objectKey;
        const now = new Date();
        const values = {
          applicationId: application.id,
          requirementId: requirement.id,
          objectKey,
          fileName: filename,
          contentType: detectedType,
          sizeBytes: data.byteLength,
          status: "pending" as const,
          reviewMessage: null,
          reviewerUserId: null,
          uploadedAt: now,
          expiresAt: new Date(now.getTime() + requirement.retentionDays * 86_400_000),
          reviewedAt: null,
        };
        if (current) {
          const [updated] = await tx.update(vendorApplicationDocumentsTable).set(values)
            .where(eq(vendorApplicationDocumentsTable.id, current.id)).returning();
          return updated!;
        }
        const [created] = await tx.insert(vendorApplicationDocumentsTable).values(values).returning();
        return created!;
      });
    } catch (error) {
      await deleteObject(objectKey).catch(() => undefined);
      throw error;
    }
    if (previousObjectKey) await deleteObject(previousObjectKey).catch(() => undefined);
    res.json(UploadVendorApplicationDocumentResponse.parse({ ...saved, requirementLabel: requirement.label }));
  }),
);

router.patch("/vendor/application/draft", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role !== "customer") throw new Refusal(409, "This account cannot edit a vendor application");
  const parsed = PatchVendorApplicationDraftBody.safeParse(req.body);
  if (!parsed.success) throw new Refusal(400, "Check the draft details and try again");
  const { step, ...patch } = parsed.data;
  const application = await db.transaction(async (tx) => {
    const [store] = await tx.select({ id: storesTable.id }).from(storesTable)
      .where(eq(storesTable.ownerUserId, user.id)).limit(1);
    if (store) throw new Refusal(409, "A store is already linked to this account");
    const [current] = await tx.select().from(vendorApplicationsTable)
      .where(eq(vendorApplicationsTable.userId, user.id)).for("update");
    if (current && !canResubmitVendorApplication(current.status)) {
      throw new Refusal(409, "Your application is already being reviewed");
    }
    const draftData = { ...currentDraftValues(current), ...patch, ...(step === undefined ? {} : { step }) };
    const now = new Date();
    if (current) {
      const [updated] = await tx.update(vendorApplicationsTable).set({
        draftData,
        status: "draft",
        reviewMessage: current.reviewMessage,
        updatedAt: now,
      }).where(eq(vendorApplicationsTable.id, current.id)).returning();
      return updated!;
    }
    const [created] = await tx.insert(vendorApplicationsTable).values({
      ...placeholderApplicationValues(),
      userId: user.id,
      draftData,
      status: "draft",
      updatedAt: now,
    }).returning();
    return created!;
  });
  res.json(PatchVendorApplicationDraftResponse.parse(applicationForResponse(application)));
}));

router.put("/vendor/application", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role !== "customer") throw new Refusal(409, "This account cannot submit another vendor application");
  const parsed = SubmitVendorApplicationBody.safeParse(req.body);
  if (!parsed.success) throw new Refusal(400, "Check the business details and try again");
  const now = new Date();
  const application = await db.transaction(async (tx) => {
    const [store] = await tx.select({ id: storesTable.id }).from(storesTable)
      .where(eq(storesTable.ownerUserId, user.id)).limit(1);
    if (store) throw new Refusal(409, "A store is already linked to this account");

    const [current] = await tx.select().from(vendorApplicationsTable)
      .where(eq(vendorApplicationsTable.userId, user.id)).for("update");
    if (current && !canResubmitVendorApplication(current.status)) {
      throw new Refusal(409, "Your application is already being reviewed");
    }
    const normalized = normalizeVendorApplication({
      ...currentDraftValues(current),
      ...parsed.data,
    } as VendorApplicationInput);
    if (typeof normalized === "string") throw new Refusal(400, normalized);
    const values = {
      ...applicationDatabaseValues(normalized),
      userId: user.id,
      draftData: { ...normalized },
      status: "draft" as const,
      updatedAt: now,
    };
    if (current) {
      const [updated] = await tx.update(vendorApplicationsTable).set({
        ...values,
        reviewMessage: current.reviewMessage,
      }).where(eq(vendorApplicationsTable.id, current.id)).returning();
      return updated!;
    }
    const [created] = await tx.insert(vendorApplicationsTable).values(values).returning();
    return created!;
  });
  res.json(PatchVendorApplicationDraftResponse.parse(applicationForResponse(application)));
}));

router.post("/vendor/application", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role !== "customer") throw new Refusal(409, "This account cannot submit another vendor application");
  const parsed = SubmitVendorApplicationBody.safeParse(req.body);
  if (!parsed.success) throw new Refusal(400, "Check the business details and try again");
  const now = new Date();
  const application = await db.transaction(async (tx) => {
    const [store] = await tx.select({ id: storesTable.id }).from(storesTable)
      .where(eq(storesTable.ownerUserId, user.id)).limit(1);
    if (store) throw new Refusal(409, "A store is already linked to this account");

    const [current] = await tx.select().from(vendorApplicationsTable)
      .where(eq(vendorApplicationsTable.userId, user.id)).for("update");
    if (current && !canResubmitVendorApplication(current.status)) {
      throw new Refusal(409, "Your application is already being reviewed");
    }
    const normalized = normalizeVendorApplicationSubmission({
      ...currentDraftValues(current),
      ...parsed.data,
    } as VendorApplicationInput);
    if (typeof normalized === "string") throw new Refusal(400, normalized);
    const values = applicationDatabaseValues(normalized);
    const required = await tx.select({ id: vendorDocumentRequirementsTable.id, label: vendorDocumentRequirementsTable.label })
      .from(vendorDocumentRequirementsTable)
      .where(and(eq(vendorDocumentRequirementsTable.isActive, true), eq(vendorDocumentRequirementsTable.isRequired, true)));
    const uploaded = current
      ? await tx.select({ requirementId: vendorApplicationDocumentsTable.requirementId, status: vendorApplicationDocumentsTable.status })
        .from(vendorApplicationDocumentsTable)
        .where(eq(vendorApplicationDocumentsTable.applicationId, current.id))
      : [];
    const missing = required.filter((requirement) => !uploaded.some((document) =>
      document.requirementId === requirement.id && document.status !== "rejected"));
    if (missing.length) {
      throw new Refusal(400, current
        ? `Upload the required documents: ${missing.map((d) => d.label).join(", ")}`
        : `Save a draft and upload the required documents: ${missing.map((d) => d.label).join(", ")}`);
    }
    if (current) {
      const [updated] = await tx.update(vendorApplicationsTable).set({
        ...values,
        draftData: null,
        termsAcceptedAt: now,
        status: "submitted",
        reviewMessage: null,
        submittedAt: now,
        updatedAt: now,
      }).where(eq(vendorApplicationsTable.id, current.id)).returning();
      return updated!;
    }
    const [created] = await tx.insert(vendorApplicationsTable).values({
      ...values,
      userId: user.id,
      draftData: null,
      termsAcceptedAt: now,
      status: "submitted",
      reviewMessage: null,
      submittedAt: now,
      updatedAt: now,
    }).returning();
    return created!;
  });
  res.json(SubmitVendorApplicationResponse.parse(applicationForResponse(application)));
}));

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

router.get("/admin/vendor-document-requirements", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  res.json(ListVendorDocumentRequirementsResponse.parse(await db.select().from(vendorDocumentRequirementsTable)
    .orderBy(asc(vendorDocumentRequirementsTable.sortOrder), asc(vendorDocumentRequirementsTable.id))));
});

router.post("/admin/vendor-document-requirements", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const body = CreateVendorDocumentRequirementBody.safeParse(req.body);
  if (!body.success) throw new Refusal(400, "Check the document requirement details");
  const input = { ...body.data, key: body.data.key.trim(), label: body.data.label.trim(), description: body.data.description.trim() };
  try {
    const [created] = await db.insert(vendorDocumentRequirementsTable).values(input).returning();
    res.json(CreateVendorDocumentRequirementResponse.parse(created));
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      throw new Refusal(409, "A requirement with that key already exists");
    }
    throw error;
  }
}));

router.patch("/admin/vendor-document-requirements/:id", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const params = UpdateVendorDocumentRequirementParams.safeParse(req.params);
  const body = UpdateVendorDocumentRequirementBody.safeParse(req.body);
  if (!params.success || !body.success) throw new Refusal(400, "Check the document requirement details");
  const input = { ...body.data, key: body.data.key.trim(), label: body.data.label.trim(), description: body.data.description.trim() };
  const updated = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(vendorDocumentRequirementsTable)
      .where(eq(vendorDocumentRequirementsTable.id, params.data.id)).for("update");
    if (!current) return null;
    if (current.key !== input.key) {
      const [used] = await tx.select({ id: vendorApplicationDocumentsTable.id }).from(vendorApplicationDocumentsTable)
        .where(eq(vendorApplicationDocumentsTable.requirementId, current.id)).limit(1);
      if (used) throw new Refusal(409, "A requirement key cannot change after a document has been uploaded");
    }
    const [after] = await tx.update(vendorDocumentRequirementsTable).set(input)
      .where(eq(vendorDocumentRequirementsTable.id, current.id)).returning();
    const documents = await tx.select({ id: vendorApplicationDocumentsTable.id, uploadedAt: vendorApplicationDocumentsTable.uploadedAt })
      .from(vendorApplicationDocumentsTable).where(eq(vendorApplicationDocumentsTable.requirementId, current.id));
    for (const document of documents) {
      const expiresAt = new Date(document.uploadedAt.getTime() + input.retentionDays * 86_400_000);
      await tx.update(vendorApplicationDocumentsTable).set({ expiresAt })
        .where(eq(vendorApplicationDocumentsTable.id, document.id));
    }
    return after;
  });
  if (!updated) throw new Refusal(404, "Document requirement not found");
  res.json(UpdateVendorDocumentRequirementResponse.parse(updated));
}));

router.get("/admin/vendor-applications/:id/documents", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const params = ListVendorApplicationDocumentsParams.safeParse(req.params);
  if (!params.success) throw new Refusal(400, "Invalid application");
  const [application] = await db.select({ id: vendorApplicationsTable.id }).from(vendorApplicationsTable)
    .where(eq(vendorApplicationsTable.id, params.data.id));
  if (!application) throw new Refusal(404, "Application not found");
  const rows = await db.select({ document: vendorApplicationDocumentsTable, requirementLabel: vendorDocumentRequirementsTable.label })
    .from(vendorApplicationDocumentsTable)
    .innerJoin(vendorDocumentRequirementsTable, eq(vendorApplicationDocumentsTable.requirementId, vendorDocumentRequirementsTable.id))
    .where(eq(vendorApplicationDocumentsTable.applicationId, application.id))
    .orderBy(asc(vendorDocumentRequirementsTable.sortOrder), asc(vendorApplicationDocumentsTable.id));
  res.json(ListVendorApplicationDocumentsResponse.parse(rows.map(({ document, requirementLabel }) => ({ ...document, requirementLabel }))));
}));

router.patch("/admin/vendor-applications/:id/documents/:documentId", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const params = ReviewVendorApplicationDocumentParams.safeParse(req.params);
  const body = ReviewVendorApplicationDocumentBody.safeParse(req.body);
  if (!params.success || !body.success) throw new Refusal(400, "Choose a valid document decision");
  if (body.data.status === "rejected" && !body.data.reviewMessage?.trim()) {
    throw new Refusal(400, "Add a note explaining what needs to change");
  }
  const actor = res.locals.user as AppUser;
  const result = await db.transaction(async (tx) => {
    const [document] = await tx.select().from(vendorApplicationDocumentsTable)
      .where(and(eq(vendorApplicationDocumentsTable.id, params.data.documentId), eq(vendorApplicationDocumentsTable.applicationId, params.data.id)))
      .for("update");
    if (!document) return null;
    const [updated] = await tx.update(vendorApplicationDocumentsTable).set({
      status: body.data.status,
      reviewMessage: body.data.reviewMessage?.trim() || null,
      reviewerUserId: actor.id,
      reviewedAt: new Date(),
    }).where(eq(vendorApplicationDocumentsTable.id, document.id)).returning();
    await tx.insert(auditLogsTable).values({
      actorUserId: actor.id,
      action: `vendor_document.${body.data.status}`,
      detail: `Application ${params.data.id}, document ${document.id}`,
    });
    return updated!;
  });
  if (!result) throw new Refusal(404, "Document not found");
  const [requirement] = await db.select({ label: vendorDocumentRequirementsTable.label }).from(vendorDocumentRequirementsTable)
    .where(eq(vendorDocumentRequirementsTable.id, result.requirementId));
  res.json(ReviewVendorApplicationDocumentResponse.parse({ ...result, requirementLabel: requirement?.label ?? "Verification document" }));
}));

router.get("/admin/vendor-applications/:id/documents/:documentId/download", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const params = ReviewVendorApplicationDocumentParams.safeParse(req.params);
  if (!params.success) throw new Refusal(400, "Invalid document");
  const [document] = await db.select().from(vendorApplicationDocumentsTable)
    .where(and(eq(vendorApplicationDocumentsTable.id, params.data.documentId), eq(vendorApplicationDocumentsTable.applicationId, params.data.id)));
  if (!document || document.expiresAt <= new Date()) throw new Refusal(404, "Document not found");
  let data: Buffer;
  try { data = await getObject(document.objectKey); } catch (error) {
    logger.warn({ documentId: document.id, err: error }, "Admin vendor document download failed");
    throw new Refusal(503, "Private file storage is not available");
  }
  const filename = encodeURIComponent(safeDocumentFileName(document.fileName));
  res.set({
    "Content-Type": document.contentType,
    "Content-Length": String(data.byteLength),
    "Content-Disposition": `attachment; filename="vendor-document"; filename*=UTF-8''${filename}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  }).send(data);
}));

router.get("/vendor/application/documents/:documentId/download", requireUser, withRefusal(async (req, res) => {
  const documentId = Number(req.params.documentId);
  if (!Number.isSafeInteger(documentId) || documentId < 1) throw new Refusal(404, "Document not found");
  const user = res.locals.user as AppUser;
  const [document] = await db.select({ document: vendorApplicationDocumentsTable })
    .from(vendorApplicationDocumentsTable)
    .innerJoin(vendorApplicationsTable, eq(vendorApplicationDocumentsTable.applicationId, vendorApplicationsTable.id))
    .where(and(
      eq(vendorApplicationDocumentsTable.id, documentId),
      eq(vendorApplicationsTable.userId, user.id),
    ));
  if (!document || document.document.expiresAt <= new Date()) throw new Refusal(404, "Document not found");
  let data: Buffer;
  try { data = await getObject(document.document.objectKey); }
  catch (error) {
    logger.warn({ documentId: document.document.id, err: error }, "Vendor document download failed");
    throw new Refusal(503, "Private file storage is not available");
  }
  const filename = encodeURIComponent(safeDocumentFileName(document.document.fileName));
  res.set({
    "Content-Type": document.document.contentType,
    "Content-Length": String(data.byteLength),
    "Content-Disposition": `attachment; filename="vendor-document"; filename*=UTF-8''${filename}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  }).send(data);
}));

router.get("/admin/vendor-applications", requireUser, requireAdmin, async (_req, res): Promise<void> => {
  const rows = await db.select({
    application: vendorApplicationsTable,
    applicantName: usersTable.name,
    applicantEmail: usersTable.email,
  }).from(vendorApplicationsTable)
    .innerJoin(usersTable, eq(vendorApplicationsTable.userId, usersTable.id))
    .where(ne(vendorApplicationsTable.status, "draft"))
    .orderBy(desc(vendorApplicationsTable.submittedAt), desc(vendorApplicationsTable.id));
  res.json(ListVendorApplicationsResponse.parse(rows.map(({ application, ...applicant }) => ({ ...application, ...applicant }))));
});

router.patch("/admin/vendor-applications/:id", requireUser, requireAdmin, withRefusal(async (req, res) => {
  const params = ReviewVendorApplicationParams.safeParse(req.params);
  const body = ReviewVendorApplicationBody.safeParse(req.body);
  if (!params.success || !body.success || body.data.status === "submitted") {
    res.status(400).json({ error: "Choose a valid review decision" });
    return;
  }
  const actor = res.locals.user as AppUser;
  const decision = body.data;
  if ((decision.status === "info_required" || decision.status === "rejected") && !decision.reviewMessage?.trim()) {
    res.status(400).json({ error: "Add a message explaining this decision" });
    return;
  }
  const application = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(vendorApplicationsTable)
      .where(eq(vendorApplicationsTable.id, params.data.id)).for("update");
    if (!before) return null;
    if (!canReviewVendorApplication(before.status)) {
      throw new Refusal(409, "This application has already received a decision");
    }

    if (decision.status === "approved") {
      const required = await tx.select({ id: vendorDocumentRequirementsTable.id, label: vendorDocumentRequirementsTable.label })
        .from(vendorDocumentRequirementsTable)
        .where(and(eq(vendorDocumentRequirementsTable.isActive, true), eq(vendorDocumentRequirementsTable.isRequired, true)));
      const documents = await tx.select({ requirementId: vendorApplicationDocumentsTable.requirementId, status: vendorApplicationDocumentsTable.status })
        .from(vendorApplicationDocumentsTable)
        .where(eq(vendorApplicationDocumentsTable.applicationId, before.id));
      const unreviewed = required.filter((requirement) => !documents.some((document) =>
        document.requirementId === requirement.id && document.status === "accepted"));
      if (unreviewed.length) {
        throw new Refusal(409, `Review every required document before approval: ${unreviewed.map((d) => d.label).join(", ")}`);
      }
      const [existing] = await tx.select({ id: storesTable.id }).from(storesTable)
        .where(eq(storesTable.ownerUserId, before.userId)).limit(1);
      if (!existing) {
        const base = before.storeName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "vendor";
        await tx.insert(storesTable).values({
          ownerUserId: before.userId,
          slug: `${base}-${crypto.randomUUID().slice(0, 8)}`,
          name: before.storeName,
          description: before.description,
          businessType: before.businessType,
          area: before.area,
          opensAt: before.opensAt,
          closesAt: before.closesAt,
          prepMinutes: before.prepMinutes,
          offersDelivery: before.offersDelivery,
          offersCollection: before.offersCollection,
          deliveryFeeCents: before.deliveryFeeCents,
          setupStatus: "in_progress",
          ownerName: before.ownerName,
          contactEmail: before.contactEmail,
          whatsappNumber: before.whatsappNumber,
          physicalAddress: before.physicalAddress,
          serviceArea: before.serviceArea,
          openingDays: before.openingDays,
          deliveryRadiusKm: before.deliveryRadiusKm,
          status: "approved",
          // Post-approval onboarding starts here. Banking/beneficiary details
          // are deliberately not collected during the application.
          onboardingStatus: "approved",
        });
      } else {
        // A store created before the payout-onboarding migration may still be
        // waiting on its post-approval step.
        await tx.update(storesTable)
          .set({ onboardingStatus: "approved" })
          .where(and(
            eq(storesTable.id, existing.id),
            eq(storesTable.onboardingStatus, "pending"),
          ));
      }
      await tx.update(usersTable).set({ role: "vendor" }).where(and(eq(usersTable.id, before.userId), eq(usersTable.role, "customer")));
    }

    const [after] = await tx.update(vendorApplicationsTable).set({
      status: decision.status,
      reviewMessage: decision.reviewMessage?.trim() || null,
      updatedAt: new Date(),
    }).where(eq(vendorApplicationsTable.id, before.id)).returning();
    await tx.insert(auditLogsTable).values({
      actorUserId: actor.id,
      action: `vendor_application.${decision.status}`,
      detail: `${before.storeName} (application ${before.id})${decision.reviewMessage?.trim() ? `: ${decision.reviewMessage.trim()}` : ""}`,
    });
    return after;
  });
  if (!application) {
    if (!res.headersSent) res.status(404).json({ error: "Application not found" });
    return;
  }
  const [user] = await db.select({ name: usersTable.name, email: usersTable.email }).from(usersTable)
    .where(eq(usersTable.id, application.userId));
  res.json(ReviewVendorApplicationResponse.parse({ ...application, applicantName: user?.name ?? null, applicantEmail: user?.email ?? "" }));
}));

export default router;
