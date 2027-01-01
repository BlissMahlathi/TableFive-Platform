import assert from "node:assert/strict";
import test from "node:test";
import {
  groupCartByVendor,
  normalizeInstructions,
  validateModifierSelections,
  type CartItemDTO,
  type CartModifierGroupRule,
} from "./cartPolicy";

const sampleGroups: CartModifierGroupRule[] = [
  {
    id: 1,
    name: "Size",
    minSelect: 1,
    maxSelect: 1,
    isActive: true,
    options: [
      { id: 11, name: "Regular", priceDeltaCents: 0, isAvailable: true },
      { id: 12, name: "Large", priceDeltaCents: 1500, isAvailable: true },
    ],
  },
  {
    id: 2,
    name: "Toppings",
    minSelect: 0,
    maxSelect: 2,
    isActive: true,
    options: [
      { id: 21, name: "Cheese", priceDeltaCents: 800, isAvailable: true },
      { id: 22, name: "Bacon", priceDeltaCents: 1200, isAvailable: true },
      { id: 23, name: "Avocado", priceDeltaCents: 1000, isAvailable: false },
    ],
  },
];

test("validates required and optional modifier selections and sums deltas", () => {
  const result = validateModifierSelections(sampleGroups, [12, 21, 22]);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.extrasCents, 3500);
    assert.deepEqual(result.selected.map((m) => m.optionId), [12, 21, 22]);
  }
});

test("rejects missing required modifier group selection", () => {
  const result = validateModifierSelections(sampleGroups, [21]);
  assert.equal(result.ok, false);
});

test("rejects unavailable or unknown modifier options and over-selection", () => {
  assert.equal(validateModifierSelections(sampleGroups, [11, 23]).ok, false);
  assert.equal(validateModifierSelections(sampleGroups, [11, 999]).ok, false);
  assert.equal(validateModifierSelections(sampleGroups, [11, 12]).ok, false);
});

test("normalizes special instructions", () => {
  assert.equal(normalizeInstructions("  extra crispy  "), "extra crispy");
  assert.equal(normalizeInstructions("   "), null);
  assert.equal(normalizeInstructions("x".repeat(600))?.length, 500);
});

test("groups cart items cleanly by vendor", () => {
  const makeItem = (id: number, storeId: number, storeName: string, lineTotalCents: number, quantity: number): CartItemDTO => ({
    id,
    storeId,
    storeName,
    storeSlug: storeName.toLowerCase(),
    offersDelivery: true,
    offersCollection: true,
    deliveryFeeCents: 2500,
    productId: id * 10,
    productName: `Dish ${id}`,
    imageUrl: null,
    unitPriceCents: lineTotalCents / quantity,
    extrasCents: 0,
    quantity,
    lineTotalCents,
    instructions: null,
    isAvailable: true,
    modifiers: [],
  });
  const grouped = groupCartByVendor([
    makeItem(1, 2, "Zulu", 5000, 1),
    makeItem(2, 1, "Alpha", 4000, 2),
    makeItem(3, 2, "Zulu", 3000, 1),
  ]);
  assert.equal(grouped.vendors.length, 2);
  assert.equal(grouped.vendors[0]!.storeName, "Alpha");
  assert.equal(grouped.vendors[1]!.subtotalCents, 8000);
  assert.equal(grouped.itemCount, 4);
  assert.equal(grouped.subtotalCents, 12000);
});
