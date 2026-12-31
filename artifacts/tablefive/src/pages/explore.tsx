import { useEffect, useId, useMemo, useRef, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { Search, SlidersHorizontal, X } from "lucide-react";
import {
  getListProductsQueryKey,
  getListVendorsQueryKey,
  useListCategories,
  useListProducts,
  useListVendors,
} from "@workspace/api-client-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ProductRow, ProductRowSkeleton, VendorCard, VendorCardSkeleton } from "@/components/food";
import { EmptyState, ErrorState, btn } from "@/components/states";
import { effectivePrice, formatRand, sentence } from "@/lib/format";
import { useTitle } from "@/hooks/use-session";
import { cn } from "@/lib/utils";

const chip = (on: boolean) =>
  cn(
    "inline-flex min-h-11 items-center whitespace-nowrap rounded-full border px-4 text-sm font-semibold transition-colors",
    on ? "border-ink bg-ink text-background" : "border-input bg-card hover:border-ink",
  );

const STEP = 500;

function PriceFilter({ max, ceiling, onCommit }: { max: number | undefined; ceiling: number; onCommit: (v: number | undefined) => void }) {
  const id = useId();
  const [value, setValue] = useState(Math.min(max ?? ceiling, ceiling));
  useEffect(() => setValue(Math.min(max ?? ceiling, ceiling)), [max, ceiling]);
  const commit = () => onCommit(value >= ceiling ? undefined : value);
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <label htmlFor={id} className="font-display text-lg font-bold">
          Most you want to pay
        </label>
        <output className="font-display text-lg font-bold" data-testid="text-max-price">
          {value >= ceiling ? "Any" : formatRand(value)}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={STEP}
        max={ceiling}
        step={STEP}
        value={value}
        aria-valuetext={value >= ceiling ? "Any price" : formatRand(value)}
        onChange={(e) => setValue(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="mt-2 h-11 w-full accent-[hsl(var(--tangerine))]"
        data-testid="input-max-price"
      />
    </div>
  );
}

export default function ExplorePage() {
  useTitle("Explore food");
  const search = useSearch();
  const [, setLocation] = useLocation();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const q = params.get("q") ?? "";
  const category = params.get("category") ?? "";
  const dietary = params.get("dietary") ?? "";
  const rawMax = Number(params.get("max"));
  const max = params.get("max") && Number.isInteger(rawMax) && rawMax >= 0 ? rawMax : undefined;
  const view = params.get("view") === "vendors" ? "vendors" : "food";

  const setParams = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(search);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const s = next.toString();
    setLocation(s ? `/explore?${s}` : "/explore", { replace: true });
  };
  const setParamsRef = useRef(setParams);
  setParamsRef.current = setParams;

  const [text, setText] = useState(q);
  const lastPushed = useRef(q);
  useEffect(() => {
    if (q !== lastPushed.current) {
      lastPushed.current = q;
      setText(q);
    }
  }, [q]);
  useEffect(() => {
    const term = text.trim();
    if (term === lastPushed.current) return;
    const t = window.setTimeout(() => {
      lastPushed.current = term;
      setParamsRef.current({ q: term || undefined });
    }, 300);
    return () => window.clearTimeout(t);
  }, [text]);

  const productParams = {
    ...(q ? { search: q.slice(0, 100) } : {}),
    ...(category ? { category } : {}),
    ...(dietary ? { dietary } : {}),
    ...(max !== undefined ? { maxPriceCents: max } : {}),
  };
  const vendorParams = q ? { search: q.slice(0, 100) } : {};
  const categories = useListCategories();
  const everything = useListProducts();
  const products = useListProducts(productParams, {
    query: { queryKey: getListProductsQueryKey(productParams), placeholderData: keepPreviousData },
  });
  const vendors = useListVendors(vendorParams, {
    query: { queryKey: getListVendorsQueryKey(vendorParams), placeholderData: keepPreviousData },
  });

  const { dietaryOptions, ceiling } = useMemo(() => {
    const all = everything.data ?? [];
    const top = all.reduce((m, p) => Math.max(m, effectivePrice(p)), 0);
    return {
      dietaryOptions: [...new Set(all.flatMap((p) => p.dietary))].sort(),
      ceiling: Math.max(Math.ceil(top / 1000) * 1000, max ?? 0, 5000),
    };
  }, [everything.data, max]);

  const cats = categories.data ?? [];
  const active = cats.find((c) => c.slug === category);
  const parentId = active ? (active.parentId ?? active.id) : null;
  const children = parentId === null ? [] : cats.filter((c) => c.parentId === parentId);
  const filterCount = (dietary ? 1 : 0) + (max !== undefined ? 1 : 0);
  const anyFilter = !!(q || category || filterCount);
  const clear = () => {
    lastPushed.current = "";
    setText("");
    setLocation(view === "vendors" ? "/explore?view=vendors" : "/explore", { replace: true });
  };

  const filters = (
    <div className="space-y-8">
      <PriceFilter max={max} ceiling={ceiling} onCommit={(v) => v !== max && setParams({ max: v === undefined ? undefined : String(v) })} />
      {dietaryOptions.length ? (
        <fieldset>
          <legend className="mb-3 font-display text-lg font-bold">Dietary</legend>
          <div className="flex flex-wrap gap-2">
            {dietaryOptions.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={dietary === d}
                onClick={() => setParams({ dietary: dietary === d ? undefined : d })}
                className={chip(dietary === d)}
                data-testid={`button-dietary-${d}`}
              >
                {sentence(d)}
              </button>
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  );

  const query = view === "food" ? products : vendors;

  return (
    <div className="shell pt-7 md:pt-12">
      <h1 className="text-4xl font-extrabold leading-none tracking-tight md:text-6xl">What are you hungry for?</h1>
      <div className="relative mt-6 max-w-3xl">
        <Search className="pointer-events-none absolute left-5 top-1/2 size-5 -translate-y-1/2" aria-hidden="true" />
        <input
          type="search"
          aria-label="Search food and vendors"
          maxLength={100}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search a dish or a vendor"
          className="h-14 w-full rounded-full border-2 border-ink bg-card pl-13 pr-14 text-lg placeholder:text-muted-foreground"
          data-testid="input-explore-search"
        />
        {text ? (
          <button type="button" onClick={() => setText("")} aria-label="Clear search" className="absolute right-1.5 top-1.5 grid size-11 place-items-center rounded-full hover:bg-secondary" data-testid="button-clear-search">
            <X className="size-5" />
          </button>
        ) : null}
      </div>

      <div className="mt-6 flex items-center justify-between gap-3 border-b-2 border-ink">
        <div role="group" aria-label="Show food or vendors" className="flex gap-6">
          {(["food", "vendors"] as const).map((v) => {
            const count = v === "food" ? products.data?.length : vendors.data?.length;
            return (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setParams({ view: v === "vendors" ? v : undefined })}
                className={cn("-mb-0.5 min-h-12 border-b-[6px] font-display text-xl font-bold", view === v ? "border-tangerine" : "border-transparent text-muted-foreground hover:text-ink")}
                data-testid={`button-view-${v}`}
              >
                {v === "food" ? "Food" : "Vendors"} {count !== undefined ? <span className="text-base font-medium text-muted-foreground">{count}</span> : null}
              </button>
            );
          })}
        </div>
        {view === "food" ? (
          <Sheet>
            <SheetTrigger className="inline-flex min-h-11 items-center gap-2 font-semibold lg:hidden" data-testid="button-open-filters">
              <SlidersHorizontal className="size-4" aria-hidden="true" /> Filters{filterCount ? ` (${filterCount})` : ""}
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-[2rem] bg-background px-6 pb-10">
              <SheetHeader className="mb-6 text-left">
                <SheetTitle className="text-2xl font-bold">Narrow it down</SheetTitle>
                <SheetDescription>Results update as you choose.</SheetDescription>
              </SheetHeader>
              {filters}
            </SheetContent>
          </Sheet>
        ) : null}
      </div>

      {view === "food" ? (
        <div className="-mx-5 mt-5 space-y-2 md:mx-0">
          <div className="rail gap-2 scroll-pl-5 px-5 py-1 md:flex-wrap md:px-0" role="group" aria-label="Category">
            <button type="button" aria-pressed={!category} onClick={() => setParams({ category: undefined })} className={chip(!category)} data-testid="button-category-all">
              Everything
            </button>
            {cats
              .filter((c) => c.parentId === null)
              .map((c) => (
                <button key={c.id} type="button" aria-pressed={parentId === c.id} onClick={() => setParams({ category: c.slug })} className={chip(parentId === c.id)} data-testid={`button-category-${c.slug}`}>
                  {c.name}
                </button>
              ))}
          </div>
          {children.length ? (
            <div className="rail gap-5 scroll-pl-5 px-5 md:flex-wrap md:px-0" role="group" aria-label="Subcategory">
              {children.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={category === c.slug}
                  onClick={() => setParams({ category: category === c.slug ? cats.find((p) => p.id === c.parentId)?.slug : c.slug })}
                  className={cn("min-h-11 text-sm font-semibold underline-offset-8", category === c.slug ? "underline decoration-tangerine decoration-[3px]" : "text-muted-foreground hover:text-ink")}
                  data-testid={`button-category-${c.slug}`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={cn("mt-6", view === "food" && "lg:grid lg:grid-cols-[1fr_17rem] lg:gap-12")}>
        <div className={cn("min-w-0 transition-opacity", query.isPlaceholderData && "opacity-60")} aria-busy={query.isFetching}>
          {query.isError ? (
            <ErrorState title={view === "food" ? "The menu did not load" : "The vendors did not load"} onRetry={() => void query.refetch()} />
          ) : query.isLoading ? (
            <div className={cn("grid gap-3", view === "food" ? "xl:grid-cols-2" : "gap-y-10 sm:grid-cols-2 sm:gap-x-8 lg:grid-cols-3")} role="status" aria-label="Loading results">
              {Array.from({ length: 6 }, (_, i) => (view === "food" ? <ProductRowSkeleton key={i} /> : <VendorCardSkeleton key={i} />))}
            </div>
          ) : query.data?.length === 0 ? (
            <EmptyState
              title={anyFilter ? "Nothing on the table for that" : "Nothing listed yet"}
              body={anyFilter ? "Try a shorter search or loosen the filters." : "Check back soon."}
              action={
                anyFilter ? (
                  <button type="button" onClick={clear} className={btn.ink} data-testid="button-clear-filters">
                    Clear everything
                  </button>
                ) : undefined
              }
            />
          ) : view === "food" ? (
            <div className="grid gap-3 xl:grid-cols-2 xl:gap-4">{products.data?.map((p) => <ProductRow key={p.id} product={p} />)}</div>
          ) : (
            <div className="grid gap-y-10 sm:grid-cols-2 sm:gap-x-8 lg:grid-cols-3">{vendors.data?.map((v) => <VendorCard key={v.id} vendor={v} />)}</div>
          )}
        </div>
        {view === "food" ? (
          <aside className="hidden lg:block" aria-label="Filters">
            <div className="sticky top-28">
              {filters}
              {anyFilter ? (
                <button type="button" onClick={clear} className="mt-6 min-h-11 font-semibold text-primary underline underline-offset-4" data-testid="button-reset-filters">
                  Clear everything
                </button>
              ) : null}
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
