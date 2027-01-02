import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { ArrowRight, Search } from "lucide-react";
import { useGetMarketplaceHome, useListCategories, type Product, type Vendor } from "@workspace/api-client-react";
import { Pin, categoryIcon, toneStyle } from "@/components/brand";
import {
  OpenStatus,
  Photo,
  Price,
  ProductRow,
  ProductRowSkeleton,
  SampleBadge,
  VendorCard,
  VendorCardSkeleton,
  VendorLogo,
} from "@/components/food";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { Turntable, TurntableSkeleton } from "@/components/turntable";
import { assetUrl, effectivePrice, formatRand } from "@/lib/format";
import { useSession, useTitle } from "@/hooks/use-session";
import { cn } from "@/lib/utils";

function SearchForm() {
  const [q, setQ] = useState("");
  const [, setLocation] = useLocation();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    setLocation(term ? `/explore?q=${encodeURIComponent(term)}` : "/explore");
  };
  return (
    <form
      onSubmit={submit}
      role="search"
      className="flex w-full min-w-0 items-center rounded-full border-2 border-ink bg-card p-1.5 pl-4 sm:pl-5 focus-within:outline focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-tangerine"
    >
      <label htmlFor="home-search" className="sr-only">
        Search for food or vendors
      </label>
      <input
        id="home-search"
        type="search"
        maxLength={100}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Kota, wings, stew..."
        className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
        data-testid="input-search"
      />
      <button type="submit" className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-primary px-3 font-semibold text-primary-foreground sm:px-5" data-testid="button-search">
        <Search className="size-4" aria-hidden="true" />
        Search
      </button>
    </form>
  );
}

function SectionHead({ title, href, link }: { title: ReactNode; href?: string; link?: string }) {
  return (
    <div className="mb-6 flex items-end justify-between gap-4 md:mb-8">
      <h2 className="text-3xl font-bold leading-none tracking-tight md:text-5xl">{title}</h2>
      {href ? (
        <Link href={href} className="inline-flex min-h-11 shrink-0 items-center gap-1.5 font-semibold text-primary" data-testid={`link-section-${href.replace(/\W+/g, "-")}`}>
          {link} <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      ) : null}
    </div>
  );
}

function Categories() {
  const { data, isLoading, isError, refetch } = useListCategories();
  const top = (data ?? []).filter((c) => c.parentId === null);
  if (isError)
    return (
      <p className="shell mt-10 text-muted-foreground" role="alert">
        Categories did not load.{" "}
        <button type="button" onClick={() => void refetch()} className="min-h-11 font-semibold text-primary underline" data-testid="button-retry-categories">
          Try again
        </button>
      </p>
    );
  if (!isLoading && top.length === 0) return null;
  return (
    <nav aria-label="Food categories" className="mt-12 md:mt-16">
      <div className="mx-auto max-w-[78rem]">
        <ul className="rail gap-2 px-3 pb-2 md:flex-wrap md:justify-center md:gap-x-6 md:gap-y-5 md:px-10">
          {isLoading
            ? Array.from({ length: 6 }, (_, i) => (
                <li key={i} className="flex w-24 flex-col items-center gap-4 pt-2">
                  <Bone className="size-14 rounded-full" />
                  <Bone className="h-4 w-16" />
                </li>
              ))
            : top.map((c, i) => {
                const Icon = categoryIcon(c.slug);
                return (
                  <li key={c.id}>
                    <Link
                      href={`/explore?category=${encodeURIComponent(c.slug)}`}
                      className="group flex w-24 flex-col items-center gap-4 rounded-2xl pb-2 pt-2 text-center"
                      data-testid={`link-category-${c.slug}`}
                    >
                      <Pin tone={i} className="size-14 transition-transform duration-300 group-hover:-translate-y-1.5 md:size-16">
                        <Icon className="size-6 md:size-7" strokeWidth={1.9} />
                      </Pin>
                      <span className="text-sm font-semibold leading-tight">{c.name}</span>
                    </Link>
                  </li>
                );
              })}
        </ul>
      </div>
    </nav>
  );
}

function Offers({ items }: { items: Product[] }) {
  return (
    <section className="mt-16 bg-saffron py-12 md:mt-24 md:py-16" aria-labelledby="offers">
      <div className="shell mb-6 md:mb-8">
        <h2 id="offers" className="text-4xl font-extrabold leading-[0.95] tracking-tight md:text-6xl">
          Same plate, smaller price
        </h2>
      </div>
      <ul className="rail gap-4 scroll-pl-5 px-5 pb-1 md:gap-6 md:scroll-pl-10 md:px-10 xl:px-[max(2.5rem,calc((100vw-78rem)/2+2.5rem))]">
        {items.map((p) => (
          <li key={p.id} className="w-[78vw] max-w-[21rem]">
            <Link href={`/products/${p.id}`} className="group relative block overflow-hidden rounded-[1.75rem] bg-ink text-background" data-testid={`card-offer-${p.id}`}>
              <div className="aspect-[5/4] overflow-hidden rounded-b-[50%_12%]">
                <Photo src={p.imageUrl} alt="" tone={p.id} className="photo-zoom size-full" />
              </div>
              {p.isSample ? <SampleBadge className="absolute left-4 top-4" /> : null}
              <div className="flex items-end justify-between gap-3 p-5">
                <div className="min-w-0">
                  <h3 className="line-clamp-2 text-xl font-bold leading-tight">{p.name}</h3>
                  <p className="mt-1 truncate text-sm text-background/75">
                    {p.vendorName}, save {formatRand(p.basePriceCents - effectivePrice(p))}
                  </p>
                </div>
                <Price product={p} className="shrink-0 flex-col-reverse items-end gap-0 text-3xl leading-none text-saffron" />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FeaturedFood({ items }: { items: Product[] }) {
  const [lead, ...rest] = items;
  return (
    <section className="shell mt-16 md:mt-24">
      <SectionHead title="Worth the walk" href="/explore" link="All food" />
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <Link href={`/products/${lead.id}`} className="group relative block min-h-[26rem] overflow-hidden rounded-[2rem]" data-testid={`card-lead-product-${lead.id}`}>
          <Photo src={lead.imageUrl} alt="" tone={lead.id} className="photo-zoom absolute inset-0 size-full" />
          {lead.isSample ? <SampleBadge className="absolute left-4 top-4" /> : null}
          <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-4 rounded-[1.4rem] bg-card p-5">
            <div className="min-w-0">
              <h3 className="text-2xl font-bold leading-tight">{lead.name}</h3>
              <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{lead.description}</p>
            </div>
            <Price product={lead} className="shrink-0 text-3xl" />
          </div>
        </Link>
        <div className="flex flex-col gap-3">
          {rest.slice(0, 4).map((p) => (
            <ProductRow key={p.id} product={p} />
          ))}
        </div>
      </div>
    </section>
  );
}

function FeaturedVendors({ items }: { items: Vendor[] }) {
  return (
    <section className="mt-16 md:mt-24">
      <div className="shell">
        <SectionHead title="Meet the cooks" href="/explore?view=vendors" link="All vendors" />
      </div>
      <div className="rail gap-5 scroll-pl-5 px-5 md:mx-auto md:grid md:max-w-[78rem] md:grid-cols-2 md:gap-x-8 md:gap-y-12 md:px-10 lg:grid-cols-3">
        {items.map((v) => (
          <VendorCard key={v.id} vendor={v} className="w-[80vw] max-w-sm md:w-auto md:max-w-none" />
        ))}
      </div>
    </section>
  );
}

function NewVendors({ items }: { items: Vendor[] }) {
  return (
    <section className="shell mt-16 grid gap-6 md:mt-24 lg:grid-cols-[1fr_2fr] lg:gap-16">
      <h2 className="text-3xl font-bold leading-none tracking-tight md:text-5xl">Just pulled up a chair</h2>
      <ul className="border-t-2 border-ink">
        {items.map((v) => (
          <li key={v.id} className="border-b border-border">
            <Link href={`/vendors/${v.slug}`} className="group flex items-center gap-4 py-4" data-testid={`row-new-vendor-${v.id}`}>
              <VendorLogo vendor={v} className="size-14 border-0 text-lg" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h3 className="text-xl font-bold leading-tight">{v.name}</h3>
                  {v.isSample ? <SampleBadge /> : null}
                </div>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {v.businessType} in {v.area}
                </p>
                <OpenStatus vendor={v} className="mt-1 text-sm sm:hidden" />
              </div>
              <OpenStatus vendor={v} className="hidden text-sm sm:inline-flex" />
              <ArrowRight className="size-5 shrink-0 transition-transform group-hover:translate-x-1" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Closing() {
  const { isLoaded, isSignedIn } = useSession();
  return (
    <section className="shell mt-20 md:mt-28">
      <div className="grid overflow-hidden rounded-[2rem] bg-[hsl(178_34%_84%)] md:grid-cols-2">
        <img src={assetUrl("/art/shared-table.jpg")} alt="Friends reaching for plates around a shared table" loading="lazy" className="aspect-[4/3] size-full bg-teal object-cover md:aspect-auto md:min-h-[30rem]" />
        <div className="flex flex-col justify-center p-7 md:p-14">
          <h2 className="text-4xl font-extrabold leading-[0.95] tracking-tight md:text-6xl">
            {isLoaded && isSignedIn ? "Your seat is saved" : "Save yourself a seat"}
          </h2>
          <p className="mt-4 max-w-sm text-lg">
            {isLoaded && isSignedIn
              ? "Your account is ready for the day ordering opens. Until then, find the plate you want first."
              : "Create your account now and be ready when ordering opens."}
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
            {isLoaded && isSignedIn ? (
              <Link href="/explore" className={btn.ink} data-testid="link-closing-explore">
                Explore food
              </Link>
            ) : (
              <Link href="/sign-up" className={btn.ink} data-testid="link-closing-sign-up">
                Create an account
              </Link>
            )}
            <Link href="/vendor" className="inline-flex min-h-11 items-center font-semibold underline decoration-2 underline-offset-4" data-testid="link-closing-vendor">
              I run a food business
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function tableDishes(food: Product[], offers: Product[]): Product[] {
  const seen = new Set<number>();
  return [...food, ...offers].filter((p) => p.isAvailable && !seen.has(p.id) && seen.add(p.id)).slice(0, 5);
}

export default function HomePage() {
  useTitle(undefined);
  const { data, isLoading, isError, refetch } = useGetMarketplaceHome();
  const dishes = data ? tableDishes(data.featuredProducts, data.specialOffers) : [];
  const empty = data && !data.featuredProducts.length && !data.featuredVendors.length && !data.specialOffers.length && !data.newVendors.length;

  return (
    <>
      <section className="overflow-x-clip">
        <div className="shell grid items-center gap-7 pt-7 md:pt-12 lg:grid-cols-[1fr_1.12fr] lg:gap-14">
          <div className="min-w-0">
            <h1 className="text-[clamp(2.9rem,12.5vw,6.25rem)] font-extrabold leading-[0.88] tracking-[-0.035em] lg:text-[clamp(4rem,6.7vw,6.25rem)]">
              Give the table a turn.
            </h1>
            <p className="mb-6 mt-4 max-w-md text-lg leading-snug text-muted-foreground md:mt-6 md:text-xl">
              Independent food vendors, real plates, prices like you would pay at the counter.
            </p>
            <div className="w-full min-w-0 max-w-lg">
              <SearchForm />
            </div>
          </div>
          <div className="mx-auto w-full max-w-[40rem]">
            {isLoading ? (
              <TurntableSkeleton />
            ) : dishes.length ? (
              <Turntable products={dishes} />
            ) : (
              <img src={assetUrl("/art/shared-table.jpg")} alt="Plates of food around a shared table" className="aspect-square w-full rounded-full bg-secondary object-cover" />
            )}
          </div>
        </div>
      </section>

      <Categories />

      {isError ? <ErrorState title="The table did not load" onRetry={() => void refetch()} /> : null}
      {empty ? <EmptyState title="The table is being set" body="No vendors are listed yet. Check back soon." /> : null}
      {isLoading ? (
        <div className="shell mt-16 grid gap-8 md:grid-cols-2">
          <VendorCardSkeleton />
          <div className="space-y-3">
            <ProductRowSkeleton />
            <ProductRowSkeleton />
          </div>
        </div>
      ) : null}
      {data ? (
        <div className={cn(empty && "hidden")} style={toneStyle(0)}>
          {data.specialOffers.length ? <Offers items={data.specialOffers} /> : null}
          {data.featuredProducts.length ? <FeaturedFood items={data.featuredProducts} /> : null}
          {data.featuredVendors.length ? <FeaturedVendors items={data.featuredVendors} /> : null}
          {data.newVendors.length ? <NewVendors items={data.newVendors} /> : null}
        </div>
      ) : null}
      <Closing />
    </>
  );
}
