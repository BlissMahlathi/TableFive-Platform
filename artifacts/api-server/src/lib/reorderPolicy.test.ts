import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeReorderQuantity,
  normalizeReorderInstructions,
  reorderConfigurationKey,
  reorderLineAvailable,
  resolveHistoricalModifier,
} from "./reorderPolicy";

test("same product with different modifiers remains distinct", () => {
  const mild = reorderConfigurationKey({
    productId: 12,
    instructions: null,
    modifiers: [{ groupId: 2, optionId: 7 }],
  });
  const hot = reorderConfigurationKey({
    productId: 12,
    instructions: null,
    modifiers: [{ groupId: 2, optionId: 8 }],
  });
  assert.notEqual(mild, hot);
});

test("same product with different instructions remains distinct", () => {
  const noPepper = reorderConfigurationKey({
    productId: 12,
    instructions: "No pepper",
    modifiers: [],
  });
  const extraPepper = reorderConfigurationKey({
    productId: 12,
    instructions: "Extra pepper",
    modifiers: [],
  });
  assert.notEqual(noPepper, extraPepper);
});

test("identical configurations merge by exact configuration key", () => {
  const first = reorderConfigurationKey({
    productId: 12,
    instructions: "  No   pepper ",
    modifiers: [{ groupId: 2, optionId: 8 }, { groupId: 1, optionId: 4 }],
  });
  const second = reorderConfigurationKey({
    productId: 12,
    instructions: "No pepper",
    modifiers: [{ groupId: 1, optionId: 4 }, { groupId: 2, optionId: 8 }],
  });
  assert.equal(first, second);
});

test("reorder quantities remain within the 20-item cart limit", () => {
  assert.equal(mergeReorderQuantity(4, 3), 7);
  assert.equal(mergeReorderQuantity(18, 10), 20);
  assert.equal(normalizeReorderInstructions("   "), null);
});

test("unavailable historical products and insufficient stock are rejected", () => {
  assert.equal(reorderLineAvailable({
    isPublished: false,
    isAvailable: true,
    canSell: true,
    stockQuantity: null,
    requestedQuantity: 2,
  }), false);
  assert.equal(reorderLineAvailable({
    isPublished: true,
    isAvailable: false,
    canSell: true,
    stockQuantity: null,
    requestedQuantity: 2,
  }), false);
  assert.equal(reorderLineAvailable({
    isPublished: true,
    isAvailable: true,
    canSell: true,
    stockQuantity: 1,
    requestedQuantity: 2,
  }), false);
});

test("modifier group belonging to another product is not resolved", () => {
  const resolved = resolveHistoricalModifier({
    groupName: "Spice level",
    optionName: "Hot",
    assignedGroups: [], // Exact-product assignment intentionally excludes the vendor group.
  });
  assert.equal(resolved, null);
});

test("historical modifier resolves only when exactly one assigned option matches", () => {
  const resolved = resolveHistoricalModifier({
    groupName: "Spice level",
    optionName: "Hot",
    assignedGroups: [{
      id: 3,
      name: "Spice level",
      isActive: true,
      options: [{ id: 9, name: "Hot", isAvailable: true }],
    }],
  });
  assert.deepEqual(resolved, { groupId: 3, optionId: 9 });
});
