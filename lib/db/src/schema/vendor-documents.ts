import { sql } from "drizzle-orm";
import {
  check,
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { vendorApplicationsTable } from "./vendor-applications";

export const vendorDocumentReviewStatusEnum = pgEnum("vendor_document_review_status", [
  "pending",
  "accepted",
  "rejected",
]);

export const vendorDocumentRequirementsTable = pgTable("vendor_document_requirements", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  label: text("label").notNull(),
  description: text("description").notNull(),
  isRequired: boolean("is_required").notNull().default(true),
  isActive: boolean("is_active").notNull().default(true),
  acceptedMimeTypes: text("accepted_mime_types").array().notNull().default(sql`ARRAY['application/pdf','image/jpeg','image/png']::text[]`),
  maxBytes: integer("max_bytes").notNull().default(5 * 1024 * 1024),
  retentionDays: integer("retention_days").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
}, (t) => [
  check("vendor_document_requirements_size_check", sql`${t.maxBytes} BETWEEN 1 AND 10485760`),
  check("vendor_document_requirements_retention_check", sql`${t.retentionDays} BETWEEN 1 AND 3650`),
]);

export const vendorApplicationDocumentsTable = pgTable("vendor_application_documents", {
  id: serial("id").primaryKey(),
  applicationId: integer("application_id").notNull().references(() => vendorApplicationsTable.id, { onDelete: "cascade" }),
  requirementId: integer("requirement_id").notNull().references(() => vendorDocumentRequirementsTable.id),
  objectKey: text("object_key").notNull().unique(),
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  status: vendorDocumentReviewStatusEnum("status").notNull().default("pending"),
  reviewMessage: text("review_message"),
  reviewerUserId: uuid("reviewer_user_id").references(() => usersTable.id),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
}, (t) => [
  unique("vendor_application_documents_app_requirement_unique").on(t.applicationId, t.requirementId),
  index("vendor_application_documents_expiry_idx").on(t.expiresAt),
  check("vendor_application_documents_size_check", sql`${t.sizeBytes} BETWEEN 1 AND 10485760`),
]);
