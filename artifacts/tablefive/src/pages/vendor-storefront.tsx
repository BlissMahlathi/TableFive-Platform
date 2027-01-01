import { useMemo, useState } from "react";
import { Link, useParams } from "wouter";
import { Search } from "lucide-react";
import { getGetVendorQueryKey, useGetVendor } from "@workspace/api-client-react";
import { toneStyle } from "@/components/brand";
import { OpenStatus, Photo, ProductRow, ProductRowSkeleton, SampleNote, VendorLogo } from "@/components/food";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { errorStatus, formatRand } from "@/lib/format";
import { useTitle } from "@/hooks/use-session";
import { cn } from "@/lib/utils";

function StorefrontSkeleton() {
  return (
    <div role="status" aria-label="Loading vendor">
      <Bone className="tray-edge h-60 rounded-t-none md:h-96" />
      <div className="shell pt-10">
        <Bone className="h-12 w-3/5 max-w-md" />
        <Bone className="mt-4 h-5 w-4/5 max-w-lg" />
        <div className="mt-10 grid gap-3 lg:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <ProductRowSkeleton key={i} />
          ))}
        </div>
      </div>
    </div>
  );
}

function Storefront({ slug }: { slug: string }) {
  const { data, isLoading, error, refetch } = useGetVendor(slug, {
    query: {
      queryKey: getGetVendorQueryKey(slug),
      retry: (count, err) => errorStatus(err) !== 404 && count < 2,
    },
  });
  const [category, setCategory] = useState<string | null>(null);
  const [term, setTerm] = useState("");
  useTitle(data?.vendor.name ?? "Vendor");

  const categories = useMemo(() => [...new Set((data?.products ?? []).map((p) => p.categoryName))], [data]);
  const groups = useMemo(() => {
    const t = term.trim().toLowerCase();
    const matches = (data?.products ?? []).filter(
      (p) =>
        (!category || p.categoryName === category) &&
        (!t || `${p.name} ${p.description} ${p.categoryName}`.toLowerCase().includes(t)),
    );
    return categories.map((name) => ({ name, items: matches.filter((p) => p.categoryName === name) })).filter((g) => g.items.length);
  }, [data, category, term, categories]);

  if (isLoading) return <StorefrontSkeleton />;
  if (error && !data) {
    return errorStatus(error) === 404 ? (
      <EmptyState
        heading="h1"
        title="No vendor at this table"
        body="This vendor may have moved or is no longer listed."
        action={
          <Link href="/explore?view=vendors" className={btn.ink} data-testid="link-browse-vendors">
            Browse vendors
          </Link>
        }
      />
    ) : (
      <ErrorState title="This vendor did not load" onRetry={() => void refetch()} />
    );
  }
  if (!data) return null;
  const { vendor: v, products } = data;

  const facts: [string, string][] = [
    ["Hours", `${v.opensAt} to ${v.closesAt}`],
    ["Prep time", `About ${v.prepMinutes} min`],
    ["Delivery", v.offersDelivery ? (v.deliveryFeeCents > 0 ? formatRand(v.deliveryFeeCents) : "Free") : "Not offered"],
    ["Collection", v.offersCollection ? "Available" : "Not offered"],
  ];

  return (
    <>
      <div className="relative">
        <div className="awning absolute inset-x-0 top-0 z-10" style={toneStyle(v.id)} />
        <div className="tray-edge h-60 overflow-hidden md:h-[26rem]">
          <Photo src={v.coverUrl} alt="" tone={v.id} eager className="size-full" />
        </div>
        <VendorLogo vendor={v} className="absolute -bottom-10 left-1/2 size-28 -translate-x-1/2 text-4xl md:size-36 md:text-5xl" />
      </div>

      <div className="shell">
        <div className="mx-auto max-w-2xl pt-14 text-center">
          <h1 className="text-4xl font-extrabold leading-none tracking-tight md:text-6xl" data-testid="text-vendor-name">
            {v.name}
          </h1>
          <p className="mt-3 text-muted-foreground">
            {v.businessType} in {v.area}
          </p>
          <OpenStatus vendor={v} className="mt-3" />
          <p className="mt-4 text-lg leading-relaxed">{v.description}</p>
        </div>

        <dl className="mx-auto mt-8 grid max-w-4xl grid-cols-2 gap-y-5 border-y-2 border-ink py-5 md:grid-cols-4">
          {facts.map(([k, val]) => (
            <div key={k} className="text-center">
              <dt className="text-sm text-muted-foreground">{k}</dt>
              <dd className="mt-0.5 font-display text-lg font-bold" data-testid={`text-vendor-${k.toLowerCase().replace(" ", "-")}`}>
                {val}
              </dd>
            </div>
          ))}
        </dl>
        {v.isSample ? (
          <div className="mx-auto mt-5 max-w-4xl">
            <SampleNote />
          </div>
        ) : null}
      </div>

      {products.length ? (
        <>
          <div className="sticky top-16 z-20 mt-8 border-b border-border bg-background py-3 md:top-[4.5rem]">
            <div className="shell flex flex-col gap-3 md:flex-row-reverse md:items-center">
              <div className="relative md:w-72">
                <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="search"
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  aria-label={`Search the ${v.name} menu`}
                  placeholder="Search this menu"
                  className="h-11 w-full rounded-full border border-input bg-card pl-11 pr-4 text-base placeholder:text-muted-foreground"
                  data-testid="input-menu-search"
                />
              </div>
              {categories.length > 1 ? (
                <div className="rail -mx-5 flex-1 gap-2 px-5 md:mx-0 md:px-1" role="group" aria-label="Menu category">
                  {[null, ...categories].map((c) => (
                    <button
                      key={c ?? "all"}
                      type="button"
                      aria-pressed={category === c}
                      onClick={() => setCategory(c)}
                      className={cn("min-h-11 whitespace-nowrap rounded-full px-4 text-sm font-semibold", category === c ? "bg-ink text-background" : "bg-secondary")}
                      data-testid={`button-menu-category-${(c ?? "all").toLowerCase().replace(/\W+/g, "-")}`}
                    >
                      {c ?? "Whole menu"}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex-1" />
              )}
            </div>
          </div>
          <div className="shell">
            {groups.length ? (
              groups.map((g) => (
                <section key={g.name} className="mt-9">
                  <h2 className="mb-4 text-3xl font-bold tracking-tight">{g.name}</h2>
                  <div className="grid gap-3 lg:grid-cols-2 lg:gap-4">
                    {g.items.map((p) => (
                      <ProductRow key={p.id} product={p} showVendor={false} />
                    ))}
                  </div>
                </section>
              ))
            ) : (
              <EmptyState
                title="Not on this menu"
                body={`${v.name} has nothing listed for that.`}
                action={
                  <button
                    type="button"
                    className={btn.ink}
                    onClick={() => {
                      setTerm("");
                      setCategory(null);
                    }}
                    data-testid="button-reset-menu"
                  >
                    Show the whole menu
                  </button>
                }
              />
            )}
          </div>
        </>
      ) : (
        <EmptyState title="Menu on its way" body={`${v.name} has not listed any dishes yet.`} />
      )}
    </>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Star } from "lucide-react";
import { formatDate } from "@/lib/format";

type StoreReviewsResponse = {
  averageRating: number | null;
  count: number;
  reviews: Array<{
    id: number;
    rating: number;
    comment: string | null;
    createdAt: string;
    customerName: string | null;
  }>;
};

function StoreReviews({ slug }: { slug: string }) {
  const reviews = useQuery({
    queryKey: ["store-reviews", slug],
    queryFn: async (): Promise<StoreReviewsResponse> => {
      const response = await fetch(`/api/stores/${encodeURIComponent(slug)}/reviews`);
      if (!response.ok) return { averageRating: null, count: 0, reviews: [] };
      return response.json() as Promise<StoreReviewsResponse>;
    },
  });

  if (!reviews.data || reviews.data.count === 0) return null;

  return (
    <section className="shell mt-14 border-t border-border pt-10" aria-labelledby="store-reviews-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="store-reviews-heading" className="text-3xl font-bold tracking-tight">Customer reviews</h2>
        <p className="inline-flex items-center gap-1.5 font-display text-lg font-bold">
          <Star className="size-5 fill-saffron text-saffron" aria-hidden="true" />
          {reviews.data.averageRating} ({reviews.data.count})
        </p>
      </div>
      <ul className="mt-6 grid gap-4 md:grid-cols-2">
        {reviews.data.reviews.map((review) => (
          <li key={review.id} className="rounded-2xl border border-border bg-card p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">{review.customerName || "TableFive customer"}</p>
              <span className="inline-flex items-center gap-1 text-sm font-semibold">
                <Star className="size-4 fill-saffron text-saffron" aria-hidden="true" />
                {review.rating}/5
              </span>
            </div>
            {review.comment ? <p className="mt-2 text-sm text-muted-foreground">{review.comment}</p> : null}
            <p className="mt-2 text-xs text-muted-foreground">{formatDate(review.createdAt, true)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function VendorStorefrontPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  return (
    <>
      <Storefront key={slug} slug={slug} />
      <StoreReviews slug={slug} />
    </>
  );
}
