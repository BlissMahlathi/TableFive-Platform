import assert from "node:assert/strict";
import test from "node:test";
import {
  canManageDeliveryRules,
  distanceMeters,
  deliveryScheduleState,
  quoteDelivery,
  validateDeliveryRuleConfiguration,
  validateDeliveryWindows,
  type DeliveryRuleSettings,
  type DeliveryWindowRule,
} from "./deliveryRulePolicy";

const settings: DeliveryRuleSettings = {
  version: 2,
  timezone: "Africa/Johannesburg",
  collectionEnabled: true,
  deliveryEnabled: true,
  latitude: -25.746,
  longitude: 28.188,
  minimumOrderCents: 5000,
  baseDeliveryFeeCents: 1500,
  freeDeliveryThresholdCents: 15000,
  defaultRadiusMeters: 3000,
};

const mondayDayWindow: DeliveryWindowRule = {
  id: 10,
  dayOfWeek: 1,
  startLocalTime: "08:00",
  endLocalTime: "18:00",
  deliveryAllowed: true,
  radiusMeters: 3000,
  deliveryFeeOverrideCents: null,
};

test("delivery quotes use South African local time and current per-window fee", () => {
  const quote = quoteDelivery({
    settings,
    windows: [{ ...mondayDayWindow, deliveryFeeOverrideCents: 1200 }],
    customerLocation: { latitude: -25.75, longitude: 28.19 },
    subtotalCents: 8000,
    now: new Date("2025-06-02T08:00:00.000Z"), // Monday, 10:00 in Johannesburg.
  });
  assert.equal(quote.available, true);
  assert.equal(quote.deliveryFeeCents, 1200);
  assert.equal(quote.ruleVersion, 2);
  assert.equal(quote.windowId, 10);
  assert.equal(quote.activeWindowEndsAt, "2025-06-02T16:00:00.000Z");
});

test("free delivery threshold is based on vendor food subtotal", () => {
  const quote = quoteDelivery({
    settings,
    windows: [mondayDayWindow],
    customerLocation: { latitude: -25.75, longitude: 28.19 },
    subtotalCents: 15000,
    now: new Date("2025-06-02T08:00:00.000Z"),
  });
  assert.equal(quote.available, true);
  assert.equal(quote.deliveryFeeCents, 0);
});

test("quote blocks below-minimum and outside-radius deliveries", () => {
  const base = {
    settings: { ...settings, freeDeliveryThresholdCents: null },
    windows: [mondayDayWindow],
    now: new Date("2025-06-02T08:00:00.000Z"),
  };
  assert.equal(quoteDelivery({
    ...base,
    customerLocation: { latitude: -25.75, longitude: 28.19 },
    subtotalCents: 4999,
  }).status, "below_minimum");
  assert.equal(quoteDelivery({
    ...base,
    customerLocation: { latitude: -26.0, longitude: 28.19 },
    subtotalCents: 9000,
  }).status, "outside_radius");
});

test("cross-midnight windows remain active after midnight and end at the correct local day", () => {
  const overnight: DeliveryWindowRule = {
    ...mondayDayWindow,
    startLocalTime: "22:00",
    endLocalTime: "02:00",
  };
  const quote = quoteDelivery({
    settings,
    windows: [overnight],
    customerLocation: { latitude: -25.75, longitude: 28.19 },
    subtotalCents: 8000,
    now: new Date("2025-06-02T23:00:00.000Z"), // Tuesday, 01:00 in Johannesburg.
  });
  assert.equal(quote.available, true);
  assert.equal(quote.activeWindowEndsAt, "2025-06-03T00:00:00.000Z");
});

test("window boundaries are start-inclusive and end-exclusive, inheriting the store radius when unset", () => {
  const inheritingWindow = { ...mondayDayWindow, radiusMeters: null };
  const atOpening = quoteDelivery({
    settings,
    windows: [inheritingWindow],
    customerLocation: { latitude: -25.75, longitude: 28.19 },
    subtotalCents: 8000,
    now: new Date("2025-06-02T06:00:00.000Z"), // Monday 08:00 local.
  });
  assert.equal(atOpening.available, true);
  assert.equal(atOpening.radiusMeters, settings.defaultRadiusMeters);
  const atClosing = quoteDelivery({
    settings,
    windows: [inheritingWindow],
    customerLocation: { latitude: -25.75, longitude: 28.19 },
    subtotalCents: 8000,
    now: new Date("2025-06-02T16:00:00.000Z"), // Monday 18:00 local.
  });
  assert.equal(atClosing.status, "closed");
});

test("public schedule summary reports delivery windows without requiring customer coordinates", () => {
  const state = deliveryScheduleState(settings, [mondayDayWindow], new Date("2025-06-02T17:00:00.000Z"));
  assert.equal(state.status, "closed");
  assert.equal(state.nextOpenAt, "2025-06-09T06:00:00.000Z");
  assert.equal("latitude" in state, false);
});

test("store delivery quotes apply independently to each vendor in a mixed cart", () => {
  const customerLocation = { latitude: -25.75, longitude: 28.19 };
  const first = quoteDelivery({
    settings,
    windows: [mondayDayWindow],
    customerLocation,
    subtotalCents: 8000,
    now: new Date("2025-06-02T08:00:00.000Z"),
  });
  const second = quoteDelivery({
    settings: { ...settings, version: 3, latitude: -25.70, longitude: 28.25, defaultRadiusMeters: 500 },
    windows: [{ ...mondayDayWindow, id: 21, radiusMeters: null, deliveryFeeOverrideCents: 2000 }],
    customerLocation,
    subtotalCents: 8000,
    now: new Date("2025-06-02T08:00:00.000Z"),
  });
  assert.equal(first.status, "available");
  assert.equal(first.deliveryFeeCents, 1500);
  assert.equal(second.status, "outside_radius");
  assert.equal(second.radiusMeters, 500);
  assert.equal(second.deliveryFeeCents, 2000);
});

test("only an approved store owner can manage delivery rules", () => {
  const store = { ownerUserId: "owner-1", status: "approved" };
  assert.equal(canManageDeliveryRules({ id: "owner-1", role: "vendor" }, store), true);
  assert.equal(canManageDeliveryRules({ id: "other-user", role: "vendor" }, store), false);
  assert.equal(canManageDeliveryRules({ id: "owner-1", role: "customer" }, store), false);
  assert.equal(canManageDeliveryRules({ id: "owner-1", role: "vendor" }, { ...store, status: "draft" }), false);
});

test("delivery rule configuration rejects unusable delivery settings", () => {
  const base = {
    collectionEnabled: true,
    deliveryEnabled: true,
    latitude: settings.latitude,
    longitude: settings.longitude,
    minimumOrderCents: 5000,
    baseDeliveryFeeCents: 1200,
    freeDeliveryThresholdCents: null,
    defaultRadiusMeters: 3000,
    windows: [mondayDayWindow],
  };
  assert.match(validateDeliveryRuleConfiguration({ ...base, latitude: null, longitude: null }) ?? "", /location/i);
  assert.match(validateDeliveryRuleConfiguration({ ...base, windows: [] }) ?? "", /window/i);
  assert.match(validateDeliveryRuleConfiguration({ ...base, baseDeliveryFeeCents: -1 }) ?? "", /fee/i);
  assert.equal(validateDeliveryRuleConfiguration(base), null);
});

test("inactive periods report the next opening without exposing store coordinates", () => {
  const quote = quoteDelivery({
    settings,
    windows: [mondayDayWindow],
    customerLocation: { latitude: -25.75, longitude: 28.19 },
    subtotalCents: 8000,
    now: new Date("2025-06-02T17:00:00.000Z"), // Monday 19:00 local.
  });
  assert.equal(quote.status, "closed");
  assert.equal(quote.nextOpenAt, "2025-06-09T06:00:00.000Z");
  assert.equal("latitude" in quote, false);
});

test("weekly windows that overlap, including across midnight, are rejected", () => {
  const error = validateDeliveryWindows([
    { ...mondayDayWindow, startLocalTime: "22:00", endLocalTime: "02:00" },
    { ...mondayDayWindow, id: 11, dayOfWeek: 2, startLocalTime: "01:00", endLocalTime: "03:00" },
  ]);
  assert.match(error ?? "", /overlap/i);
  assert.equal(validateDeliveryWindows([mondayDayWindow]), null);
});

test("distance calculation is symmetric and returns zero for identical coordinates", () => {
  const first = { latitude: -25.746, longitude: 28.188 };
  assert.equal(distanceMeters(first, first), 0);
  assert.equal(distanceMeters(first, { latitude: -25.75, longitude: 28.19 }),
    distanceMeters({ latitude: -25.75, longitude: 28.19 }, first));
});
