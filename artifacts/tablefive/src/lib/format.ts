import type { Product, Vendor } from "@workspace/api-client-react";

export const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

export function assetUrl(path: string): string {
  // Uploaded photos come from the API, which is not under the web app's base path.
  if (/^(https?:|data:|blob:|\/api\/)/.test(path)) return path;
  return `${basePath}${path.startsWith("/") ? "" : "/"}${path}`;
}

export function formatRand(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  const rand = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const rest = abs % 100;
  return `${sign}R${rand}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}

export function effectivePrice(p: Product): number {
  return p.promoPriceCents ?? p.basePriceCents;
}

export function hasPromo(p: Product): boolean {
  return p.promoPriceCents !== null && p.promoPriceCents < p.basePriceCents;
}

export function openLabel(v: Vendor): string {
  return v.isOpen ? `Open until ${v.closesAt}` : `Closed, opens ${v.opensAt}`;
}

export function fulfilment(v: Vendor): string {
  const parts: string[] = [];
  if (v.offersDelivery)
    parts.push(v.deliveryFeeCents > 0 ? `Delivery ${formatRand(v.deliveryFeeCents)}` : "Free delivery");
  if (v.offersCollection) parts.push("Collection");
  return parts.join(" or ") || "In store only";
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
}

export function sentence(value: string): string {
  const s = value.replace(/[-_]/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function formatDate(iso: string, withTime = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: "Africa/Johannesburg",
  }).format(d);
}

export function errorStatus(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "status" in error) {
    const s = (error as { status: unknown }).status;
    return typeof s === "number" ? s : undefined;
  }
  return undefined;
}

export function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = (error as { data: unknown }).data;
    if (typeof data === "object" && data !== null && "error" in data) {
      const m = (data as { error: unknown }).error;
      if (typeof m === "string") return m;
    }
  }
  return fallback;
}
