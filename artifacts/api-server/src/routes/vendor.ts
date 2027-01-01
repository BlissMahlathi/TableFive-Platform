import express, { Router, type IRouter, type Request, type Response } from "express";
import { and, asc, count, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  categoriesTable, db, modifierGroupsTable, modifierOptionsTable, productModifierGroupsTable,
  productPhotosTable, productsTable, storesTable,
} from "@workspace/db";
import {
  CreateVendorCategoryBody, CreateVendorModifierGroupBody, CreateVendorProductBody, GetVendorMenuResponse,
  ReorderVendorCategoriesBody, SetVendorOptionAvailabilityBody, SetVendorProductAvailabilityBody,
  UpdateVendorCategoryBody, UpdateVendorModifierGroupBody, UpdateVendorProductBody,
} from "@workspace/api-zod";
import { requireUser, type AppUser } from "../middlewares/auth";
import { InvalidImage, MAX_IMAGE_BYTES, processImage } from "../lib/imageProcessing";
import { logger } from "../lib/logger";
import { deleteObject, getObject, uploadImage } from "../services/storage.service";

// Every query here is scoped to the signed-in vendor's own store. Ids that belong
// to another store are reported as "not found".
const router: IRouter = Router();

type Store = typeof storesTable.$inferSelect;
type ProductInput = ReturnType<typeof CreateVendorProductBody.parse>;
type GroupInput = ReturnType<typeof CreateVendorModifierGroupBody.parse>;
type CategoryInput = ReturnType<typeof CreateVendorCategoryBody.parse>;

class Refusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const MAX_PHOTOS_PER_STORE = 400;
const PHOTO_PREFIX = "/api/photos/";

async function ownStore(user: AppUser): Promise<Store> {
  if (user.role === "customer") throw new Refusal(403, "Vendor access required");
  const stores = await db.select().from(storesTable)
    .where(eq(storesTable.ownerUserId, user.id)).orderBy(asc(storesTable.id));
  const store = stores.find((s) => s.status === "approved");
  if (store) return store;
  throw new Refusal(403, stores.length
    ? "Your store is not approved, so its menu cannot be managed right now"
    : "There is no store linked to your account yet");
}

/** Runs a handler for the signed-in vendor's store and turns refusals into responses. */
function vendor(handler: (store: Store, req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      await handler(await ownStore(res.locals.user as AppUser), req, res);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      res.status(error.status).json({ error: error.message });
    }
  };
}

/** Like `vendor`, then answers with the store's up-to-date menu. */
function change(handler: (store: Store, req: Request) => Promise<void>) {
  return vendor(async (store, req, res) => {
    await handler(store, req);
    res.json(await loadMenu(store));
  });
}

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Refusal(400, "Some details are missing or invalid");
  return result.data;
}

function idParam(req: Request): number {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) throw new Refusal(404, "Not found");
  return id;
}

function required(value: string, what: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Refusal(400, `${what} is required`);
  return trimmed;
}

const cleanList = (values: string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))];
const visibleCategories = (storeId: number) =>
  or(eq(categoriesTable.storeId, storeId), and(isNull(categoriesTable.storeId), eq(categoriesTable.isActive, true)));

async function loadMenu(store: Store) {
  const [categories, products, groups, links, options] = await Promise.all([
    db.select().from(categoriesTable).where(visibleCategories(store.id))
      .orderBy(asc(categoriesTable.sortOrder), asc(categoriesTable.name), asc(categoriesTable.id)),
    db.select().from(productsTable).where(eq(productsTable.storeId, store.id)).orderBy(asc(productsTable.id)),
    db.select().from(modifierGroupsTable).where(eq(modifierGroupsTable.storeId, store.id)).orderBy(asc(modifierGroupsTable.id)),
    db.select({ link: productModifierGroupsTable }).from(productModifierGroupsTable)
      .innerJoin(productsTable, eq(productModifierGroupsTable.productId, productsTable.id))
      .where(eq(productsTable.storeId, store.id)).orderBy(asc(productModifierGroupsTable.sortOrder)),
    db.select({ option: modifierOptionsTable }).from(modifierOptionsTable)
      .innerJoin(modifierGroupsTable, eq(modifierOptionsTable.groupId, modifierGroupsTable.id))
      .where(eq(modifierGroupsTable.storeId, store.id))
      .orderBy(asc(modifierOptionsTable.sortOrder), asc(modifierOptionsTable.id)),
  ]);
  return GetVendorMenuResponse.parse({
    storeName: store.name,
    storeSlug: store.slug,
    categories: categories.map((c) => ({
      ...c,
      isOwn: c.storeId === store.id,
      productCount: products.filter((p) => p.categoryId === c.id).length,
    })),
    products: products.map((p) => ({
      ...p,
      modifierGroupIds: links.filter((l) => l.link.productId === p.id).map((l) => l.link.groupId),
    })),
    modifierGroups: groups.map((g) => ({
      ...g,
      options: options.map((o) => o.option).filter((o) => o.groupId === g.id),
      productCount: links.filter((l) => l.link.groupId === g.id).length,
    })),
  });
}

router.get("/vendor/menu", requireUser, vendor(async (store, _req, res) => {
  res.json(await loadMenu(store));
}));

// ---- Categories (one level of subcategories) ----

async function ownCategory(storeId: number, id: number) {
  const [category] = await db.select().from(categoriesTable)
    .where(and(eq(categoriesTable.id, id), eq(categoriesTable.storeId, storeId)));
  if (!category) throw new Refusal(404, "Category not found");
  return category;
}

async function checkParent(storeId: number, parentId: number | null, selfId?: number) {
  if (parentId === null) return;
  const [parent] = await db.select().from(categoriesTable)
    .where(and(eq(categoriesTable.id, parentId), visibleCategories(storeId)));
  if (!parent || parent.id === selfId) throw new Refusal(400, "Choose a different parent category");
  if (parent.parentId !== null) throw new Refusal(400, "Subcategories cannot have their own subcategories");
  if (selfId !== undefined) {
    const [child] = await db.select({ id: categoriesTable.id }).from(categoriesTable)
      .where(eq(categoriesTable.parentId, selfId)).limit(1);
    if (child) throw new Refusal(400, "This category has subcategories, so it cannot become one");
  }
}

const categoryValues = (input: CategoryInput) => ({
  name: required(input.name, "A name"), parentId: input.parentId, isActive: input.isActive,
});

router.post("/vendor/categories", requireUser, change(async (store, req) => {
  const values = categoryValues(parse(CreateVendorCategoryBody, req.body));
  await checkParent(store.id, values.parentId);
  const existing = await db.select().from(categoriesTable).where(eq(categoriesTable.storeId, store.id));
  if (existing.length >= 200) throw new Refusal(400, "You have reached the category limit");
  const slug = values.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  await db.insert(categoriesTable).values({
    ...values,
    storeId: store.id,
    // Slugs are unique across the marketplace.
    slug: `s${store.id}-${slug || "category"}-${crypto.randomUUID().slice(0, 8)}`,
    sortOrder: Math.max(0, ...existing.map((c) => c.sortOrder)) + 1,
  });
}));

router.put("/vendor/categories/order", requireUser, change(async (store, req) => {
  const { ids } = parse(ReorderVendorCategoriesBody, req.body);
  await db.transaction(async (tx) => {
    for (const [index, id] of ids.entries()) {
      const updated = await tx.update(categoriesTable).set({ sortOrder: index + 1 })
        .where(and(eq(categoriesTable.id, id), eq(categoriesTable.storeId, store.id))).returning();
      if (!updated.length) throw new Refusal(404, "Category not found");
    }
  });
}));

router.put("/vendor/categories/:id", requireUser, change(async (store, req) => {
  const category = await ownCategory(store.id, idParam(req));
  const values = categoryValues(parse(UpdateVendorCategoryBody, req.body));
  if (values.parentId !== category.parentId) await checkParent(store.id, values.parentId, category.id);
  await db.update(categoriesTable).set(values).where(eq(categoriesTable.id, category.id));
}));

// ---- Photos ----

const photoId = (url: string) => (url.startsWith(PHOTO_PREFIX) ? url.slice(PHOTO_PREFIX.length) : null);

/** Removes a store's photos that no dish uses. Restrict with `only` or by age. */
async function deleteUnusedPhotos(storeId: number, filter: { only: string[] } | { olderThan: Date }) {
  if ("only" in filter && !filter.only.length) return;
  const unused = await db.select({ id: productPhotosTable.id, objectKey: productPhotosTable.objectKey })
    .from(productPhotosTable).where(and(
    eq(productPhotosTable.storeId, storeId),
    "only" in filter
      ? inArray(productPhotosTable.id, filter.only)
      : lt(productPhotosTable.createdAt, filter.olderThan),
    sql`NOT EXISTS (SELECT 1 FROM ${productsTable} WHERE ${productsTable.storeId} = ${storeId}
      AND (${productsTable.imageUrl} = ${PHOTO_PREFIX} || ${productPhotosTable.id}
        OR ${PHOTO_PREFIX} || ${productPhotosTable.id} = ANY(${productsTable.galleryUrls})))`,
    sql`NOT EXISTS (SELECT 1 FROM ${storesTable} WHERE ${storesTable.id} = ${storeId}
      AND (${storesTable.logoUrl} = ${PHOTO_PREFIX} || ${productPhotosTable.id}
        OR ${storesTable.coverUrl} = ${PHOTO_PREFIX} || ${productPhotosTable.id}))`,
  ));
  if (!unused.length) return;
  await db.delete(productPhotosTable).where(inArray(productPhotosTable.id, unused.map((photo) => photo.id)));
  const results = await Promise.allSettled(unused.flatMap((photo) => photo.objectKey ? [deleteObject(photo.objectKey)] : []));
  for (const result of results) {
    if (result.status === "rejected") logger.warn({ storeId, err: result.reason }, "Could not remove unused photo from object storage");
  }
}

router.post(
  "/vendor/photos",
  requireUser,
  express.raw({ type: ["image/jpeg", "image/png", "image/webp", "image/avif"], limit: MAX_IMAGE_BYTES }),
  vendor(async (store, req, res) => {
    const data = Buffer.isBuffer(req.body) ? req.body : null;
    if (!data) throw new Refusal(400, "Upload a JPEG, PNG, WebP or AVIF photo");
    let processed;
    try {
      processed = await processImage(data);
    } catch (error) {
      if (error instanceof InvalidImage) throw new Refusal(400, error.message);
      throw error;
    }
    // Uploads that were never saved onto a dish are cleared after a day.
    await deleteUnusedPhotos(store.id, { olderThan: new Date(Date.now() - 24 * 60 * 60 * 1000) });
    const [{ total }] = await db.select({ total: count() }).from(productPhotosTable)
      .where(eq(productPhotosTable.storeId, store.id)) as [{ total: number }];
    if (total >= MAX_PHOTOS_PER_STORE) throw new Refusal(400, "You have reached the photo limit");
    const id = crypto.randomUUID();
    const objectKey = `food-images/store-${store.id}/${id}.webp`;
    try {
      await uploadImage(objectKey, processed.data, processed.width, processed.height);
    } catch (error) {
      logger.warn({ storeId: store.id, err: error }, "Product image upload failed");
      throw new Refusal(503, "Image storage is not available");
    }
    let photo: { id: string } | undefined;
    try {
      [photo] = await db.insert(productPhotosTable).values({
        id,
        storeId: store.id,
        contentType: "image/webp",
        objectKey,
        width: processed.width,
        height: processed.height,
        originalSizeBytes: processed.originalSizeBytes,
        processedSizeBytes: processed.data.byteLength,
      }).returning({ id: productPhotosTable.id });
    } catch (error) {
      await deleteObject(objectKey).catch((cleanupError) => {
        logger.warn({ storeId: store.id, err: cleanupError }, "Could not clean up an unlinked product image");
      });
      throw error;
    }
    res.json({ url: `${PHOTO_PREFIX}${photo!.id}` });
  }),
);

router.get("/vendor/store", requireUser, vendor(async (store, _req, res) => {
  res.json({
    id: store.id,
    slug: store.slug,
    name: store.name,
    description: store.description,
    businessType: store.businessType,
    area: store.area,
    logoUrl: store.logoUrl,
    coverUrl: store.coverUrl,
    opensAt: store.opensAt,
    closesAt: store.closesAt,
    prepMinutes: store.prepMinutes,
    offersDelivery: store.offersDelivery,
    offersCollection: store.offersCollection,
    deliveryFeeCents: store.deliveryFeeCents,
    setupStatus: store.setupStatus,
    activatedAt: store.activatedAt,
    ownerName: store.ownerName,
    contactEmail: store.contactEmail,
    whatsappNumber: store.whatsappNumber,
    physicalAddress: store.physicalAddress,
    serviceArea: store.serviceArea,
    openingDays: store.openingDays,
    deliveryRadiusKm: store.deliveryRadiusKm,
    status: store.status,
  });
}));

router.put("/vendor/store", requireUser, vendor(async (store, req, res) => {
  const raw = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const str = (k: string, max: number) => typeof raw[k] === "string" ? raw[k].trim().slice(0, max) : "";
  const name = str("name", 100);
  const description = str("description", 1000);
  const businessType = str("businessType", 80);
  const area = str("area", 100);
  const opensAt = str("opensAt", 5);
  const closesAt = str("closesAt", 5);
  const prepMinutes = Number(raw.prepMinutes);
  const offersDelivery = raw.offersDelivery === true;
  const offersCollection = raw.offersCollection === true;
  const deliveryFeeCents = offersDelivery ? Math.round(Number(raw.deliveryFeeCents)) : 0;
  const optionalText = (key: string, max: number, current: string | null) => {
    if (raw[key] === undefined) return current;
    if (raw[key] === null || raw[key] === "") return null;
    return str(key, max) || null;
  };
  const ownerName = optionalText("ownerName", 120, store.ownerName);
  const contactEmail = optionalText("contactEmail", 320, store.contactEmail);
  const whatsappNumber = optionalText("whatsappNumber", 30, store.whatsappNumber);
  const physicalAddress = optionalText("physicalAddress", 300, store.physicalAddress);
  const serviceArea = optionalText("serviceArea", 200, store.serviceArea);
  let openingDays = store.openingDays;
  if (raw.openingDays !== undefined) {
    if (raw.openingDays === null) {
      openingDays = null;
    } else if (!Array.isArray(raw.openingDays) || raw.openingDays.some((day) =>
      typeof day !== "string" || !["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].includes(day))) {
      throw new Refusal(400, "Choose valid opening days");
    } else {
      openingDays = [...new Set(raw.openingDays as string[])];
    }
  }
  let deliveryRadiusKm = store.deliveryRadiusKm;
  if (raw.deliveryRadiusKm !== undefined) {
    if (raw.deliveryRadiusKm === null || raw.deliveryRadiusKm === "") {
      deliveryRadiusKm = null;
    } else {
      const radius = Number(raw.deliveryRadiusKm);
      if (!Number.isInteger(radius) || radius < 1 || radius > 500) throw new Refusal(400, "Delivery radius must be between 1 and 500 km");
      deliveryRadiusKm = radius;
    }
  }
  if (!offersDelivery) deliveryRadiusKm = null;

  if (name.length < 2) throw new Refusal(400, "Business name must be at least 2 characters");
  if (description.length < 20) throw new Refusal(400, "Description must be at least 20 characters");
  if (businessType.length < 2) throw new Refusal(400, "Business type is required");
  if (area.length < 2) throw new Refusal(400, "Area is required");
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) throw new Refusal(400, "Enter a valid contact email");
  if (whatsappNumber && !/^\+[1-9]\d{7,14}$/.test(whatsappNumber)) throw new Refusal(400, "Use international format for WhatsApp number");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(opensAt) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(closesAt)) {
    throw new Refusal(400, "Use HH:MM for opening and closing times");
  }
  if (!Number.isInteger(prepMinutes) || prepMinutes < 1 || prepMinutes > 600) {
    throw new Refusal(400, "Prep time must be between 1 and 600 minutes");
  }
  if (!offersDelivery && !offersCollection) {
    throw new Refusal(400, "Offer collection, delivery, or both");
  }
  if (!Number.isInteger(deliveryFeeCents) || deliveryFeeCents < 0 || deliveryFeeCents > 10_000_000) {
    throw new Refusal(400, "Delivery fee must be zero or positive");
  }

  const [updated] = await db.update(storesTable).set({
    name,
    description,
    businessType,
    area,
    opensAt,
    closesAt,
    prepMinutes,
    offersDelivery,
    offersCollection,
    deliveryFeeCents,
    setupStatus: store.setupStatus === "active" ? "active" : "in_progress",
    ownerName,
    contactEmail,
    whatsappNumber,
    physicalAddress,
    serviceArea,
    openingDays,
    deliveryRadiusKm,
  }).where(eq(storesTable.id, store.id)).returning();

  res.json({
    id: updated!.id,
    slug: updated!.slug,
    name: updated!.name,
    description: updated!.description,
    businessType: updated!.businessType,
    area: updated!.area,
    logoUrl: updated!.logoUrl,
    coverUrl: updated!.coverUrl,
    opensAt: updated!.opensAt,
    closesAt: updated!.closesAt,
    prepMinutes: updated!.prepMinutes,
    offersDelivery: updated!.offersDelivery,
    offersCollection: updated!.offersCollection,
    deliveryFeeCents: updated!.deliveryFeeCents,
    setupStatus: updated!.setupStatus,
    activatedAt: updated!.activatedAt,
    ownerName: updated!.ownerName,
    contactEmail: updated!.contactEmail,
    whatsappNumber: updated!.whatsappNumber,
    physicalAddress: updated!.physicalAddress,
    serviceArea: updated!.serviceArea,
    openingDays: updated!.openingDays,
    deliveryRadiusKm: updated!.deliveryRadiusKm,
    status: updated!.status,
  });
}));

router.get("/vendor/cover", requireUser, vendor(async (store, _req, res) => {
  res.json({ url: store.coverUrl });
}));

router.post(
  "/vendor/cover",
  requireUser,
  express.raw({ type: ["image/jpeg", "image/png", "image/webp", "image/avif"], limit: MAX_IMAGE_BYTES }),
  vendor(async (store, req, res) => {
    const data = Buffer.isBuffer(req.body) ? req.body : null;
    if (!data) throw new Refusal(400, "Upload a JPEG, PNG, WebP or AVIF cover photo");
    let processed;
    try {
      processed = await processImage(data, 84);
    } catch (error) {
      if (error instanceof InvalidImage) throw new Refusal(400, error.message);
      throw error;
    }
    const [{ total }] = await db.select({ total: count() }).from(productPhotosTable)
      .where(eq(productPhotosTable.storeId, store.id)) as [{ total: number }];
    if (total >= MAX_PHOTOS_PER_STORE) throw new Refusal(400, "You have reached the photo limit");
    const id = crypto.randomUUID();
    const objectKey = `vendor-covers/store-${store.id}/${id}.webp`;
    try {
      await uploadImage(objectKey, processed.data, processed.width, processed.height);
    } catch (error) {
      logger.warn({ storeId: store.id, err: error }, "Vendor cover upload failed");
      throw new Refusal(503, "Image storage is not available");
    }
    const url = `${PHOTO_PREFIX}${id}`;
    const previousCoverId = store.coverUrl ? photoId(store.coverUrl) : null;
    try {
      await db.transaction(async (tx) => {
        await tx.insert(productPhotosTable).values({
          id,
          storeId: store.id,
          contentType: "image/webp",
          objectKey,
          width: processed.width,
          height: processed.height,
          originalSizeBytes: processed.originalSizeBytes,
          processedSizeBytes: processed.data.byteLength,
        });
        await tx.update(storesTable).set({ coverUrl: url }).where(eq(storesTable.id, store.id));
      });
    } catch (error) {
      await deleteObject(objectKey).catch((cleanupError) => {
        logger.warn({ storeId: store.id, err: cleanupError }, "Could not clean up an unlinked vendor cover");
      });
      throw error;
    }
    if (previousCoverId) {
      await deleteUnusedPhotos(store.id, { only: [previousCoverId] });
    }
    res.json({ url });
  }),
);

router.get("/vendor/logo", requireUser, vendor(async (store, _req, res) => {
  res.json({ url: store.logoUrl });
}));

router.post(
  "/vendor/logo",
  requireUser,
  express.raw({ type: ["image/jpeg", "image/png", "image/webp", "image/avif"], limit: MAX_IMAGE_BYTES }),
  vendor(async (store, req, res) => {
    const data = Buffer.isBuffer(req.body) ? req.body : null;
    if (!data) throw new Refusal(400, "Upload a JPEG, PNG, WebP or AVIF logo");
    let processed;
    try {
      processed = await processImage(data, 85);
    } catch (error) {
      if (error instanceof InvalidImage) throw new Refusal(400, error.message);
      throw error;
    }
    const [{ total }] = await db.select({ total: count() }).from(productPhotosTable)
      .where(eq(productPhotosTable.storeId, store.id)) as [{ total: number }];
    if (total >= MAX_PHOTOS_PER_STORE) throw new Refusal(400, "You have reached the photo limit");
    const id = crypto.randomUUID();
    const objectKey = `vendor-logos/store-${store.id}/${id}.webp`;
    try {
      await uploadImage(objectKey, processed.data, processed.width, processed.height);
    } catch (error) {
      logger.warn({ storeId: store.id, err: error }, "Vendor logo upload failed");
      throw new Refusal(503, "Image storage is not available");
    }
    const url = `${PHOTO_PREFIX}${id}`;
    const previousLogoId = store.logoUrl ? photoId(store.logoUrl) : null;
    try {
      await db.transaction(async (tx) => {
        await tx.insert(productPhotosTable).values({
          id,
          storeId: store.id,
          contentType: "image/webp",
          objectKey,
          width: processed.width,
          height: processed.height,
          originalSizeBytes: processed.originalSizeBytes,
          processedSizeBytes: processed.data.byteLength,
        });
        await tx.update(storesTable).set({ logoUrl: url }).where(eq(storesTable.id, store.id));
      });
    } catch (error) {
      await deleteObject(objectKey).catch((cleanupError) => {
        logger.warn({ storeId: store.id, err: cleanupError }, "Could not clean up an unlinked vendor logo");
      });
      throw error;
    }
    if (previousLogoId) {
      await deleteUnusedPhotos(store.id, { only: [previousLogoId] });
    }
    res.json({ url });
  }),
);

router.get("/photos/:id", async (req, res): Promise<void> => {
  const id = String(req.params.id);
  const [photo] = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
    ? await db.select().from(productPhotosTable).where(eq(productPhotosTable.id, id))
    : [];
  if (!photo) {
    res.status(404).json({ error: "Photo not found" });
    return;
  }
  let data: Buffer;
  try {
    data = photo.objectKey ? await getObject(photo.objectKey) : photo.data ?? Buffer.alloc(0);
  } catch (error) {
    logger.warn({ photoId: id, err: error }, "Product image read failed");
    res.status(503).json({ error: "Photo storage is not available" });
    return;
  }
  if (!data.byteLength) {
    res.status(503).json({ error: "Photo content is not available" });
    return;
  }
  res.set({
    "Content-Type": photo.contentType,
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  }).send(data);
});

// ---- Dishes ----

async function ownProduct(storeId: number, id: number) {
  const [product] = await db.select().from(productsTable)
    .where(and(eq(productsTable.id, id), eq(productsTable.storeId, storeId)));
  if (!product) throw new Refusal(404, "Dish not found");
  return product;
}

const photosOf = (p: { imageUrl: string | null; galleryUrls: string[] }) =>
  [p.imageUrl, ...p.galleryUrls].filter((u): u is string => !!u);

async function saveProduct(store: Store, input: ProductInput, existing?: typeof productsTable.$inferSelect) {
  const { modifierGroupIds, ...fields } = input;
  if (fields.promoPriceCents !== null && fields.promoPriceCents >= fields.basePriceCents) {
    throw new Refusal(400, "The promotional price must be lower than the base price");
  }

  const [category] = await db.select({ id: categoriesTable.id }).from(categoriesTable)
    .where(and(eq(categoriesTable.id, fields.categoryId), visibleCategories(store.id)));
  if (!category) throw new Refusal(400, "Choose a category from your list");

  const groupIds = [...new Set(modifierGroupIds)];
  if (groupIds.length) {
    const owned = await db.select({ id: modifierGroupsTable.id }).from(modifierGroupsTable)
      .where(and(eq(modifierGroupsTable.storeId, store.id), inArray(modifierGroupsTable.id, groupIds)));
    if (owned.length !== groupIds.length) throw new Refusal(400, "Choose option groups from your list");
  }

  // A photo must already be on this dish or be an upload belonging to this store.
  const before = existing ? photosOf(existing) : [];
  const added = [...new Set(photosOf(fields).filter((u) => !before.includes(u)))];
  if (added.length) {
    const ids = added.map((u) => photoId(u));
    const valid = ids.every((id) => id && /^[0-9a-f-]{36}$/.test(id));
    const owned = valid
      ? await db.select({ id: productPhotosTable.id }).from(productPhotosTable)
        .where(and(eq(productPhotosTable.storeId, store.id), inArray(productPhotosTable.id, ids as string[])))
      : [];
    if (owned.length !== added.length) throw new Refusal(400, "Upload the photo again");
  }

  const values = {
    ...fields,
    name: required(fields.name, "A name"),
    description: required(fields.description, "A description"),
    portionInfo: fields.portionInfo?.trim() || null,
    ingredients: cleanList(fields.ingredients),
    allergens: cleanList(fields.allergens),
    dietary: cleanList(fields.dietary),
  };
  await db.transaction(async (tx) => {
    const [row] = existing
      ? await tx.update(productsTable).set(values)
        .where(and(eq(productsTable.id, existing.id), eq(productsTable.storeId, store.id))).returning()
      : await tx.insert(productsTable).values({ ...values, storeId: store.id }).returning();
    if (!row) throw new Refusal(404, "Dish not found");
    await tx.delete(productModifierGroupsTable).where(eq(productModifierGroupsTable.productId, row.id));
    if (groupIds.length) {
      await tx.insert(productModifierGroupsTable)
        .values(groupIds.map((groupId, sortOrder) => ({ productId: row.id, groupId, sortOrder })));
    }
  });
  const after = photosOf(fields);
  await deleteUnusedPhotos(store.id, {
    only: before.filter((u) => !after.includes(u)).map(photoId).filter((id): id is string => !!id),
  });
}

router.post("/vendor/products", requireUser, change(async (store, req) => {
  await saveProduct(store, parse(CreateVendorProductBody, req.body));
}));

router.put("/vendor/products/:id", requireUser, change(async (store, req) => {
  const existing = await ownProduct(store.id, idParam(req));
  await saveProduct(store, parse(UpdateVendorProductBody, req.body), existing);
}));

router.delete("/vendor/products/:id", requireUser, change(async (store, req) => {
  const product = await ownProduct(store.id, idParam(req));
  await db.delete(productsTable).where(eq(productsTable.id, product.id));
  await deleteUnusedPhotos(store.id, { only: photosOf(product).map(photoId).filter((id): id is string => !!id) });
}));

router.put("/vendor/products/:id/availability", requireUser, change(async (store, req) => {
  const product = await ownProduct(store.id, idParam(req));
  const { isAvailable } = parse(SetVendorProductAvailabilityBody, req.body);
  await db.update(productsTable).set({ isAvailable }).where(eq(productsTable.id, product.id));
}));

router.put("/vendor/products/:id/stock", requireUser, change(async (store, req) => {
  const product = await ownProduct(store.id, idParam(req));
  const raw = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
  const stockQuantity = raw.stockQuantity === null
    ? null
    : typeof raw.stockQuantity === "number" && Number.isInteger(raw.stockQuantity)
      ? raw.stockQuantity
      : undefined;
  if (stockQuantity === undefined || (stockQuantity !== null && (stockQuantity < 0 || stockQuantity > 100000))) {
    throw new Refusal(400, "stockQuantity must be null or an integer from 0 to 100000");
  }
  await db.update(productsTable).set({ stockQuantity })
    .where(eq(productsTable.id, product.id));
}));

// ---- Option (modifier) groups ----

async function ownGroup(storeId: number, id: number) {
  const [group] = await db.select().from(modifierGroupsTable)
    .where(and(eq(modifierGroupsTable.id, id), eq(modifierGroupsTable.storeId, storeId)));
  if (!group) throw new Refusal(404, "Option group not found");
  return group;
}

async function saveGroup(store: Store, input: GroupInput, groupId?: number) {
  const { options, ...fields } = input;
  if (fields.minSelect > fields.maxSelect) throw new Refusal(400, "The minimum cannot be more than the maximum");
  if (fields.minSelect > options.length) throw new Refusal(400, "Add at least as many options as the minimum");
  if (options.filter((o) => o.isDefault).length > fields.maxSelect) {
    throw new Refusal(400, "There are more default options than the maximum allows");
  }
  const values = {
    ...fields, name: required(fields.name, "A group name"), description: fields.description?.trim() || null,
  };
  const rows = options.map(({ id, ...o }, sortOrder) => ({ id, ...o, name: required(o.name, "Every option name"), sortOrder }));

  await db.transaction(async (tx) => {
    const [group] = groupId
      ? await tx.update(modifierGroupsTable).set(values).where(eq(modifierGroupsTable.id, groupId)).returning()
      : await tx.insert(modifierGroupsTable).values({ ...values, storeId: store.id }).returning();
    const current = await tx.select({ id: modifierOptionsTable.id }).from(modifierOptionsTable)
      .where(eq(modifierOptionsTable.groupId, group!.id));
    const unknown = new Set(current.map((o) => o.id));
    // Existing options keep their ids; each may appear only once.
    for (const { id, ...row } of rows) {
      if (id === undefined) {
        await tx.insert(modifierOptionsTable).values({ ...row, groupId: group!.id });
      } else {
        if (!unknown.delete(id)) throw new Refusal(400, "That option is not part of this group");
        await tx.update(modifierOptionsTable).set(row).where(eq(modifierOptionsTable.id, id));
      }
    }
    if (unknown.size) await tx.delete(modifierOptionsTable).where(inArray(modifierOptionsTable.id, [...unknown]));
  });
}

router.post("/vendor/modifier-groups", requireUser, change(async (store, req) => {
  await saveGroup(store, parse(CreateVendorModifierGroupBody, req.body));
}));

router.put("/vendor/modifier-groups/:id", requireUser, change(async (store, req) => {
  const group = await ownGroup(store.id, idParam(req));
  await saveGroup(store, parse(UpdateVendorModifierGroupBody, req.body), group.id);
}));

router.delete("/vendor/modifier-groups/:id", requireUser, change(async (store, req) => {
  const group = await ownGroup(store.id, idParam(req));
  await db.delete(modifierGroupsTable).where(eq(modifierGroupsTable.id, group.id));
}));

router.put("/vendor/modifier-options/:id/availability", requireUser, change(async (store, req) => {
  const id = idParam(req);
  const { isAvailable } = parse(SetVendorOptionAvailabilityBody, req.body);
  const [found] = await db.select({ id: modifierOptionsTable.id }).from(modifierOptionsTable)
    .innerJoin(modifierGroupsTable, eq(modifierOptionsTable.groupId, modifierGroupsTable.id))
    .where(and(eq(modifierOptionsTable.id, id), eq(modifierGroupsTable.storeId, store.id)));
  if (!found) throw new Refusal(404, "Option not found");
  await db.update(modifierOptionsTable).set({ isAvailable }).where(eq(modifierOptionsTable.id, id));
}));

export default router;
