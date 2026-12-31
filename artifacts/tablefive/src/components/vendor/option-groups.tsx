import { useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import {
  useCreateVendorModifierGroup, useDeleteVendorModifierGroup, useSetVendorOptionAvailability,
  useUpdateVendorModifierGroup, type VendorMenu, type VendorModifierGroup,
} from "@workspace/api-client-react";
import { EmptyState, btn } from "@/components/states";
import { formatRand } from "@/lib/format";
import { Check, ConfirmDelete, Field, Problem, field, parseRand, randText, smallButton, useApplyMenu } from "./shared";

type Row = { key: number; id?: number; name: string; price: string; isDefault: boolean; isAvailable: boolean };

function GroupForm({ group, onDone }: { group: VendorModifierGroup | null; onDone: () => void }) {
  const apply = useApplyMenu();
  const options = { mutation: { onSuccess: (m: VendorMenu) => { apply(m); onDone(); } } };
  const create = useCreateVendorModifierGroup(options);
  const update = useUpdateVendorModifierGroup(options);
  const nextKey = useRef(-1);
  const blank = (): Row => ({ key: nextKey.current--, name: "", price: "0", isDefault: false, isAvailable: true });
  const [name, setName] = useState(group?.name ?? "");
  const [description, setDescription] = useState(group?.description ?? "");
  const [min, setMin] = useState(group?.minSelect ?? 0);
  const [max, setMax] = useState(group?.maxSelect ?? 1);
  const [isActive, setActive] = useState(group?.isActive ?? true);
  const [rows, setRows] = useState<Row[]>(() =>
    group?.options.map((o) => ({ ...o, key: o.id, price: randText(o.priceDeltaCents) })) ?? [blank()]);
  const [problem, setProblem] = useState("");
  const pending = create.isPending || update.isPending;

  const patch = (key: number, value: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...value } : r)));
  const move = (index: number, step: -1 | 1) => setRows((all) => {
    const next = [...all];
    [next[index], next[index + step]] = [next[index + step]!, next[index]!];
    return next;
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const prices = rows.map((r) => parseRand(r.price));
    if (prices.includes(null)) return setProblem("Enter each extra price in rand, for example 0 or 12.50.");
    setProblem("");
    const data = {
      name, description: description || null, minSelect: min, maxSelect: max, isActive,
      options: rows.map((r, i) => ({
        id: r.id, name: r.name, priceDeltaCents: prices[i]!, isDefault: r.isDefault, isAvailable: r.isAvailable,
      })),
    };
    if (group) update.mutate({ id: group.id, data });
    else create.mutate({ data });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <h2 className="text-2xl font-bold">{group ? "Edit option group" : "New option group"}</h2>
      <Field label="Group name" hint="For example: Choose your size, Toppings, Sides.">
        <input className={field} value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} data-testid="input-group-name" />
      </Field>
      <Field label="Description (optional)">
        <input className={field} value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Minimum choices" hint="0 makes it optional.">
          <input className={field} type="number" min={0} max={30} required value={min} onChange={(e) => setMin(Number(e.target.value))} />
        </Field>
        <Field label="Maximum choices" hint="1 means single choice.">
          <input className={field} type="number" min={1} max={30} required value={max} onChange={(e) => setMax(Number(e.target.value))} />
        </Field>
      </div>
      <Check label="Show this group to customers" checked={isActive} onChange={setActive} />
      <fieldset className="space-y-2">
        <legend className="mb-1 font-semibold">Options, in display order</legend>
        {rows.map((r, i) => (
          <div key={r.key} className="space-y-2 rounded-2xl border border-border bg-card p-3">
            <div className="grid grid-cols-[1fr_7rem] gap-2">
              <input className={field} aria-label={`Option ${i + 1} name`} placeholder="Option name" value={r.name} maxLength={60} required onChange={(e) => patch(r.key, { name: e.target.value })} data-testid={`input-option-name-${i}`} />
              <input className={field} aria-label={`Option ${i + 1} extra price in rand`} inputMode="decimal" value={r.price} required onChange={(e) => patch(r.key, { price: e.target.value })} />
            </div>
            <div className="flex flex-wrap items-center gap-x-4">
              <Check label="Selected by default" checked={r.isDefault} onChange={(isDefault) => patch(r.key, { isDefault })} />
              <Check label="Available" checked={r.isAvailable} onChange={(isAvailable) => patch(r.key, { isAvailable })} />
              <span className="ml-auto flex gap-1">
                <button type="button" className={smallButton} aria-label="Move option up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-4" /></button>
                <button type="button" className={smallButton} aria-label="Move option down" disabled={i === rows.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-4" /></button>
                <button type="button" className={smallButton} aria-label="Remove option" disabled={rows.length === 1} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}><Trash2 className="size-4" /></button>
              </span>
            </div>
          </div>
        ))}
        <button type="button" className={smallButton} disabled={rows.length >= 30} onClick={() => setRows((all) => [...all, blank()])}>
          <Plus className="size-4" /> Add option
        </button>
        <p className="text-sm text-muted-foreground">Prices are what the option adds, in rand. 0 means included.</p>
      </fieldset>
      <Problem error={problem || create.error || update.error} />
      <div className="flex gap-2">
        <button type="submit" className={btn.primary} disabled={pending} data-testid="button-save-group">{pending ? "Saving..." : "Save group"}</button>
        <button type="button" className={btn.outline} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export function OptionGroups({ menu }: { menu: VendorMenu }) {
  const apply = useApplyMenu();
  const availability = useSetVendorOptionAvailability({ mutation: { onSuccess: apply } });
  const remove = useDeleteVendorModifierGroup({ mutation: { onSuccess: (m) => { apply(m); setDeleting(null); } } });
  const [editing, setEditing] = useState<VendorModifierGroup | "new" | null>(null);
  const [deleting, setDeleting] = useState<VendorModifierGroup | null>(null);

  if (editing) return <GroupForm group={editing === "new" ? null : editing} onDone={() => setEditing(null)} />;

  return (
    <div className="space-y-4">
      <button type="button" className={btn.primary} onClick={() => setEditing("new")} data-testid="button-new-group">
        <Plus className="size-4" /> New option group
      </button>
      <Problem error={availability.error} />
      {menu.modifierGroups.length === 0 ? (
        <EmptyState title="No option groups yet" body="Create sizes, toppings, sides or sauces once, then attach them to any dish." />
      ) : (
        menu.modifierGroups.map((g) => (
          <section key={g.id} className="rounded-2xl border border-border bg-card p-4" data-testid={`row-group-${g.id}`}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="min-w-0 flex-1 basis-40 break-words text-xl font-bold">{g.name}</h3>
              <button type="button" className={smallButton} onClick={() => setEditing(g)}>Edit</button>
              <button type="button" className={smallButton} onClick={() => { remove.reset(); setDeleting(g); }}>Delete</button>
            </div>
            <p className="text-sm text-muted-foreground">
              Choose {g.minSelect} to {g.maxSelect}, used on {g.productCount} {g.productCount === 1 ? "dish" : "dishes"}{g.isActive ? "" : ", hidden"}
            </p>
            <ul className="mt-2 divide-y divide-border">
              {g.options.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 break-words">{o.name} <span className="text-muted-foreground">+{formatRand(o.priceDeltaCents)}</span></span>
                  <Check label="Available" checked={o.isAvailable} disabled={availability.isPending}
                    onChange={(isAvailable) => availability.mutate({ id: o.id, data: { isAvailable } })} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      <ConfirmDelete
        open={!!deleting}
        title="Delete this option group?"
        body={`${deleting?.name ?? ""} will be removed from every dish that uses it.`}
        pending={remove.isPending}
        error={remove.error}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate({ id: deleting.id })}
      />
    </div>
  );
}
