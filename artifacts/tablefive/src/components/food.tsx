import { useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Clock, CookingPot } from "lucide-react";
import type { Product, Vendor } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import { assetUrl, effectivePrice, formatRand, fulfilment, hasPromo, initials, openLabel, sentence } from "@/lib/format";
import { toneStyle } from "@/components/brand";
import { Bone } from "@/components/states";

export function Photo({
  src,
  alt,
  tone,
  className,
  eager = false,
}: {
  src: string | null;
  alt: string;
  tone: number;
  className?: string;
  eager?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return (
      <div
        role={alt ? "img" : undefined}
        aria-label={alt || undefined}
        style={toneStyle(tone)}
        className={cn("grid place-items-center bg-[color-mix(in_srgb,var(--pin)_24%,hsl(var(--background)))]", className)}
      >
        <CookingPot className="size-1/4 max-h-16 min-h-6 text-ink/45" strokeWidth={1.5} aria-hidden="true" />
      </div>
    );
  }
  return (
    <img
      src={assetUrl(src)}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      draggable={false}
      onError={() => setFailedSrc(src)}
      className={cn("bg-secondary object-cover", className)}
    />
  );
}

export function SampleBadge({ className }: { className?: string }) {
  return (
    <span
      title="Demonstration data, not a real business"
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full border border-dashed border-ink/50 bg-background px-2 py-0.5 text-xs font-medium text-ink",
        className,
      )}
      data-testid="status-sample"
    >
      Sample listing
    </span>
  );
}

export function SampleNote() {
  return (
    <p className="rounded-xl border border-dashed border-ink/40 px-4 py-3 text-sm text-muted-foreground" data-testid="text-sample-note">
      <strong className="font-semibold text-ink">Sample listing.</strong> This is demonstration data that shows how
      TableFive works. It is not a real business.
    </p>
  );
}

export function Price({ product, className }: { product: Product; className?: string }) {
  return (
    <span className={cn("inline-flex items-baseline gap-2 font-display font-bold", className)} data-testid={`text-price-${product.id}`}>
      {hasPromo(product) ? <span className="sr-only">Now </span> : null}
      {formatRand(effectivePrice(product))}
      {hasPromo(product) ? (
        <s className="text-[0.7em] font-medium opacity-65">
          <span className="sr-only">was </span>
          {formatRand(product.basePriceCents)}
        </s>
      ) : null}
    </span>
  );
}

/** Menu list card: photo left, details and price right. */
export function ProductRow({ product: p, showVendor = true }: { product: Product; showVendor?: boolean }) {
  return (
    <Link
      href={`/products/${p.id}`}
      className={cn(
        "group flex gap-4 rounded-[1.4rem] border border-card-border bg-card p-2.5 transition-shadow hover:shadow-[0_10px_30px_-12px_hsl(var(--ink)/0.28)]",
        !p.isAvailable && "opacity-75",
      )}
      data-testid={`card-product-${p.id}`}
    >
      <div className="relative size-28 shrink-0 overflow-hidden rounded-2xl sm:size-32">
        <Photo src={p.imageUrl} alt="" tone={p.id} className={cn("photo-zoom size-full", !p.isAvailable && "grayscale")} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col py-1 pr-1.5">
        <h3 className="line-clamp-2 text-lg font-bold leading-tight">{p.name}</h3>
        <p className="mt-1 truncate text-sm text-muted-foreground">
          {showVendor ? `${p.vendorName}, ` : ""}
          {p.prepMinutes} min
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {p.isSample ? <SampleBadge /> : null}
          {p.dietary.slice(0, 1).map((d) => (
            <span key={d} className="rounded-full bg-leaf/20 px-2 py-0.5 text-xs font-medium">
              {sentence(d)}
            </span>
          ))}
        </div>
        <div className="mt-auto flex items-end justify-between gap-2 pt-2">
          <Price product={p} className="text-xl leading-none" />
          {p.isAvailable ? (
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">
              Customise
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
            </span>
          ) : (
            <span className="text-sm font-semibold text-muted-foreground">Unavailable</span>
          )}
        </div>
      </div>
    </Link>
  );
}

export function ProductRowSkeleton() {
  return (
    <div className="flex gap-4 rounded-[1.4rem] border border-card-border bg-card p-2.5">
      <Bone className="size-28 shrink-0 rounded-2xl sm:size-32" />
      <div className="flex-1 space-y-2.5 py-2">
        <Bone className="h-5 w-4/5" />
        <Bone className="h-4 w-1/2" />
        <Bone className="mt-6 h-6 w-16" />
      </div>
    </div>
  );
}

export function VendorLogo({ vendor, className }: { vendor: Vendor; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      style={toneStyle(vendor.id)}
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full border-4 border-card bg-[color-mix(in_srgb,var(--pin)_38%,hsl(var(--card)))] font-display font-bold text-ink",
        className,
      )}
    >
      {vendor.logoUrl && !failed ? (
        <img src={assetUrl(vendor.logoUrl)} alt="" className="size-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <span aria-hidden="true">{initials(vendor.name)}</span>
      )}
    </span>
  );
}

export function OpenStatus({ vendor, className }: { vendor: Vendor; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-medium", className)} data-testid={`status-open-${vendor.id}`}>
      <span className={cn("size-2.5 rounded-full", vendor.isOpen ? "bg-leaf" : "border-2 border-muted-foreground")} aria-hidden="true" />
      {openLabel(vendor)}
    </span>
  );
}

/** A little market stall: awning, counter photo, name board. */
export function VendorCard({ vendor: v, className }: { vendor: Vendor; className?: string }) {
  return (
    <Link href={`/vendors/${v.slug}`} className={cn("group block", className)} data-testid={`card-vendor-${v.id}`}>
      <div className="relative">
        <div className="awning absolute inset-x-0 top-0 z-10" style={toneStyle(v.id)} />
        <div className="aspect-[16/10] overflow-hidden rounded-b-3xl">
          <Photo src={v.coverUrl} alt="" tone={v.id} className={cn("photo-zoom size-full", !v.isOpen && "saturate-50")} />
        </div>
        <VendorLogo vendor={v} className="absolute -bottom-6 left-4 size-16 text-xl" />
        {v.isSample ? <SampleBadge className="absolute bottom-3 right-3" /> : null}
      </div>
      <div className="px-1 pt-8">
        <h3 className="text-xl font-bold leading-tight">{v.name}</h3>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {v.businessType} in {v.area}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <OpenStatus vendor={v} />
          <span className="inline-flex items-center gap-1.5">
            <Clock className="size-4 text-muted-foreground" aria-hidden="true" />
            {v.prepMinutes} min prep
          </span>
          <span className="text-muted-foreground">{fulfilment(v)}</span>
        </div>
      </div>
    </Link>
  );
}

export function VendorCardSkeleton({ className }: { className?: string }) {
  return (
    <div className={className}>
      <Bone className="aspect-[16/10] rounded-b-3xl rounded-t-none" />
      <Bone className="mt-8 h-6 w-3/5" />
      <Bone className="mt-2 h-4 w-2/5" />
    </div>
  );
}
