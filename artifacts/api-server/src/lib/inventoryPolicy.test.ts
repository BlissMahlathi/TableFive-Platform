import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateInventoryDemand,
  InventoryReservationError,
  reserveCartInventory,
  shouldRestoreRefundStock,
  shouldRestoreStock,
  type InventoryProduct,
  type InventoryReservationAdapter,
} from "./inventoryPolicy";

class Mutex {
  private tail: Promise<void> = Promise.resolve();

  async acquire(): Promise<() => void> {
    let release = () => {};
    const turn = new Promise<void>((resolve) => { release = resolve; });
    const previous = this.tail;
    this.tail = previous.then(() => turn);
    await previous;
    return release;
  }
}

class MockInventoryDatabase {
  private readonly products = new Map<number, InventoryProduct>();
  private readonly locks = new Map<number, Mutex>();

  constructor(products: InventoryProduct[]) {
    for (const product of products) this.products.set(product.id, { ...product });
  }

  getProduct(productId: number): InventoryProduct | undefined {
    const product = this.products.get(productId);
    return product ? { ...product } : undefined;
  }

  async transaction<T>(work: (adapter: InventoryReservationAdapter) => Promise<T>): Promise<T> {
    const staged = new Map<number, InventoryProduct>();
    const releases: Array<() => void> = [];
    const held = new Set<number>();
    const adapter: InventoryReservationAdapter = {
      lockProduct: async (productId) => {
        if (!held.has(productId)) {
          const lock = this.locks.get(productId) ?? new Mutex();
          this.locks.set(productId, lock);
          releases.push(await lock.acquire());
          held.add(productId);
        }
        const product = staged.get(productId) ?? this.products.get(productId);
        return product ? { ...product } : null;
      },
      decrementIfAvailable: async (productId, quantity) => {
        const product = staged.get(productId) ?? this.products.get(productId);
        if (!product || product.stockQuantity === null || product.stockQuantity < quantity) return false;
        staged.set(productId, { ...product, stockQuantity: product.stockQuantity - quantity });
        return true;
      },
    };
    try {
      const result = await work(adapter);
      for (const [productId, product] of staged) this.products.set(productId, product);
      return result;
    } finally {
      for (const release of releases.reverse()) release();
    }
  }
}

test("aggregates duplicate cart lines by product and decrements the combined quantity once", async () => {
  assert.deepEqual(aggregateInventoryDemand([
    { productId: 7, quantity: 2 },
    { productId: 3, quantity: 1 },
    { productId: 7, quantity: 3 },
  ]), [
    { productId: 3, quantity: 1 },
    { productId: 7, quantity: 5 },
  ]);

  const db = new MockInventoryDatabase([{ id: 7, name: "Kota", stockQuantity: 8 }]);
  await db.transaction((adapter) => reserveCartInventory([
    { productId: 7, quantity: 2 },
    { productId: 7, quantity: 3 },
  ], adapter));
  assert.equal(db.getProduct(7)?.stockQuantity, 3);
});

test("rejects aggregate demand above available stock without making inventory negative", async () => {
  const db = new MockInventoryDatabase([{ id: 7, name: "Kota", stockQuantity: 4 }]);
  await assert.rejects(db.transaction((adapter) => reserveCartInventory([
    { productId: 7, quantity: 2 },
    { productId: 7, quantity: 3 },
  ], adapter)), InventoryReservationError);
  assert.equal(db.getProduct(7)?.stockQuantity, 4);
});

test("competing checkouts serialize on the final item and only one succeeds", async () => {
  const db = new MockInventoryDatabase([{ id: 7, name: "Last pie", stockQuantity: 1 }]);
  const checkout = () => db.transaction((adapter) => reserveCartInventory([
    { productId: 7, quantity: 1 },
  ], adapter));

  const outcomes = await Promise.allSettled([checkout(), checkout()]);
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter((result) => result.status === "rejected").length, 1);
  assert.equal(db.getProduct(7)?.stockQuantity, 0);
});

test("rolls back earlier product reservations when any checkout item is unavailable", async () => {
  const db = new MockInventoryDatabase([
    { id: 4, name: "Stew", stockQuantity: 5 },
    { id: 9, name: "Bread", stockQuantity: 1 },
  ]);
  await assert.rejects(db.transaction((adapter) => reserveCartInventory([
    { productId: 4, quantity: 2 },
    { productId: 9, quantity: 2 },
  ], adapter)), InventoryReservationError);
  assert.equal(db.getProduct(4)?.stockQuantity, 5);
  assert.equal(db.getProduct(9)?.stockQuantity, 1);
});

test("leaves untracked stock unlimited and unchanged", async () => {
  const db = new MockInventoryDatabase([{ id: 2, name: "Daily special", stockQuantity: null }]);
  await db.transaction((adapter) => reserveCartInventory([
    { productId: 2, quantity: 100 },
  ], adapter));
  assert.equal(db.getProduct(2)?.stockQuantity, null);
});

test("vendor cancellation restores stock once from a non-terminal state", () => {
  assert.equal(shouldRestoreStock("accepted", "vendor_cancellation"), true);
  assert.equal(shouldRestoreStock("cancelled", "vendor_cancellation"), false);
});

test("payment failure restores only until the order becomes cancelled", () => {
  assert.equal(shouldRestoreStock("pending_payment", "payment_failure"), true);
  assert.equal(shouldRestoreStock("cancelled", "payment_failure"), false);
});

test("refund stock restoration excludes cancelled, refunded and fulfilled orders", () => {
  for (const status of ["delivered", "completed", "cancelled", "refunded"]) {
    assert.equal(shouldRestoreStock(status, "refund"), false);
    assert.equal(shouldRestoreRefundStock({
      orderStatus: status,
      refundResolution: { kind: "full" },
    }), false);
  }
  assert.equal(shouldRestoreStock("accepted", "refund"), true);
});

test("only full refund resolution restores refund stock", () => {
  assert.equal(shouldRestoreRefundStock({
    orderStatus: "accepted",
    refundResolution: { kind: "full" },
  }), true);
  assert.equal(shouldRestoreRefundStock({
    orderStatus: "accepted",
    refundResolution: { kind: "partial", itemQuantities: { 7: 1 } },
  }), false);
  assert.equal(shouldRestoreRefundStock({
    orderStatus: "accepted",
    refundResolution: { kind: "ambiguous" },
  }), false);
});

test("delayed terminal transitions cannot claim stock restoration twice", () => {
  let status = "accepted";
  let restorations = 0;
  if (shouldRestoreStock(status, "vendor_cancellation")) {
    restorations += 1;
    status = "cancelled";
  }
  assert.equal(shouldRestoreStock(status, "vendor_cancellation"), false);
  assert.equal(restorations, 1);
});

test("duplicate full refund webhook is distinguished by refunded status", () => {
  assert.equal(shouldRestoreRefundStock({
    orderStatus: "preparing",
    refundResolution: { kind: "full" },
  }), true);
  assert.equal(shouldRestoreRefundStock({
    orderStatus: "refunded",
    refundResolution: { kind: "full" },
  }), false);
});
