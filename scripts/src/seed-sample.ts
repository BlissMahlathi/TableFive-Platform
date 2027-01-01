// Development demonstration data. Every store is flagged isSample and has no
// owner user, so seeding never creates or modifies a Clerk user or vendor account.
import { and, eq, sql } from "drizzle-orm";
import {
  categoriesTable, db, modifierGroupsTable, modifierOptionsTable, pool,
  productModifierGroupsTable, productsTable, storesTable,
} from "@workspace/db";
import { seedCategories, seedProducts, seedVendors, validateSeedData } from "./seed-data";

// Serialize seed runs in PostgreSQL because products, groups and options do not
// have unique constraints for their natural keys.
const SEED_ADVISORY_LOCK = 553305119;

async function runSeed(): Promise<void> {
  validateSeedData();

  const summary = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${SEED_ADVISORY_LOCK})`);

    const categoryIds = new Map<string, number>();
    for (const category of seedCategories) {
      const existing = (await tx.select({
        id: categoriesTable.id,
        storeId: categoriesTable.storeId,
      }).from(categoriesTable).where(eq(categoriesTable.slug, category.slug)).limit(1))[0];

      if (existing) {
        if (existing.storeId === null) {
          categoryIds.set(category.slug, existing.id);
        } else {
          console.warn(`Skipping category ${category.slug}: the slug belongs to a store-specific category`);
        }
        continue;
      }

      const inserted = await tx.insert(categoriesTable).values({
        storeId: null,
        parentId: null,
        name: category.name,
        slug: category.slug,
        sortOrder: category.sortOrder,
        isActive: true,
      }).onConflictDoNothing().returning({
        id: categoriesTable.id,
        storeId: categoriesTable.storeId,
      });
      const row = inserted[0] ?? (await tx.select({
        id: categoriesTable.id,
        storeId: categoriesTable.storeId,
      }).from(categoriesTable).where(eq(categoriesTable.slug, category.slug)).limit(1))[0];

      if (!row) throw new Error(`Could not resolve category ${category.slug}`);
      if (row.storeId === null) {
        categoryIds.set(category.slug, row.id);
      } else {
        console.warn(`Skipping category ${category.slug}: the slug belongs to a store-specific category`);
      }
    }

    const storeIds = new Map<string, number>();
    for (const vendor of seedVendors) {
      let store = (await tx.select().from(storesTable).where(eq(storesTable.slug, vendor.slug)).limit(1))[0];
      if (!store) {
        const inserted = await tx.insert(storesTable).values({
          ownerUserId: null,
          slug: vendor.slug,
          name: vendor.name,
          description: vendor.description,
          businessType: vendor.businessType,
          area: vendor.area,
          // Null image fields are intentional until real R2 uploads are available.
          logoUrl: null,
          coverUrl: null,
          opensAt: vendor.opensAt,
          closesAt: vendor.closesAt,
          prepMinutes: vendor.prepMinutes,
          offersDelivery: vendor.offersDelivery,
          offersCollection: true,
          deliveryFeeCents: vendor.deliveryFeeCents,
          status: "approved",
          featured: vendor.featured ?? false,
          isSample: true,
        }).onConflictDoNothing().returning();
        store = inserted[0] ?? (await tx.select().from(storesTable)
          .where(eq(storesTable.slug, vendor.slug)).limit(1))[0];
      }

      if (!store) throw new Error(`Could not resolve store ${vendor.slug}`);
      // A pre-existing non-sample or owned store is a real vendor, not seed data.
      if (!store.isSample || store.ownerUserId !== null || store.status !== "approved") {
        console.warn(`Skipping vendor ${vendor.slug}: an existing non-sample, owned, or unapproved store uses this slug`);
        continue;
      }
      storeIds.set(vendor.key, store.id);
    }

    const groupIds = new Map<string, number>();
    for (const vendor of seedVendors) {
      const storeId = storeIds.get(vendor.key);
      if (storeId === undefined) continue;

      for (const group of vendor.modifierGroups) {
        const groupKey = `${vendor.key}:${group.key}`;
        let existing = (await tx.select().from(modifierGroupsTable).where(and(
          eq(modifierGroupsTable.storeId, storeId),
          eq(modifierGroupsTable.name, group.name),
        )).limit(1))[0];

        if (!existing) {
          const inserted = await tx.insert(modifierGroupsTable).values({
            storeId,
            name: group.name,
            description: group.description,
            minSelect: group.minSelect,
            maxSelect: group.maxSelect,
            isActive: true,
          }).returning();
          existing = inserted[0];
        }
        if (!existing) throw new Error(`Could not resolve modifier group ${groupKey}`);
        groupIds.set(groupKey, existing.id);

        for (const [sortOrder, option] of group.options.entries()) {
          const existingOption = (await tx.select({
            id: modifierOptionsTable.id,
          }).from(modifierOptionsTable).where(and(
            eq(modifierOptionsTable.groupId, existing.id),
            eq(modifierOptionsTable.name, option.name),
          )).limit(1))[0];
          if (existingOption) continue;

          await tx.insert(modifierOptionsTable).values({
            groupId: existing.id,
            name: option.name,
            priceDeltaCents: option.priceDeltaCents,
            isDefault: option.isDefault ?? false,
            isAvailable: option.isAvailable ?? true,
            sortOrder,
          });
        }
      }
    }

    const productIds = new Map<string, number>();
    let productModifierLinks = 0;
    for (const vendor of seedVendors) {
      const storeId = storeIds.get(vendor.key);
      if (storeId === undefined) continue;

      for (const product of seedProducts.filter((item) => item.vendorKey === vendor.key)) {
        const categoryId = categoryIds.get(product.categorySlug);
        if (categoryId === undefined) {
          console.warn(`Skipping product ${product.key}: category ${product.categorySlug} is unavailable`);
          continue;
        }

        let existing = (await tx.select().from(productsTable).where(and(
          eq(productsTable.storeId, storeId),
          eq(productsTable.name, product.name),
        )).limit(1))[0];
        if (!existing) {
          const inserted = await tx.insert(productsTable).values({
            storeId,
            categoryId,
            name: product.name,
            description: product.description,
            // Do not create fake photos or object keys. Real R2 uploads can be
            // attached later through product_photos and these existing fields.
            imageUrl: null,
            galleryUrls: [],
            basePriceCents: product.basePriceCents,
            promoPriceCents: product.promoPriceCents ?? null,
            isAvailable: product.isAvailable ?? true,
            stockQuantity: product.stockQuantity ?? null,
            isPublished: true,
            featured: product.featured ?? false,
            prepMinutes: product.prepMinutes,
            ingredients: product.ingredients,
            allergens: product.allergens ?? [],
            dietary: product.dietary ?? [],
            portionInfo: product.portionInfo ?? null,
          }).returning();
          existing = inserted[0];
        }
        if (!existing) throw new Error(`Could not resolve product ${product.key}`);
        if (existing.categoryId !== categoryId) {
          console.warn(`Skipping product ${product.key}: an existing product with the same store and name has a different category`);
          continue;
        }

        productIds.set(product.key, existing.id);
        for (const [sortOrder, groupKey] of product.modifierGroupKeys.entries()) {
          const linkedGroupId = groupIds.get(`${vendor.key}:${groupKey}`);
          if (linkedGroupId === undefined) throw new Error(`Missing linked group ${groupKey} for product ${product.key}`);
          const inserted = await tx.insert(productModifierGroupsTable).values({
            productId: existing.id,
            groupId: linkedGroupId,
            sortOrder,
          }).onConflictDoNothing().returning();
          productModifierLinks += inserted.length;
        }
      }
    }

    return {
      vendors: storeIds.size,
      categories: categoryIds.size,
      products: productIds.size,
      modifierGroups: groupIds.size,
      modifierOptions: seedVendors.reduce((total, vendor) => total + vendor.modifierGroups.reduce(
        (vendorTotal, group) => vendorTotal + group.options.length, 0,
      ), 0),
      productModifierLinks,
    };
  });

  console.log(
    `Development seed complete: ${summary.vendors} vendors, ${summary.categories} categories, ` +
    `${summary.products} products, ${summary.modifierGroups} modifier groups, ` +
    `${summary.modifierOptions} modifier options, ${summary.productModifierLinks} new product-modifier links`,
  );
}

try {
  await runSeed();
} catch (error) {
  console.error("Development seed failed; the transaction was rolled back", error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
