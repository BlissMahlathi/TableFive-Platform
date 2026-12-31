import { useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import {
  useCreateVendorProduct, useDeleteVendorProduct, useSetVendorProductAvailability, useUpdateVendorProduct,
  type VendorMenu, type VendorProduct,
} from "@workspace/api-client-react";
import { Photo } from "@/components/food";
import { EmptyState, btn } from "@/components/states";
import { formatRand } from "@/lib/format";
import { PhotoFields } from "./photos";
import { Check, ConfirmDelete, Field, Problem, categoryLabel, field, parseRand, randText, smallButton, useApplyMenu } from "./shared";

const area = "min-h-24 w-full rounded-xl border border-input bg-card p-3 text-base";
const list = (text: string) => text.split(",").map((v) => v.trim()).filter(Boolean);

function DishForm({ menu, dish, onDone }: { menu: VendorMenu; dish: VendorProduct | null; onDone: () => void }) {
  const apply = useApplyMenu();
  const options = { mutation: { onSuccess: (m: VendorMenu) => { apply(m); onDone(); } } };
  const create = useCreateVendorProduct(options);
  const update = useUpdateVendorProduct(options);
  const [form, setForm] = useState(() => ({
    name: dish?.name ?? "",
    description: dish?.description ?? "",
    categoryId: dish?.categoryId ?? 0,
    price: dish ? randText(dish.basePriceCents) : "",
    promo: dish && dish.promoPriceCents !== null ? randText(dish.promoPriceCents) : "",
    prepMinutes: dish?.prepMinutes ?? 15,
    isAvailable: dish?.isAvailable ?? true,
    isPublished: dish?.isPublished ?? false,
    ingredients: dish?.ingredients.join(", ") ?? "",
    allergens: dish?.allergens.join(", ") ?? "",
    dietary: dish?.dietary.join(", ") ?? "",
    portionInfo: dish?.portionInfo ?? "",
  }));
  const [imageUrl, setImageUrl] = useState(dish?.imageUrl ?? null);
  const [galleryUrls, setGalleryUrls] = useState(dish?.galleryUrls ?? []);
  const [groupIds, setGroupIds] = useState(dish?.modifierGroupIds ?? []);
  const [uploading, setUploading] = useState(0);
  const [problem, setProblem] = useState("");
  const pending = create.isPending || update.isPending;
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const groupName = (id: number) => menu.modifierGroups.find((g) => g.id === id)?.name ?? "";
  const moveGroup = (i: number, step: -1 | 1) => setGroupIds((all) => {
    const next = [...all];
    [next[i], next[i + step]] = [next[i + step]!, next[i]!];
    return next;
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const basePriceCents = parseRand(form.price);
    const promoPriceCents = form.promo.trim() ? parseRand(form.promo) : null;
    if (basePriceCents === null || (form.promo.trim() && promoPriceCents === null))
      return setProblem("Enter prices in rand, for example 45 or 45.50.");
    setProblem("");
    const { price: _price, promo: _promo, ...rest } = form;
    const data = {
      ...rest, basePriceCents, promoPriceCents, imageUrl, galleryUrls, modifierGroupIds: groupIds,
      ingredients: list(form.ingredients), allergens: list(form.allergens), dietary: list(form.dietary),
      portionInfo: form.portionInfo || null,
    };
    if (dish) update.mutate({ id: dish.id, data });
    else create.mutate({ data });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <h2 className="text-2xl font-bold">{dish ? "Edit dish" : "New dish"}</h2>
      <Field label="Name">
        <input className={field} value={form.name} maxLength={100} required onChange={(e) => set("name", e.target.value)} data-testid="input-dish-name" />
      </Field>
      <Field label="Description">
        <textarea className={area} value={form.description} maxLength={1000} required onChange={(e) => set("description", e.target.value)} data-testid="input-dish-description" />
      </Field>
      <Field label="Category or subcategory">
        <select className={field} value={form.categoryId || ""} required onChange={(e) => set("categoryId", Number(e.target.value))} data-testid="select-dish-category">
          <option value="" disabled>Choose one</option>
          {menu.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {categoryLabel(c, menu.categories)}{c.isOwn ? "" : " (marketplace)"}{c.isActive ? "" : " (hidden)"}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Price (R)">
          <input className={field} inputMode="decimal" value={form.price} required onChange={(e) => set("price", e.target.value)} data-testid="input-dish-price" />
        </Field>
        <Field label="Promo price (R)" hint="Leave empty for none.">
          <input className={field} inputMode="decimal" value={form.promo} onChange={(e) => set("promo", e.target.value)} />
        </Field>
        <Field label="Prep time (min)">
          <input className={field} type="number" min={1} max={600} required value={form.prepMinutes} onChange={(e) => set("prepMinutes", Number(e.target.value))} />
        </Field>
      </div>
      <PhotoFields main={imageUrl} extra={galleryUrls} onMain={setImageUrl} onExtra={setGalleryUrls} onBusy={(busy) => setUploading((n) => n + (busy ? 1 : -1))} />
      <Field label="Ingredients" hint="Separate with commas.">
        <input className={field} value={form.ingredients} onChange={(e) => set("ingredients", e.target.value)} />
      </Field>
      <Field label="Allergens" hint="Separate with commas.">
        <input className={field} value={form.allergens} onChange={(e) => set("allergens", e.target.value)} />
      </Field>
      <Field label="Dietary information" hint="For example: Vegetarian, Halal.">
        <input className={field} value={form.dietary} onChange={(e) => set("dietary", e.target.value)} />
      </Field>
      <Field label="Portion information">
        <input className={field} value={form.portionInfo} maxLength={200} onChange={(e) => set("portionInfo", e.target.value)} />
      </Field>
      <fieldset>
        <legend className="font-semibold">Option groups</legend>
        {menu.modifierGroups.length === 0 ? (
          <p className="text-sm text-muted-foreground">Create sizes, sides or extras in the Option groups tab, then attach them here.</p>
        ) : null}
        <ol>
          {groupIds.map((id, i) => (
            <li key={id} className="flex items-center gap-2 py-1">
              <span className="min-w-0 flex-1 break-words">{i + 1}. {groupName(id)}</span>
              <button type="button" className={smallButton} aria-label={`Move ${groupName(id)} up`} disabled={i === 0} onClick={() => moveGroup(i, -1)}><ArrowUp className="size-4" /></button>
              <button type="button" className={smallButton} aria-label={`Move ${groupName(id)} down`} disabled={i === groupIds.length - 1} onClick={() => moveGroup(i, 1)}><ArrowDown className="size-4" /></button>
              <button type="button" className={smallButton} onClick={() => setGroupIds((all) => all.filter((x) => x !== id))}>Detach</button>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          {menu.modifierGroups.filter((g) => !groupIds.includes(g.id)).map((g) => (
            <button key={g.id} type="button" className={smallButton} onClick={() => setGroupIds((all) => [...all, g.id])}>
              <Plus className="size-4" /> {g.name}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-x-6">
        <Check label="Published on your storefront" checked={form.isPublished} onChange={(v) => set("isPublished", v)} />
        <Check label="Available to order" checked={form.isAvailable} onChange={(v) => set("isAvailable", v)} />
      </div>
      <Problem error={problem || create.error || update.error} />
      <div className="flex gap-2">
        <button type="submit" className={btn.primary} disabled={pending || uploading > 0} data-testid="button-save-dish">{pending ? "Saving..." : "Save dish"}</button>
        <button type="button" className={btn.outline} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export function Dishes({ menu }: { menu: VendorMenu }) {
  const apply = useApplyMenu();
  const availability = useSetVendorProductAvailability({ mutation: { onSuccess: apply } });
  const remove = useDeleteVendorProduct({ mutation: { onSuccess: (m) => { apply(m); setDeleting(null); } } });
  const [editing, setEditing] = useState<VendorProduct | "new" | null>(null);
  const [deleting, setDeleting] = useState<VendorProduct | null>(null);

  if (editing) return <DishForm menu={menu} dish={editing === "new" ? null : editing} onDone={() => setEditing(null)} />;

  return (
    <div className="space-y-3">
      <button type="button" className={btn.primary} onClick={() => setEditing("new")} data-testid="button-new-dish">
        <Plus className="size-4" /> New dish
      </button>
      <Problem error={availability.error} />
      {menu.products.length === 0 ? (
        <EmptyState title="No dishes yet" body="Add your first dish. It stays a draft until you publish it." />
      ) : (
        menu.products.map((p) => {
          const category = menu.categories.find((c) => c.id === p.categoryId);
          const parent = menu.categories.find((c) => c.id === category?.parentId);
          const hidden = category?.isActive === false || parent?.isActive === false;
          return (
            <article key={p.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3" data-testid={`row-dish-${p.id}`}>
              <Photo src={p.imageUrl} alt="" tone={p.id} className="size-20 shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 basis-40">
                <h3 className="break-words text-lg font-bold">{p.name}</h3>
                <p className="text-sm text-muted-foreground">
                  {formatRand(p.promoPriceCents ?? p.basePriceCents)}, {p.isPublished ? "published" : "draft"}
                  {hidden ? ", hidden with its category" : ""}
                </p>
              </div>
              <Check label="Available" checked={p.isAvailable} disabled={availability.isPending}
                onChange={(isAvailable) => availability.mutate({ id: p.id, data: { isAvailable } })} />
              <button type="button" className={smallButton} onClick={() => setEditing(p)}>Edit</button>
              <button type="button" className={smallButton} onClick={() => { remove.reset(); setDeleting(p); }}>Delete</button>
            </article>
          );
        })
      )}
      <ConfirmDelete
        open={!!deleting}
        title="Delete this dish?"
        body={`${deleting?.name ?? ""} and its photos will be removed. To take it off sale for a while, untick Available instead.`}
        pending={remove.isPending}
        error={remove.error}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate({ id: deleting.id })}
      />
    </div>
  );
}
