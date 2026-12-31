import { useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  useCreateVendorCategory, useReorderVendorCategories, useUpdateVendorCategory,
  type VendorCategory, type VendorMenu,
} from "@workspace/api-client-react";
import { EmptyState, btn } from "@/components/states";
import { Field, Problem, categoryLabel, field, smallButton, useApplyMenu } from "./shared";

function CategoryForm({ menu, category, onDone }: { menu: VendorMenu; category: VendorCategory | null; onDone: () => void }) {
  const apply = useApplyMenu();
  const options = { mutation: { onSuccess: (m: VendorMenu) => { apply(m); onDone(); } } };
  const create = useCreateVendorCategory(options);
  const update = useUpdateVendorCategory(options);
  const [name, setName] = useState(category?.name ?? "");
  const [parentId, setParentId] = useState(category?.parentId ?? null);
  const hasChildren = !!category && menu.categories.some((c) => c.parentId === category.id);
  const parents = menu.categories.filter((c) => c.parentId === null && c.id !== category?.id);
  const pending = create.isPending || update.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const data = { name, parentId, isActive: category?.isActive ?? true };
    if (category) update.mutate({ id: category.id, data });
    else create.mutate({ data }, { onSuccess: () => setName("") });
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={category ? "Name" : "New category"}>
          <input className={field} value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} data-testid="input-category-name" />
        </Field>
        <Field label="Inside" hint={hasChildren ? "Has subcategories, so it stays at the top level." : undefined}>
          <select className={field} value={parentId ?? ""} disabled={hasChildren} onChange={(e) => setParentId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Top level</option>
            {parents.map((c) => (
              <option key={c.id} value={c.id}>{c.name}{c.isOwn ? "" : " (marketplace)"}</option>
            ))}
          </select>
        </Field>
      </div>
      <Problem error={create.error ?? update.error} />
      <div className="flex gap-2">
        <button type="submit" className={btn.primary} disabled={pending} data-testid="button-save-category">
          {pending ? "Saving..." : category ? "Save" : "Add category"}
        </button>
        {category ? <button type="button" className={btn.outline} onClick={onDone}>Cancel</button> : null}
      </div>
    </form>
  );
}

export function Categories({ menu }: { menu: VendorMenu }) {
  const apply = useApplyMenu();
  const options = { mutation: { onSuccess: apply } };
  const update = useUpdateVendorCategory(options);
  const reorder = useReorderVendorCategories(options);
  const [editing, setEditing] = useState<number | null>(null);
  const own = menu.categories.filter((c) => c.isOwn);

  // Siblings share a parent; only they swap places.
  const siblings = (c: VendorCategory) => own.filter((o) => o.parentId === c.parentId);
  const move = (c: VendorCategory, step: -1 | 1) => {
    const group = siblings(c);
    const other = group[group.indexOf(c) + step];
    if (!other) return;
    reorder.mutate({ data: { ids: own.map((o) => (o.id === c.id ? other.id : o.id === other.id ? c.id : o.id)) } });
  };
  const parentIds = [...new Set(own.map((c) => c.parentId))];
  const rows = [
    ...own.filter((c) => c.parentId === null).flatMap((c) => [c, ...own.filter((s) => s.parentId === c.id)]),
    ...own.filter((c) => parentIds.includes(c.parentId) && c.parentId !== null && !own.some((o) => o.id === c.parentId)),
  ];

  return (
    <div className="space-y-4">
      <CategoryForm menu={menu} category={null} onDone={() => {}} />
      <p className="text-sm text-muted-foreground">
        Hiding a category also hides its dishes and subcategories from customers. Marketplace categories can be used for dishes but only admins change them.
      </p>
      <Problem error={update.error ?? reorder.error} />
      {rows.length === 0 ? (
        <EmptyState title="No categories of your own yet" body="Add one above, or file dishes under a marketplace category." />
      ) : (
        <ul className="space-y-2">
          {rows.map((c) => (
            <li key={c.id} className={c.parentId ? "ml-6" : undefined} data-testid={`row-category-${c.id}`}>
              {editing === c.id ? (
                <CategoryForm menu={menu} category={c} onDone={() => setEditing(null)} />
              ) : (
                <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-3">
                  <p className="min-w-0 flex-1 basis-40 break-words font-semibold">
                    {categoryLabel(c, menu.categories)}
                    <span className="block text-sm font-normal text-muted-foreground">
                      {c.productCount} {c.productCount === 1 ? "dish" : "dishes"}{c.isActive ? "" : ", hidden"}
                    </span>
                  </p>
                  <button type="button" className={smallButton} aria-label={`Move ${c.name} up`} disabled={reorder.isPending || siblings(c)[0] === c} onClick={() => move(c, -1)}>
                    <ArrowUp className="size-4" />
                  </button>
                  <button type="button" className={smallButton} aria-label={`Move ${c.name} down`} disabled={reorder.isPending || siblings(c).at(-1) === c} onClick={() => move(c, 1)}>
                    <ArrowDown className="size-4" />
                  </button>
                  <button type="button" className={smallButton} onClick={() => setEditing(c.id)}>Edit</button>
                  <button type="button" className={smallButton} disabled={update.isPending}
                    onClick={() => update.mutate({ id: c.id, data: { name: c.name, parentId: c.parentId, isActive: !c.isActive } })}>
                    {c.isActive ? "Hide" : "Show"}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
