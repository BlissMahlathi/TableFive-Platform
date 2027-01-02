import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Vendor } from "@workspace/api-client-react";
import { DeliveryScheduleInfo } from "./food";

const vendor = {
  id: 41,
  slug: "campus-kitchen",
  name: "Campus Kitchen",
  description: "Fresh meals",
  businessType: "Kitchen",
  area: "Pretoria",
  logoUrl: null,
  coverUrl: null,
  opensAt: "08:00",
  closesAt: "20:00",
  isOpen: true,
  prepMinutes: 20,
  offersDelivery: true,
  offersCollection: true,
  deliveryFeeCents: 1200,
  deliverySchedule: {
    status: "closed" as const,
    radiusMeters: 3000,
    feeCents: 1200,
    minimumOrderCents: 5000,
    activeWindowEndsAt: null,
    nextOpenAt: "2025-06-02T06:00:00.000Z",
  },
  productCount: 4,
  isSample: false,
} satisfies Vendor;

describe("delivery schedule summary", () => {
  it("shows the schedule, fee, radius, minimum, and next opening in a responsive summary", () => {
    const markup = renderToStaticMarkup(<DeliveryScheduleInfo vendor={vendor} />);
    expect(markup).toContain("Delivery currently closed");
    expect(markup).toContain("R12");
    expect(markup).toContain("3 km");
    expect(markup).toContain("R50");
    expect(markup).toContain("Next delivery");
    expect(markup).toContain("sm:grid-cols-4");
  });
});
