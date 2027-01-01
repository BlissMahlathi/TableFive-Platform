import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, type SQL } from "drizzle-orm";
import express, { Router, type IRouter, type Request, type Response } from "express";
import {
  AddRefundCaseMessageBody,
  AddRefundCaseMessageParams,
  AddRefundCaseMessageResponse,
  CreateRefundCaseBody,
  CreateRefundCaseParams,
  CreateRefundCaseResponse,
  DecideRefundCaseBody,
  DecideRefundCaseParams,
  DecideRefundCaseResponse,
  DownloadRefundCaseEvidenceParams,
  ListAdminRefundCasesResponse,
  ListCustomerRefundCasesResponse,
  ListVendorRefundCasesResponse,
  RecordRefundForManualProviderProcessingBody,
  RecordRefundForManualProviderProcessingParams,
  RecordRefundForManualProviderProcessingResponse,
  UploadRefundCaseEvidenceHeader,
  UploadRefundCaseEvidenceParams,
  UploadRefundCaseEvidenceResponse,
} from "@workspace/api-zod";
import {
  auditLogsTable,
  db,
  ordersTable,
  paymentsTable,
  refundCaseEventsTable,
  refundCaseEvidenceTable,
  refundCaseMessagesTable,
  refundCasesTable,
  refundTransactionsTable,
  storesTable,
  usersTable,
} from "@workspace/db";
import { requireUser, type AppUser } from "../middlewares/auth";
import { canAdminTransitionRefundCase, canApproveRefund, canReplyToRefundCase, canUploadRefundEvidence } from "../lib/refundPolicy";
import {
  deleteObject, getObject, StorageUnavailable, uploadDocument,
} from "../services/storage.service";
import { detectVendorDocumentMime, safeDocumentFileName } from "../lib/vendorApplicationPolicy";
import { logger } from "../lib/logger";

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
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw new Refusal(404, "Record not found");
  return id;
}

async function caseHeader(caseId: number) {
  const [row] = await db.select({
    refundCase: refundCasesTable,
    order: ordersTable,
    store: storesTable,
    customer: usersTable,
  }).from(refundCasesTable)
    .innerJoin(ordersTable, eq(refundCasesTable.orderId, ordersTable.id))
    .innerJoin(storesTable, eq(ordersTable.storeId, storesTable.id))
    .innerJoin(usersTable, eq(refundCasesTable.customerUserId, usersTable.id))
    .where(eq(refundCasesTable.id, caseId))
    .limit(1);
  return row ?? null;
}

async function authorizeCase(user: AppUser, caseId: number) {
  const row = await caseHeader(caseId);
  if (!row) throw new Refusal(404, "Refund case not found");
  if (user.role === "admin" || row.refundCase.customerUserId === user.id) return row;
  if (user.role === "vendor" && row.store.ownerUserId === user.id) return row;
  throw new Refusal(404, "Refund case not found");
}

async function caseDetails(row: NonNullable<Awaited<ReturnType<typeof caseHeader>>>) {
  const [messages, evidence] = await Promise.all([
    db.select({
      id: refundCaseMessagesTable.id,
      caseId: refundCaseMessagesTable.caseId,
      authorName: usersTable.name,
      authorRole: usersTable.role,
      message: refundCaseMessagesTable.message,
      createdAt: refundCaseMessagesTable.createdAt,
    }).from(refundCaseMessagesTable)
      .innerJoin(usersTable, eq(refundCaseMessagesTable.authorUserId, usersTable.id))
      .where(eq(refundCaseMessagesTable.caseId, row.refundCase.id))
      .orderBy(refundCaseMessagesTable.createdAt, refundCaseMessagesTable.id),
    db.select({
      id: refundCaseEvidenceTable.id,
      caseId: refundCaseEvidenceTable.caseId,
      fileName: refundCaseEvidenceTable.fileName,
      contentType: refundCaseEvidenceTable.contentType,
      sizeBytes: refundCaseEvidenceTable.sizeBytes,
      createdAt: refundCaseEvidenceTable.createdAt,
    }).from(refundCaseEvidenceTable)
      .where(eq(refundCaseEvidenceTable.caseId, row.refundCase.id))
      .orderBy(refundCaseEvidenceTable.createdAt, refundCaseEvidenceTable.id),
  ]);
  return {
    id: row.refundCase.id,
    reference: row.refundCase.reference,
    orderId: row.order.id,
    orderNumber: row.order.orderNumber,
    storeId: row.store.id,
    storeName: row.store.name,
    customerName: row.customer.name || "Customer",
    reasonCode: row.refundCase.reasonCode,
    description: row.refundCase.description,
    requestedAmountCents: row.refundCase.requestedAmountCents,
    approvedAmountCents: row.refundCase.approvedAmountCents,
    status: row.refundCase.status,
    responsibility: row.refundCase.responsibility,
    decisionNote: row.refundCase.decisionNote,
    decidedAt: row.refundCase.decidedAt,
    createdAt: row.refundCase.createdAt,
    updatedAt: row.refundCase.updatedAt,
    messages: messages.map((message) => ({ ...message, authorName: message.authorName || "User" })),
    evidence,
  };
}

async function listCases(where?: SQL<unknown>) {
  const baseQuery = db.select({
    refundCase: refundCasesTable,
    order: ordersTable,
    store: storesTable,
    customer: usersTable,
  }).from(refundCasesTable)
    .innerJoin(ordersTable, eq(refundCasesTable.orderId, ordersTable.id))
    .innerJoin(storesTable, eq(ordersTable.storeId, storesTable.id))
    .innerJoin(usersTable, eq(refundCasesTable.customerUserId, usersTable.id));
  const rows = where
    ? await baseQuery.where(where).orderBy(desc(refundCasesTable.createdAt), desc(refundCasesTable.id)).limit(200)
    : await baseQuery.orderBy(desc(refundCasesTable.createdAt), desc(refundCasesTable.id)).limit(200);
  const ids = rows.map((row) => row.refundCase.id);
  if (!ids.length) return [];
  const [messages, evidence] = await Promise.all([
    db.select({
      id: refundCaseMessagesTable.id,
      caseId: refundCaseMessagesTable.caseId,
      authorName: usersTable.name,
      authorRole: usersTable.role,
      message: refundCaseMessagesTable.message,
      createdAt: refundCaseMessagesTable.createdAt,
    }).from(refundCaseMessagesTable)
      .innerJoin(usersTable, eq(refundCaseMessagesTable.authorUserId, usersTable.id))
      .where(inArray(refundCaseMessagesTable.caseId, ids))
      .orderBy(refundCaseMessagesTable.createdAt, refundCaseMessagesTable.id),
    db.select({
      id: refundCaseEvidenceTable.id,
      caseId: refundCaseEvidenceTable.caseId,
      fileName: refundCaseEvidenceTable.fileName,
      contentType: refundCaseEvidenceTable.contentType,
      sizeBytes: refundCaseEvidenceTable.sizeBytes,
      createdAt: refundCaseEvidenceTable.createdAt,
    }).from(refundCaseEvidenceTable)
      .where(inArray(refundCaseEvidenceTable.caseId, ids))
      .orderBy(refundCaseEvidenceTable.createdAt, refundCaseEvidenceTable.id),
  ]);
  const messagesByCase = new Map<number, typeof messages>();
  const evidenceByCase = new Map<number, typeof evidence>();
  for (const message of messages) {
    messagesByCase.set(message.caseId, [...(messagesByCase.get(message.caseId) ?? []), message]);
  }
  for (const file of evidence) {
    evidenceByCase.set(file.caseId, [...(evidenceByCase.get(file.caseId) ?? []), file]);
  }
  return rows.map(({ refundCase, order, store, customer }) => ({
    id: refundCase.id,
    reference: refundCase.reference,
    orderId: order.id,
    orderNumber: order.orderNumber,
    storeId: store.id,
    storeName: store.name,
    customerName: customer.name || "Customer",
    reasonCode: refundCase.reasonCode,
    description: refundCase.description,
    requestedAmountCents: refundCase.requestedAmountCents,
    approvedAmountCents: refundCase.approvedAmountCents,
    status: refundCase.status,
    responsibility: refundCase.responsibility,
    decisionNote: refundCase.decisionNote,
    decidedAt: refundCase.decidedAt,
    createdAt: refundCase.createdAt,
    updatedAt: refundCase.updatedAt,
    messages: (messagesByCase.get(refundCase.id) ?? []).map((message) => ({
      ...message,
      authorName: message.authorName || "User",
    })),
    evidence: evidenceByCase.get(refundCase.id) ?? [],
  }));
}

router.get("/customer/refund-cases", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  res.json(ListCustomerRefundCasesResponse.parse(await listCases(
    eq(refundCasesTable.customerUserId, user.id),
  )));
}));

router.get("/vendor/refund-cases", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role !== "vendor") throw new Refusal(403, "Vendor access required");
  const stores = await db.select({ id: storesTable.id }).from(storesTable)
    .where(eq(storesTable.ownerUserId, user.id));
  const storeIds = stores.map((store) => store.id);
  if (!storeIds.length) {
    res.json(ListVendorRefundCasesResponse.parse([]));
    return;
  }
  const matchingOrders = await db.select({ id: ordersTable.id }).from(ordersTable)
    .where(inArray(ordersTable.storeId, storeIds));
  const orderIds = matchingOrders.map((order) => order.id);
  if (!orderIds.length) {
    res.json(ListVendorRefundCasesResponse.parse([]));
    return;
  }
  res.json(ListVendorRefundCasesResponse.parse(await listCases(
    inArray(refundCasesTable.orderId, orderIds),
  )));
}));

router.get("/admin/refund-cases", requireUser, withRefusal(async (_req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role !== "admin") throw new Refusal(403, "Admin access required");
  res.json(ListAdminRefundCasesResponse.parse(await listCases()));
}));

router.post("/orders/:orderId/refund-cases", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role !== "customer") throw new Refusal(403, "Customer access required");
  const params = CreateRefundCaseParams.safeParse(req.params);
  const body = CreateRefundCaseBody.safeParse(req.body);
  if (!params.success || !body.success) throw new Refusal(400, "Check the refund request details");
  const orderId = parseId(params.data.orderId);

  const createdId = await db.transaction(async (tx) => {
    const [order] = await tx.select().from(ordersTable)
      .where(and(eq(ordersTable.id, orderId), eq(ordersTable.customerUserId, user.id)))
      .for("update");
    if (!order) throw new Refusal(404, "Order not found");
    if (order.status === "pending_payment" || order.paymentMethod !== "online") {
      throw new Refusal(409, "Only paid online orders can request a provider refund");
    }
    if (body.data.requestedAmountCents > order.totalCents) {
      throw new Refusal(400, "Requested refund cannot exceed this vendor order total");
    }
    const [payment] = await tx.select().from(paymentsTable).where(and(
      eq(paymentsTable.checkoutId, order.checkoutId),
      eq(paymentsTable.provider, "paystack"),
      eq(paymentsTable.status, "succeeded"),
    )).limit(1);
    if (!payment) throw new Refusal(409, "A successful original payment is required");

    const previousCases = await tx.select().from(refundCasesTable)
      .where(eq(refundCasesTable.orderId, order.id));
    const reservedCents = previousCases.reduce((sum, item) => {
      if (item.status === "rejected") return sum;
      if (item.status === "closed") return sum + (item.approvedAmountCents ?? 0);
      return sum + (item.approvedAmountCents ?? item.requestedAmountCents);
    }, 0);
    if (reservedCents + body.data.requestedAmountCents > order.totalCents) {
      throw new Refusal(409, "This order already has open refund requests for that amount");
    }

    const [created] = await tx.insert(refundCasesTable).values({
      reference: `RF-${randomUUID()}`,
      orderId: order.id,
      customerUserId: user.id,
      reasonCode: body.data.reasonCode.trim(),
      description: body.data.description.trim(),
      requestedAmountCents: body.data.requestedAmountCents,
    }).returning({ id: refundCasesTable.id });
    if (!created) throw new Refusal(500, "The refund case was not created");

    await tx.insert(refundCaseEventsTable).values({
      caseId: created.id,
      actorUserId: user.id,
      eventType: "submitted",
      detail: { requestedAmountCents: body.data.requestedAmountCents },
    });
    await tx.insert(auditLogsTable).values({
      actorUserId: user.id,
      action: "refund_case.submitted",
      detail: `Case ${created.id}, order ${order.id}`,
    });
    return created.id;
  });

  const row = await caseHeader(createdId);
  if (!row) throw new Refusal(500, "The refund case could not be loaded");
  res.status(201).json(CreateRefundCaseResponse.parse(await caseDetails(row)));
}));

router.post("/refund-cases/:caseId/messages", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const params = AddRefundCaseMessageParams.safeParse(req.params);
  const body = AddRefundCaseMessageBody.safeParse(req.body);
  if (!params.success || !body.success) throw new Refusal(400, "Check the message");
  const caseId = parseId(params.data.caseId);
  const row = await authorizeCase(user, caseId);
  if (!canReplyToRefundCase(row.refundCase.status)) throw new Refusal(409, "This case is closed for replies");
  if (user.role !== "admin" && row.refundCase.status === "approved") {
    throw new Refusal(409, "Only an administrator can update an approved case");
  }

  const messageText = body.data.message.trim();
  if (!messageText) throw new Refusal(400, "Enter a message");
  const created = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(refundCasesTable)
      .where(eq(refundCasesTable.id, caseId)).for("update");
    if (!locked || !canReplyToRefundCase(locked.status)) throw new Refusal(409, "This case is closed for replies");
    const [message] = await tx.insert(refundCaseMessagesTable).values({
      caseId,
      authorUserId: user.id,
      message: messageText,
    }).returning();
    if (!message) throw new Refusal(500, "The message was not saved");
    await tx.update(refundCasesTable).set({ updatedAt: new Date() })
      .where(eq(refundCasesTable.id, caseId));
    await tx.insert(refundCaseEventsTable).values({
      caseId,
      actorUserId: user.id,
      eventType: "message_added",
      detail: { messageId: message.id, role: user.role },
    });
    return message;
  });
  res.status(201).json(AddRefundCaseMessageResponse.parse({
    ...created,
    authorName: user.name || "User",
    authorRole: user.role,
  }));
}));

router.post(
  "/refund-cases/:caseId/evidence",
  requireUser,
  express.raw({ type: ["application/pdf", "image/jpeg", "image/png", "image/webp"], limit: "10mb" }),
  withRefusal(async (req, res) => {
    const user = res.locals.user as AppUser;
    const params = UploadRefundCaseEvidenceParams.safeParse(req.params);
    const header = UploadRefundCaseEvidenceHeader.safeParse({ "x-file-name": req.get("x-file-name") });
    if (!params.success || !header.success || !Buffer.isBuffer(req.body)) {
      throw new Refusal(400, "Upload a PDF, JPEG, PNG or WebP file");
    }
    const caseId = parseId(params.data.caseId);
    const row = await authorizeCase(user, caseId);
    if (!canUploadRefundEvidence(row.refundCase.status)) throw new Refusal(409, "This case no longer accepts evidence");
    const data = req.body as Buffer;
    const detectedType = detectVendorDocumentMime(data);
    const declaredType = (req.get("content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase();
    if (!detectedType || detectedType !== declaredType) throw new Refusal(400, "The file contents do not match its type");
    if (data.byteLength < 1 || data.byteLength > 10 * 1024 * 1024) throw new Refusal(400, "Evidence files must be 10 MB or smaller");
    const safeName = safeDocumentFileName(header.data["x-file-name"]);
    const objectKey = `refund-cases/${caseId}/${randomUUID()}`;
    try {
      await uploadDocument(objectKey, data, detectedType);
    } catch (error) {
      if (error instanceof StorageUnavailable) throw new Refusal(503, "Private evidence storage is not configured");
      logger.warn({ caseId, err: error }, "Refund case evidence upload failed");
      throw new Refusal(503, "Private evidence storage is unavailable");
    }

    try {
      const evidence = await db.transaction(async (tx) => {
        const [locked] = await tx.select().from(refundCasesTable)
          .where(eq(refundCasesTable.id, caseId)).for("update");
        if (!locked || !canUploadRefundEvidence(locked.status)) throw new Refusal(409, "This case no longer accepts evidence");
        const [saved] = await tx.insert(refundCaseEvidenceTable).values({
          caseId,
          uploadedBy: user.id,
          objectKey,
          fileName: safeName,
          contentType: detectedType,
          sizeBytes: data.byteLength,
        }).returning();
        if (!saved) throw new Refusal(500, "The evidence record was not saved");
        await tx.update(refundCasesTable).set({ updatedAt: new Date() })
          .where(eq(refundCasesTable.id, caseId));
        await tx.insert(refundCaseEventsTable).values({
          caseId,
          actorUserId: user.id,
          eventType: "evidence_added",
          detail: { evidenceId: saved.id, contentType: detectedType, sizeBytes: data.byteLength },
        });
        return saved;
      });
      res.status(201).json(UploadRefundCaseEvidenceResponse.parse({
        id: evidence.id,
        caseId: evidence.caseId,
        fileName: evidence.fileName,
        contentType: evidence.contentType,
        sizeBytes: evidence.sizeBytes,
        createdAt: evidence.createdAt,
      }));
    } catch (error) {
      await deleteObject(objectKey).catch(() => undefined);
      throw error;
    }
  }),
);

router.post("/admin/refund-cases/:caseId/refund-processing", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role !== "admin") throw new Refusal(403, "Admin access required");
  const params = RecordRefundForManualProviderProcessingParams.safeParse(req.params);
  const body = RecordRefundForManualProviderProcessingBody.safeParse(req.body);
  if (!params.success || !body.success || body.data.confirmManualProviderProcessing !== true) {
    throw new Refusal(400, "Confirm that this record only prepares a separate manual provider action");
  }
  const caseId = parseId(params.data.caseId);
  const record = await db.transaction(async (tx) => {
    const [initialCase] = await tx.select().from(refundCasesTable)
      .where(eq(refundCasesTable.id, caseId)).limit(1);
    if (!initialCase) throw new Refusal(404, "Refund case not found");
    const [existing] = await tx.select().from(refundTransactionsTable)
      .where(eq(refundTransactionsTable.caseId, caseId)).limit(1);
    if (existing) {
      if (existing.amountCents !== initialCase.approvedAmountCents) {
        throw new Refusal(409, "The recorded refund amount differs from the approved case amount");
      }
      return existing;
    }
    if (initialCase.status !== "approved") {
      throw new Refusal(409, "The case has no refund-processing record to reconcile");
    }

    const [order] = await tx.select().from(ordersTable)
      .where(eq(ordersTable.id, initialCase.orderId)).limit(1);
    if (!order) throw new Refusal(404, "Order not found");
    const [payment] = await tx.select().from(paymentsTable).where(and(
      eq(paymentsTable.checkoutId, order.checkoutId),
      eq(paymentsTable.provider, "paystack"),
      eq(paymentsTable.status, "succeeded"),
    )).for("update").limit(1);
    if (!payment) throw new Refusal(409, "The original provider payment is not confirmed");
    const [refundCase] = await tx.select().from(refundCasesTable)
      .where(eq(refundCasesTable.id, caseId)).for("update");
    if (!refundCase || refundCase.orderId !== order.id) throw new Refusal(409, "The case changed while processing");
    const [lockedExisting] = await tx.select().from(refundTransactionsTable)
      .where(eq(refundTransactionsTable.caseId, caseId)).limit(1);
    if (lockedExisting) {
      if (lockedExisting.amountCents !== refundCase.approvedAmountCents) {
        throw new Refusal(409, "The recorded refund amount differs from the approved case amount");
      }
      return lockedExisting;
    }
    if (refundCase.status !== "approved") {
      throw new Refusal(409, "Approve the case before recording provider processing");
    }
    if (refundCase.approvedAmountCents === null || refundCase.approvedAmountCents < 1
      || refundCase.approvedAmountCents > refundCase.requestedAmountCents
      || refundCase.responsibility === "unresolved") {
      throw new Refusal(409, "The case has no valid approved amount and responsibility");
    }

    const existingRefunds = await tx.select().from(refundTransactionsTable).where(and(
      eq(refundTransactionsTable.paymentId, payment.id),
      inArray(refundTransactionsTable.status, ["pending", "succeeded", "needs_reconciliation"]),
    ));
    const reservedAmountCents = existingRefunds.reduce((sum, refund) => sum + refund.amountCents, 0);
    if (reservedAmountCents + refundCase.approvedAmountCents > payment.amountCents) {
      throw new Refusal(409, "Approved refund records would exceed the original payment amount");
    }

    const [created] = await tx.insert(refundTransactionsTable).values({
      caseId,
      paymentId: payment.id,
      provider: "paystack",
      idempotencyKey: `tablefive:refund-case:${caseId}`,
      amountCents: refundCase.approvedAmountCents,
      status: "pending",
    }).returning();
    if (!created) throw new Refusal(500, "The refund-processing record was not created");
    await tx.update(refundCasesTable).set({
      status: "refund_pending",
      updatedAt: new Date(),
    }).where(eq(refundCasesTable.id, caseId));
    await tx.insert(refundCaseEventsTable).values({
      caseId,
      actorUserId: user.id,
      eventType: "refund_processing_recorded",
      detail: {
        refundTransactionId: created.id,
        amountCents: created.amountCents,
        mode: "manual_provider_processing",
      },
    });
    await tx.insert(auditLogsTable).values({
      actorUserId: user.id,
      action: "refund_case.manual_provider_processing_recorded",
      detail: `Case ${caseId}; refund transaction ${created.id}`,
    });
    return created;
  });
  res.status(201).json(RecordRefundForManualProviderProcessingResponse.parse({
    id: record.id,
    caseId: record.caseId,
    amountCents: record.amountCents,
    status: record.status,
    createdAt: record.createdAt,
  }));
}));

router.post("/admin/refund-cases/:caseId/decision", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  if (user.role !== "admin") throw new Refusal(403, "Admin access required");
  const params = DecideRefundCaseParams.safeParse(req.params);
  const body = DecideRefundCaseBody.safeParse(req.body);
  if (!params.success || !body.success) throw new Refusal(400, "Check the refund decision");
  const caseId = parseId(params.data.caseId);
  const input = body.data;
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(refundCasesTable)
      .where(eq(refundCasesTable.id, caseId)).for("update");
    if (!row) throw new Refusal(404, "Refund case not found");
    if (!canAdminTransitionRefundCase(row.status, input.status)) {
      throw new Refusal(409, "This case cannot move to that status");
    }
    if (input.status === "approved" && !canApproveRefund({
      requestedAmountCents: row.requestedAmountCents,
      approvedAmountCents: input.approvedAmountCents,
      responsibility: input.responsibility,
    })) {
      throw new Refusal(400, "Approval requires a positive amount, a bounded refund, and a resolved responsibility");
    }
    if (input.status !== "approved" && input.approvedAmountCents !== null) {
      throw new Refusal(400, "Only an approved decision may set a refund amount");
    }
    if (["approved", "rejected", "closed"].includes(input.status) && !input.decisionNote.trim()) {
      throw new Refusal(400, "Add an investigation note before recording this decision");
    }
    const now = new Date();
    const [saved] = await tx.update(refundCasesTable).set({
      status: input.status,
      responsibility: input.responsibility,
      approvedAmountCents: input.status === "approved" ? input.approvedAmountCents : row.approvedAmountCents,
      decisionNote: input.decisionNote.trim(),
      decidedBy: user.id,
      decidedAt: now,
      updatedAt: now,
    }).where(eq(refundCasesTable.id, row.id)).returning();
    if (!saved) throw new Refusal(500, "The case decision was not saved");
    await tx.insert(refundCaseEventsTable).values({
      caseId,
      actorUserId: user.id,
      eventType: `status_${input.status}`,
      detail: {
        responsibility: input.responsibility,
        approvedAmountCents: input.status === "approved" ? input.approvedAmountCents : null,
        note: input.decisionNote.trim(),
      },
    });
    await tx.insert(auditLogsTable).values({
      actorUserId: user.id,
      action: `refund_case.${input.status}`,
      detail: `Case ${caseId}; responsibility ${input.responsibility}`,
    });
    return saved;
  });

  const row = await caseHeader(updated.id);
  if (!row) throw new Refusal(500, "The case decision could not be loaded");
  res.json(DecideRefundCaseResponse.parse(await caseDetails(row)));
}));

router.get("/refund-cases/:caseId/evidence/:evidenceId/download", requireUser, withRefusal(async (req, res) => {
  const user = res.locals.user as AppUser;
  const params = DownloadRefundCaseEvidenceParams.safeParse(req.params);
  if (!params.success) throw new Refusal(404, "Evidence not found");
  const caseId = parseId(params.data.caseId);
  const evidenceId = parseId(params.data.evidenceId);
  await authorizeCase(user, caseId);
  const [evidence] = await db.select().from(refundCaseEvidenceTable).where(and(
    eq(refundCaseEvidenceTable.id, evidenceId),
    eq(refundCaseEvidenceTable.caseId, caseId),
  )).limit(1);
  if (!evidence) throw new Refusal(404, "Evidence not found");
  let data: Buffer;
  try {
    data = await getObject(evidence.objectKey);
  } catch (error) {
    if (error instanceof StorageUnavailable) throw new Refusal(503, "Private evidence storage is not configured");
    logger.warn({ caseId, evidenceId, err: error }, "Refund case evidence download failed");
    throw new Refusal(503, "Private evidence could not be retrieved");
  }
  res.setHeader("Content-Type", evidence.contentType);
  res.setHeader("Content-Length", String(data.byteLength));
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(evidence.fileName)}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(data);
}));

export default router;
