import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getGetVendorMenuQueryKey } from "@workspace/api-client-react";
import { Photo } from "@/components/food";
import { Bone, ErrorState, btn } from "@/components/states";
import { ImageUploadControl } from "@/components/vendor/photos";
import { DeliveryRulesPanel } from "@/components/vendor/delivery-rules-panel";
import { errorMessage } from "@/lib/format";

type VendorStoreProfile = {
  id: number;
  slug: string;
  name: string;
  description: string;
  businessType: string;
  area: string;
  logoUrl: string | null;
  coverUrl: string | null;
  opensAt: string;
  closesAt: string;
  prepMinutes: number;
  offersDelivery: boolean;
  offersCollection: boolean;
  deliveryFeeCents: number;
  setupStatus: string;
  activatedAt: string | null;
  ownerName: string | null;
  contactEmail: string | null;
  whatsappNumber: string | null;
  physicalAddress: string | null;
  serviceArea: string | null;
  openingDays: string[] | null;
  deliveryRadiusKm: number | null;
  status: string;
};

const STORE_KEY = ["vendor-store-profile"] as const;
const inputClass = "min-h-11 w-full rounded-xl border border-input bg-card px-3 text-base";
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

async function fetchStore(): Promise<VendorStoreProfile> {
  const response = await fetch("/api/vendor/store");
  const body = await response.json().catch(() => ({})) as VendorStoreProfile & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Store profile did not load.");
  return body;
}

export function StoreProfilePanel() {
  const queryClient = useQueryClient();
  const store = useQuery({ queryKey: STORE_KEY, queryFn: fetchStore });
  const [form, setForm] = useState<VendorStoreProfile | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (store.data && !form) setForm(store.data);
  }, [store.data, form]);

  const save = useMutation({
    mutationFn: async (next: VendorStoreProfile) => {
      const response = await fetch("/api/vendor/store", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const body = await response.json().catch(() => ({})) as VendorStoreProfile & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Store details did not save.");
      return body;
    },
    onSuccess: (updated) => {
      setForm(updated);
      setSaved(true);
      queryClient.setQueryData(STORE_KEY, updated);
      void queryClient.invalidateQueries({ queryKey: getGetVendorMenuQueryKey() });
    },
  });

  if (store.isLoading) return <Bone className="h-72 rounded-2xl" />;
  if (store.isError || !form) return <ErrorState title="Your store profile did not load" onRetry={() => void store.refetch()} />;

  const update = <K extends keyof VendorStoreProfile>(key: K, value: VendorStoreProfile[K]) => {
    setSaved(false);
    setForm((current) => (current ? { ...current, [key]: value } : current));
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaved(false);
    save.mutate(form);
  };

  return (
    <div className="space-y-8">
      <section className="grid gap-6 border-b border-border pb-6 sm:grid-cols-2" aria-label="Store images">
        <div>
          <h2 className="text-lg font-bold">Store logo</h2>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Photo src={form.logoUrl} alt="Store logo preview" tone={0} className="size-20 rounded-xl" />
            <ImageUploadControl
              label={form.logoUrl ? "Replace logo" : "Add logo"}
              onPick={(url) => { update("logoUrl", url); void queryClient.invalidateQueries({ queryKey: STORE_KEY }); }}
              testId="input-vendor-logo"
              uploadPath="/api/vendor/logo"
            />
          </div>
        </div>
        <div>
          <h2 className="text-lg font-bold">Cover photograph</h2>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Photo src={form.coverUrl} alt="Store cover preview" tone={1} className="h-20 w-36 rounded-xl" />
            <ImageUploadControl
              label={form.coverUrl ? "Replace cover" : "Add cover"}
              onPick={(url) => { update("coverUrl", url); void queryClient.invalidateQueries({ queryKey: STORE_KEY }); }}
              testId="input-vendor-cover"
              uploadPath="/api/vendor/cover"
            />
          </div>
        </div>
      </section>

      <form onSubmit={onSubmit} className="space-y-5" data-testid="form-vendor-store-profile">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block font-semibold">Store name</span>
            <input required minLength={2} maxLength={100} value={form.name} onChange={(e) => update("name", e.target.value)} className={inputClass} />
          </label>
          <label className="block">
            <span className="mb-1 block font-semibold">Business type</span>
            <input required minLength={2} maxLength={80} value={form.businessType} onChange={(e) => update("businessType", e.target.value)} className={inputClass} />
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block font-semibold">Description</span>
          <textarea required minLength={20} maxLength={1000} rows={3} value={form.description} onChange={(e) => update("description", e.target.value)} className={`${inputClass} py-2`} />
        </label>
        <label className="block">
          <span className="mb-1 block font-semibold">Area or campus</span>
          <input required minLength={2} maxLength={100} value={form.area} onChange={(e) => update("area", e.target.value)} className={inputClass} />
        </label>

        <section className="grid gap-4 border-t border-border pt-5 sm:grid-cols-2" aria-label="Contact and location">
          <label className="block"><span className="mb-1 block font-semibold">Owner or manager</span><input minLength={2} maxLength={120} value={form.ownerName ?? ""} onChange={(e) => update("ownerName", e.target.value)} className={inputClass} /></label>
          <label className="block"><span className="mb-1 block font-semibold">Contact email</span><input type="email" value={form.contactEmail ?? ""} onChange={(e) => update("contactEmail", e.target.value)} className={inputClass} /></label>
          <label className="block"><span className="mb-1 block font-semibold">WhatsApp number</span><input type="tel" placeholder="+27821234567" value={form.whatsappNumber ?? ""} onChange={(e) => update("whatsappNumber", e.target.value)} className={inputClass} /></label>
          <label className="block"><span className="mb-1 block font-semibold">Additional service area</span><input maxLength={200} value={form.serviceArea ?? ""} onChange={(e) => update("serviceArea", e.target.value)} className={inputClass} /></label>
          <label className="block sm:col-span-2"><span className="mb-1 block font-semibold">Physical business address</span><textarea minLength={5} maxLength={300} rows={3} value={form.physicalAddress ?? ""} onChange={(e) => update("physicalAddress", e.target.value)} className={`${inputClass} h-auto py-2`} /></label>
        </section>

        <fieldset className="rounded-2xl border border-border p-4">
          <legend className="px-1 font-display text-lg font-bold">Opening days</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {DAYS.map((day) => <label key={day} className="inline-flex min-h-11 items-center gap-2 font-medium"><input type="checkbox" className="size-5 accent-primary" checked={form.openingDays?.includes(day) ?? false} onChange={(e) => {
              const current = form.openingDays ?? [];
              update("openingDays", e.target.checked ? [...current, day] : current.filter((item) => item !== day));
            }} />{day}</label>)}
          </div>
        </fieldset>

        <fieldset className="rounded-2xl border border-border p-4">
          <legend className="px-1 font-display text-lg font-bold">Operating hours &amp; fulfilment</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1 block font-semibold">Opens at</span>
              <input required type="time" value={form.opensAt} onChange={(e) => update("opensAt", e.target.value)} className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold">Closes at</span>
              <input required type="time" value={form.closesAt} onChange={(e) => update("closesAt", e.target.value)} className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1 block font-semibold">Prep time (min)</span>
              <input required type="number" min={1} max={600} value={form.prepMinutes} onChange={(e) => update("prepMinutes", Number(e.target.value))} className={inputClass} />
            </label>
          </div>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
            <label className="inline-flex min-h-11 items-center gap-2 font-medium">
              <input type="checkbox" checked={form.offersCollection} onChange={(e) => update("offersCollection", e.target.checked)} className="size-5 accent-primary" />
              Collection
            </label>
            <label className="inline-flex min-h-11 items-center gap-2 font-medium">
              <input type="checkbox" checked={form.offersDelivery} onChange={(e) => update("offersDelivery", e.target.checked)} className="size-5 accent-primary" />
              Delivery
            </label>
          </div>
          {form.offersDelivery ? (
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block font-semibold">Delivery fee (rand)</span>
                <input required type="number" min={0} max={100000} step="0.01" value={form.deliveryFeeCents / 100} onChange={(e) => update("deliveryFeeCents", Math.round(Number(e.target.value) * 100))} className={inputClass} />
              </label>
              <label className="block">
                <span className="mb-1 block font-semibold">Delivery radius (km)</span>
                <input type="number" min={1} max={500} value={form.deliveryRadiusKm ?? ""} onChange={(e) => update("deliveryRadiusKm", e.target.value === "" ? null : Number(e.target.value))} className={inputClass} />
              </label>
            </div>
          ) : null}
        </fieldset>

        {!form.offersDelivery && !form.offersCollection ? (
          <p className="text-sm font-medium text-destructive" role="alert">Choose collection, delivery, or both.</p>
        ) : null}
        {save.isError ? (
          <p className="rounded-xl bg-destructive/10 px-4 py-3 font-medium text-destructive" role="alert">
            {errorMessage(save.error, "Store details did not save.")}
          </p>
        ) : null}
        {saved ? (
          <p className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm font-medium" role="status">
            Store profile saved.
          </p>
        ) : null}
        <button type="submit" disabled={save.isPending || (!form.offersDelivery && !form.offersCollection)} className={btn.primary} data-testid="button-save-store-profile">
          {save.isPending ? "Saving..." : "Save store profile"}
        </button>
      </form>
      <DeliveryRulesPanel />
    </div>
  );
}
