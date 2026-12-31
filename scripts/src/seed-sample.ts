// Demonstration data for development. Every store is flagged isSample so the
// site labels it as not being a real business. Safe to run repeatedly.
import {
  categoriesTable, db, modifierGroupsTable, modifierOptionsTable, pool, productModifierGroupsTable,
  productsTable, storesTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";

const img = (n: string) => `/images/${n}.jpg`;

await db.transaction(async (tx) => {
  if ((await tx.select().from(storesTable).where(eq(storesTable.isSample, true))).length) return;

  const cat = async (name: string, slug: string, sortOrder: number, parentId?: number) =>
    (await tx.insert(categoriesTable).values({ name, slug, sortOrder, parentId }).returning())[0]!.id;
  const fast = await cat("Fast Food", "fast-food", 1);
  const burgers = await cat("Burgers", "burgers", 2);
  const traditional = await cat("Traditional Food", "traditional", 3);
  const pap = await cat("Pap", "pap", 1, traditional);
  const mogodu = await cat("Mogodu", "mogodu", 2, traditional);
  const grilled = await cat("Grilled Food", "grilled", 4);
  const healthy = await cat("Bowls and Wraps", "bowls-wraps", 5);
  const dessert = await cat("Desserts", "desserts", 6);

  const store = async (v: Omit<typeof storesTable.$inferInsert, "status" | "isSample">) =>
    (await tx.insert(storesTable).values({ ...v, status: "approved", isSample: true }).returning())[0]!.id;
  const grill = await store({
    slug: "corner-grill", name: "Corner Grill", businessType: "Grill and fast food", area: "Braamfontein, Johannesburg",
    description: "Kotas, burgers and wings straight off the flame grill.", coverUrl: img("cover-corner-grill"),
    opensAt: "09:00", closesAt: "22:00", prepMinutes: 15, offersDelivery: true, deliveryFeeCents: 1000, featured: true,
  });
  const thandi = await store({
    slug: "mama-thandi-kitchen", name: "Mama Thandi Kitchen", businessType: "Home-style kitchen", area: "Hatfield, Pretoria",
    description: "Slow-cooked South African plates, made the way they are at home.", coverUrl: img("cover-mama-thandi"),
    opensAt: "10:00", closesAt: "19:00", prepMinutes: 20, featured: true,
  });
  const quad = await store({
    slug: "quad-bistro", name: "Quad Bistro", businessType: "Cafe", area: "Rondebosch, Cape Town",
    description: "Fresh wraps and bowls for the gap between lectures.", coverUrl: img("cover-quad-bistro"),
    opensAt: "07:30", closesAt: "17:00", prepMinutes: 10, offersDelivery: true, deliveryFeeCents: 800, featured: true,
  });

  type Opt = [name: string, cents: number, isDefault?: boolean];
  const group = async (storeId: number, name: string, minSelect: number, maxSelect: number, options: Opt[]) => {
    const [g] = await tx.insert(modifierGroupsTable).values({ storeId, name, minSelect, maxSelect }).returning();
    await tx.insert(modifierOptionsTable).values(options.map(([n, priceDeltaCents, isDefault], sortOrder) =>
      ({ groupId: g!.id, name: n, priceDeltaCents, isDefault: !!isDefault, sortOrder })));
    return g!.id;
  };
  const drink = await group(grill, "Choose your drink", 1, 1, [["Cola", 0, true], ["Orange", 0], ["Lemon-lime", 0], ["Ginger beer", 0]]);
  const extras = await group(grill, "Add extras", 0, 4, [["Extra cheddar", 600], ["Russian sausage", 1200], ["Spicy atchar", 400], ["Fried egg", 600]]);
  const size = await group(grill, "Choose your size", 1, 1, [["Regular", 0, true], ["Large", 1500]]);
  const sauces = await group(grill, "Sauces", 0, 2, [["BBQ", 0], ["Peri-peri", 0], ["Garlic", 0]]);
  const thandiSide = await group(thandi, "Choose your side", 1, 1, [["Chakalaka", 0, true], ["Morogo", 500], ["Coleslaw", 500]]);
  const thandiPortion = await group(thandi, "Portion size", 1, 1, [["Regular", 0, true], ["Large", 1500]]);
  const protein = await group(quad, "Choose your filling", 1, 1, [["Grilled chicken", 0, true], ["Falafel", 0], ["Halloumi", 800]]);
  const quadExtras = await group(quad, "Toppings", 0, 3, [["Avocado", 1200], ["Feta", 800], ["Jalapeños", 500]]);

  const product = async (p: Omit<typeof productsTable.$inferInsert, "isPublished">, groups: number[] = []) => {
    const [row] = await tx.insert(productsTable).values({ ...p, isPublished: true }).returning();
    if (groups.length) {
      await tx.insert(productModifierGroupsTable).values(groups.map((groupId, sortOrder) => ({ productId: row!.id, groupId, sortOrder })));
    }
  };
  await product({ storeId: grill, categoryId: fast, name: "Quarter Kota, Chips and 330ml Drink", imageUrl: img("kota"), basePriceCents: 4800, prepMinutes: 12, featured: true,
    description: "Quarter loaf stuffed with golden chips, polony, melted cheddar and mild atchar, with a cold drink.",
    ingredients: ["White bread", "Potato chips", "Polony", "Cheddar", "Atchar"], allergens: ["Gluten", "Dairy"], portionInfo: "Serves 1" }, [drink, extras]);
  await product({ storeId: grill, categoryId: burgers, name: "Flame-Grilled Beef Burger", imageUrl: img("beef-burger"), basePriceCents: 6500, prepMinutes: 15, featured: true,
    description: "Beef patty, cheddar, lettuce and tomato on a sesame bun.",
    ingredients: ["Beef", "Sesame bun", "Cheddar", "Lettuce", "Tomato"], allergens: ["Gluten", "Dairy", "Sesame"], portionInfo: "Single patty" }, [size, extras, sauces]);
  await product({ storeId: grill, categoryId: grilled, name: "Wings and Chips Box", imageUrl: img("wings"), basePriceCents: 5900, promoPriceCents: 4900, prepMinutes: 15,
    description: "Crispy glazed wings with a generous serving of chips.", ingredients: ["Chicken wings", "Potato chips", "Glaze"], allergens: ["Soy"], portionInfo: "6 wings" }, [sauces]);
  await product({ storeId: thandi, categoryId: pap, name: "Pap and Beef Stew Plate", imageUrl: img("pap-stew"), basePriceCents: 5500, prepMinutes: 15, featured: true,
    description: "Soft pap with slow-cooked beef stew and your choice of side.", ingredients: ["Maize meal", "Beef", "Onion", "Carrot", "Tomato"] }, [thandiPortion, thandiSide]);
  await product({ storeId: thandi, categoryId: mogodu, name: "Mogodu and Pap", imageUrl: img("mogodu"), basePriceCents: 6000, prepMinutes: 20,
    description: "Tender tripe in a rich gravy, served with pap.", ingredients: ["Tripe", "Maize meal", "Onion", "Spices"] }, [thandiPortion]);
  await product({ storeId: thandi, categoryId: dessert, name: "Malva Pudding", imageUrl: img("malva"), basePriceCents: 3000, prepMinutes: 5,
    description: "Warm sponge soaked in syrup, with custard.", ingredients: ["Flour", "Egg", "Apricot jam", "Cream", "Custard"], allergens: ["Gluten", "Egg", "Dairy"], dietary: ["Vegetarian"] });
  await product({ storeId: quad, categoryId: healthy, name: "Peri-Peri Wrap", imageUrl: img("chicken-wrap"), basePriceCents: 4500, prepMinutes: 10, featured: true,
    description: "Toasted wrap with crisp greens and peri-peri dressing.", ingredients: ["Tortilla", "Lettuce", "Tomato", "Peri-peri dressing"], allergens: ["Gluten"] }, [protein, quadExtras]);
  await product({ storeId: quad, categoryId: healthy, name: "Roast Veg Grain Bowl", imageUrl: img("veg-bowl"), basePriceCents: 6200, promoPriceCents: 5500, prepMinutes: 10,
    description: "Chickpeas, roasted vegetables, grains and avocado with lemon dressing.", ingredients: ["Chickpeas", "Sorghum", "Butternut", "Peppers", "Avocado"], dietary: ["Vegan", "Vegetarian"] });
});

console.log("Sample data ready");
await pool.end();
