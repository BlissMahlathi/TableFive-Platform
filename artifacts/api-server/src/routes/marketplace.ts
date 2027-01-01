import { Router, type IRouter } from "express";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  categoriesTable, db, modifierGroupsTable, modifierOptionsTable, productModifierGroupsTable, productsTable,
} from "@workspace/db";
import {
  GetMarketplaceHomeResponse, GetProductParams, GetProductResponse, GetVendorParams, GetVendorResponse,
  ListCategoriesResponse, ListProductsQueryParams, ListProductsResponse, ListVendorsQueryParams, ListVendorsResponse,
} from "@workspace/api-zod";
import { byMenuOrder, publicProducts, publicVendors } from "../lib/catalog";

const router: IRouter = Router();
const has = (haystack: string, needle: string) => haystack.toLowerCase().includes(needle);

router.get("/marketplace/home", async (_req, res): Promise<void> => {
  const [vendors, products] = await Promise.all([publicVendors(), publicProducts()]);
  res.json(GetMarketplaceHomeResponse.parse({
    featuredVendors: vendors.filter((v) => v.featured).slice(0, 6),
    featuredProducts: products.filter((p) => p.featured).slice(0, 8),
    specialOffers: products.filter((p) => p.promoPriceCents !== null).slice(0, 6),
    newVendors: vendors.slice(0, 4),
  }));
});

router.get("/categories", async (_req, res): Promise<void> => {
  const [categories, products] = await Promise.all([
    // Vendors' own menu categories only appear on their storefronts.
    db.select().from(categoriesTable).where(and(eq(categoriesTable.isActive, true), isNull(categoriesTable.storeId)))
      .orderBy(asc(categoriesTable.sortOrder), asc(categoriesTable.name)),
    publicProducts(),
  ]);
  res.json(ListCategoriesResponse.parse(categories.map((c) => ({
    ...c,
    productCount: products.filter((p) => p.categoryId === c.id || p.parentId === c.id).length,
  }))));
});

router.get("/vendors", async (req, res): Promise<void> => {
  const query = ListVendorsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Invalid search" });
    return;
  }
  const term = query.data.search?.trim().toLowerCase() ?? "";
  const vendors = await publicVendors();
  res.json(ListVendorsResponse.parse(vendors.filter((v) => has(`${v.name} ${v.description} ${v.businessType} ${v.area}`, term))));
});

router.get("/vendors/:slug", async (req, res): Promise<void> => {
  const { slug } = GetVendorParams.parse(req.params);
  const vendor = (await publicVendors()).find((v) => v.slug === slug);
  if (!vendor) {
    res.status(404).json({ error: "Vendor not found" });
    return;
  }
  const products = await publicProducts(eq(productsTable.storeId, vendor.id));
  res.json(GetVendorResponse.parse({ vendor, products: products.sort(byMenuOrder) }));
});

router.get("/products", async (req, res): Promise<void> => {
  const query = ListProductsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Invalid filters" });
    return;
  }
  const { search, category, dietary, maxPriceCents } = query.data;
  const term = search?.trim().toLowerCase() ?? "";
  const [products, categories] = await Promise.all([publicProducts(), db.select().from(categoriesTable)]);
  const wanted = categories.find((c) => c.slug === category);
  let filtered = products.filter((p) =>
    has(`${p.name} ${p.description} ${p.vendorName} ${p.categoryName} ${p.ingredients.join(" ")}`, term) &&
    (!category || (!!wanted && (p.categoryId === wanted.id || p.parentId === wanted.id))) &&
    (!dietary || p.dietary.some((d) => d.toLowerCase() === dietary.toLowerCase())) &&
    (maxPriceCents === undefined || (p.promoPriceCents ?? p.basePriceCents) <= maxPriceCents),
  );
  const sort = typeof req.query.sort === "string" ? req.query.sort : "featured";
  if (sort === "price_asc") filtered = filtered.sort((a, b) => (a.promoPriceCents ?? a.basePriceCents) - (b.promoPriceCents ?? b.basePriceCents));
  if (sort === "price_desc") filtered = filtered.sort((a, b) => (b.promoPriceCents ?? b.basePriceCents) - (a.promoPriceCents ?? a.basePriceCents));
  if (sort === "name") filtered = filtered.sort((a, b) => a.name.localeCompare(b.name));
  const rawPage = Number(req.query.page ?? 1);
  const rawPageSize = Number(req.query.pageSize ?? 24);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const pageSize = Number.isInteger(rawPageSize) && rawPageSize >= 1 && rawPageSize <= 100 ? rawPageSize : 24;
  const offset = (page - 1) * pageSize;
  res.json(ListProductsResponse.parse(filtered.slice(offset, offset + pageSize)));
});

router.get("/products/:id", async (req, res): Promise<void> => {
  const params = GetProductParams.safeParse(req.params);
  const [product] = params.success ? await publicProducts(eq(productsTable.id, params.data.id)) : [];
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  const links = await db.select({ group: modifierGroupsTable }).from(productModifierGroupsTable)
    .innerJoin(modifierGroupsTable, and(
      eq(productModifierGroupsTable.groupId, modifierGroupsTable.id),
      eq(modifierGroupsTable.storeId, product.storeId),
      eq(modifierGroupsTable.isActive, true),
    ))
    .where(eq(productModifierGroupsTable.productId, product.id))
    .orderBy(asc(productModifierGroupsTable.sortOrder));
  const options = links.length
    ? await db.select().from(modifierOptionsTable)
      .where(inArray(modifierOptionsTable.groupId, links.map((l) => l.group.id)))
      .orderBy(asc(modifierOptionsTable.sortOrder), asc(modifierOptionsTable.id))
    : [];
  res.json(GetProductResponse.parse({
    product,
    images: product.galleryUrls,
    ingredients: product.ingredients,
    allergens: product.allergens,
    portionInfo: product.portionInfo,
    modifierGroups: links.map(({ group }) => ({ ...group, options: options.filter((o) => o.groupId === group.id) })),
  }));
});

export default router;
