import { useEffect } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod/v4";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Truck } from "lucide-react";
import {
  getGetVendorStoreDeliveryRulesQueryKey,
  useGetVendorStoreDeliveryRules,
  useSaveVendorStoreDeliveryRules,
} from "@workspace/api-client-react";
import type { StoreDeliveryRuleInput } from "@workspace/api-client-react";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Bone, ErrorState, btn } from "@/components/states";
import { errorMessage, formatRand } from "@/lib/format";
import { useSession } from "@/hooks/use-session";

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const windowSchema = z.object({
  dayOfWeek: z.coerce.number().int().min(0).max(6),
  startLocalTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  endLocalTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  deliveryAllowed: z.boolean(),
  radiusMeters: z.union([z.number().min(100).max(500000), z.null()]),
  deliveryFeeOverrideCents: z.number().nullable(),
});
const rulesSchema = z.object({
  collectionEnabled: z.boolean(),
  deliveryEnabled: z.boolean(),
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  minimumOrderCents: z.coerce.number().min(0).max(10000000),
  baseDeliveryFeeCents: z.coerce.number().min(0).max(10000000),
  freeDeliveryThresholdCents: z.number().nullable(),
  defaultRadiusMeters: z.coerce.number().min(100).max(500000),
  windows: z.array(windowSchema).max(56),
}).superRefine((value, context) => {
  if (!value.collectionEnabled && !value.deliveryEnabled) {
    context.addIssue({ code: "custom", path: ["collectionEnabled"], message: "Enable collection, delivery, or both." });
  }
  if (value.deliveryEnabled && (value.latitude === null || value.longitude === null)) {
    context.addIssue({ code: "custom", path: ["latitude"], message: "Set the private kitchen coordinates before enabling delivery." });
  }
  if (value.deliveryEnabled && !value.windows.some((window) => window.deliveryAllowed)) {
    context.addIssue({ code: "custom", path: ["windows"], message: "Add at least one window where delivery is allowed." });
  }
  if (!value.deliveryEnabled && value.windows.some((window) => window.deliveryAllowed)) {
    context.addIssue({ code: "custom", path: ["windows"], message: "Turn delivery on or mark each window as paused." });
  }
});
type RulesForm = z.infer<typeof rulesSchema>;
const inputClass = "min-h-11 w-full rounded-xl border border-input bg-background px-3 text-base";
const toRand = (cents: number) => Number((cents / 100).toFixed(2));
const toCents = (value: string) => Math.max(0, Math.round(Number(value || 0) * 100));
const emptyWindow = () => ({
  dayOfWeek: 1, startLocalTime: "11:00", endLocalTime: "14:00",
  deliveryAllowed: true, radiusMeters: null as number | null, deliveryFeeOverrideCents: null as number | null,
});

export function DeliveryRulesPanel() {
  const { isLoaded, isSignedIn } = useSession();
  const queryClient = useQueryClient();
  const rulesQuery = useGetVendorStoreDeliveryRules({
    query: {
      enabled: isLoaded && isSignedIn,
      queryKey: getGetVendorStoreDeliveryRulesQueryKey(),
      retry: 1,
    },
  });
  const saveRules = useSaveVendorStoreDeliveryRules();
  const form = useForm<RulesForm>({
    resolver: zodResolver(rulesSchema),
    defaultValues: {
      collectionEnabled: true, deliveryEnabled: false, latitude: null, longitude: null,
      minimumOrderCents: 0, baseDeliveryFeeCents: 0, freeDeliveryThresholdCents: null,
      defaultRadiusMeters: 3000, windows: [],
    },
  });
  const { reset } = form;
  const windows = useFieldArray({ control: form.control, name: "windows" });
  const featureEnabled = rulesQuery.data?.featureEnabled === true;

  useEffect(() => {
    const result = rulesQuery.data;
    if (!result) return;
    const existing = result.settings;
    const legacy = result.legacySettings;
    reset({
      collectionEnabled: existing?.collectionEnabled ?? legacy.offersCollection,
      deliveryEnabled: existing?.deliveryEnabled ?? legacy.offersDelivery,
      latitude: existing?.latitude ?? null,
      longitude: existing?.longitude ?? null,
      minimumOrderCents: existing?.minimumOrderCents ?? 0,
      baseDeliveryFeeCents: existing?.baseDeliveryFeeCents ?? legacy.deliveryFeeCents,
      freeDeliveryThresholdCents: existing?.freeDeliveryThresholdCents ?? null,
      defaultRadiusMeters: existing?.defaultRadiusMeters ?? Math.max(100, (legacy.deliveryRadiusKm ?? 3) * 1000),
      windows: result.windows.map(({ dayOfWeek, startLocalTime, endLocalTime, deliveryAllowed, radiusMeters, deliveryFeeOverrideCents }) => ({
        dayOfWeek, startLocalTime, endLocalTime, deliveryAllowed, radiusMeters, deliveryFeeOverrideCents,
      })),
    });
  }, [rulesQuery.data, reset]);

  if (rulesQuery.isLoading) return <div className="mt-8 space-y-3" role="status" aria-label="Loading delivery settings"><Bone className="h-12" /><Bone className="h-56" /></div>;
  if (rulesQuery.isError || !rulesQuery.data) return <div className="mt-8"><ErrorState title="Delivery settings did not load" onRetry={() => void rulesQuery.refetch()} /></div>;

  const submit = (values: RulesForm) => {
    const payload: StoreDeliveryRuleInput = {
      ...values,
      latitude: values.latitude === null ? null : Number(values.latitude),
      longitude: values.longitude === null ? null : Number(values.longitude),
      windows: values.windows.map((window) => ({
        ...window,
        dayOfWeek: Number(window.dayOfWeek),
        radiusMeters: window.radiusMeters,
      })),
    };
    saveRules.mutate({ data: payload }, {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getGetVendorStoreDeliveryRulesQueryKey() });
      },
    });
  };

  return (
    <section className="mt-8 overflow-hidden rounded-3xl border border-border bg-card" aria-labelledby="delivery-rules-title" data-testid="section-vendor-delivery-rules">
      <div className="border-b border-border bg-secondary/35 p-5 md:p-6">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary"><Truck className="size-5" aria-hidden="true" /></span>
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Fulfilment controls</p>
            <h3 id="delivery-rules-title" className="mt-1 font-display text-2xl font-extrabold">Delivery rules</h3>
            <p className="mt-1 text-sm text-muted-foreground">Set when your kitchen delivers, where you deliver, and what each run costs. Times use South African time.</p>
          </div>
        </div>
      </div>
      {!featureEnabled ? (
        <div className="p-5 md:p-6" role="status" data-testid="status-delivery-rules-inactive">
          <p className="font-semibold">Time-based delivery is not activated yet.</p>
          <p className="mt-1 text-sm text-muted-foreground">Your existing collection and delivery settings remain in use. Nothing on this screen has been saved as an active delivery rule.</p>
          <p className="mt-3 text-sm text-muted-foreground">Current legacy setup: {rulesQuery.data.legacySettings.offersCollection ? "collection" : "no collection"}{rulesQuery.data.legacySettings.offersDelivery ? ` · delivery from ${formatRand(rulesQuery.data.legacySettings.deliveryFeeCents)}` : " · delivery off"}.</p>
        </div>
      ) : (
        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)} onChange={() => { if (saveRules.isSuccess || saveRules.isError) saveRules.reset(); }} className="space-y-6 p-5 md:p-6" data-testid="form-vendor-delivery-rules">
            {rulesQuery.data.settings ? <p className="rounded-xl border border-teal/30 bg-teal/10 px-4 py-3 text-sm" role="status" data-testid="status-versioned-delivery-active">Version {rulesQuery.data.settings.version} is active. These time-based rules take precedence over the static delivery values in your store profile.</p> : <p className="rounded-xl bg-secondary/50 px-4 py-3 text-sm text-muted-foreground" data-testid="status-legacy-delivery-active">Your current static delivery settings remain in effect until you save a new versioned rule set.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField control={form.control} name="collectionEnabled" render={({ field }) => (
                <FormItem className="flex min-h-14 items-center gap-3 rounded-2xl border border-border p-3">
                  <FormControl><input type="checkbox" checked={field.value} onChange={field.onChange} className="size-5 accent-primary" data-testid="toggle-delivery-collection" /></FormControl>
                  <FormLabel className="!mt-0">Offer collection</FormLabel>
                </FormItem>
              )} />
              <FormField control={form.control} name="deliveryEnabled" render={({ field }) => (
                <FormItem className="flex min-h-14 items-center gap-3 rounded-2xl border border-border p-3">
                  <FormControl><input type="checkbox" checked={field.value} onChange={field.onChange} className="size-5 accent-primary" data-testid="toggle-delivery-enabled" /></FormControl>
                  <FormLabel className="!mt-0">Offer delivery</FormLabel>
                </FormItem>
              )} />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField control={form.control} name="minimumOrderCents" render={({ field }) => (
                <FormItem><FormLabel>Minimum order (R)</FormLabel><FormControl><input type="number" min="0" step="0.01" value={toRand(Number(field.value))} onChange={(event) => field.onChange(toCents(event.target.value))} className={inputClass} data-testid="input-delivery-minimum-order" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="baseDeliveryFeeCents" render={({ field }) => (
                <FormItem><FormLabel>Base delivery fee (R)</FormLabel><FormControl><input type="number" min="0" step="0.01" value={toRand(Number(field.value))} onChange={(event) => field.onChange(toCents(event.target.value))} className={inputClass} data-testid="input-delivery-base-fee" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="freeDeliveryThresholdCents" render={({ field }) => (
                <FormItem><FormLabel>Free delivery from (R)<span className="ml-1 font-normal text-muted-foreground">optional</span></FormLabel><FormControl><input type="number" min="0" step="0.01" value={field.value === null ? "" : toRand(field.value)} onChange={(event) => field.onChange(event.target.value === "" ? null : toCents(event.target.value))} className={inputClass} placeholder="No free-delivery threshold" data-testid="input-delivery-free-threshold" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="defaultRadiusMeters" render={({ field }) => (
                <FormItem><FormLabel>Default delivery radius (metres)</FormLabel><FormControl><input type="number" min="100" max="500000" step="100" {...field} className={inputClass} data-testid="input-delivery-radius" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>

            <fieldset className="rounded-2xl border border-border p-4">
              <legend className="px-1 font-display text-lg font-bold">Private kitchen location</legend>
              <p className="mb-3 text-sm text-muted-foreground">Used only to calculate distance and delivery coverage. These coordinates are not shown to customers.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField control={form.control} name="latitude" render={({ field }) => (
                  <FormItem><FormLabel>Latitude</FormLabel><FormControl><input type="number" step="any" min="-90" max="90" value={field.value ?? ""} onChange={(event) => field.onChange(event.target.value === "" ? null : Number(event.target.value))} className={inputClass} placeholder="-26.2041" data-testid="input-delivery-latitude" /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="longitude" render={({ field }) => (
                  <FormItem><FormLabel>Longitude</FormLabel><FormControl><input type="number" step="any" min="-180" max="180" value={field.value ?? ""} onChange={(event) => field.onChange(event.target.value === "" ? null : Number(event.target.value))} className={inputClass} placeholder="28.0473" data-testid="input-delivery-longitude" /></FormControl><FormMessage /></FormItem>
                )} />
              </div>
            </fieldset>

            <section aria-labelledby="delivery-windows-title">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div><h4 id="delivery-windows-title" className="font-display text-xl font-bold">Delivery windows</h4><p className="mt-1 text-sm text-muted-foreground">Add more than one window on a day. End times earlier than start times run overnight.</p></div>
                <button type="button" onClick={() => windows.append(emptyWindow())} className={btn.outline} data-testid="button-add-delivery-window"><Plus className="size-4" /> Add window</button>
              </div>
              {windows.fields.length === 0 ? <p className="mt-4 rounded-xl bg-secondary/50 p-4 text-sm text-muted-foreground" data-testid="empty-delivery-windows">No delivery windows yet. Add a window to define when delivery is offered.</p> : null}
              <div className="mt-4 space-y-3">
                {windows.fields.map((item, index) => (
                  <article key={item.id} className="rounded-2xl border border-border bg-background p-4" data-testid={`card-delivery-window-${item.id}`}>
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-semibold" data-testid={`text-delivery-window-${index}`}>Window {index + 1}</p>
                      <button type="button" onClick={() => windows.remove(index)} className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold text-destructive hover:bg-destructive/10" aria-label={`Remove window ${index + 1}`} data-testid={`button-remove-delivery-window-${index}`}><Trash2 className="size-4" /> Remove</button>
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <FormField control={form.control} name={`windows.${index}.dayOfWeek`} render={({ field }) => (
                        <FormItem><FormLabel>Day</FormLabel><FormControl><select value={field.value} onChange={(event) => field.onChange(Number(event.target.value))} className={inputClass} data-testid={`select-delivery-window-day-${index}`}>{dayNames.map((day, dayIndex) => <option key={day} value={dayIndex}>{day}</option>)}</select></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={form.control} name={`windows.${index}.startLocalTime`} render={({ field }) => (
                        <FormItem><FormLabel>Starts</FormLabel><FormControl><input type="time" {...field} className={inputClass} data-testid={`input-delivery-window-start-${index}`} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={form.control} name={`windows.${index}.endLocalTime`} render={({ field }) => (
                        <FormItem><FormLabel>Ends</FormLabel><FormControl><input type="time" {...field} className={inputClass} data-testid={`input-delivery-window-end-${index}`} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={form.control} name={`windows.${index}.radiusMeters`} render={({ field }) => (
                        <FormItem><FormLabel>Window radius override (m)</FormLabel><FormControl><input type="number" min="100" max="500000" step="100" value={field.value ?? ""} onChange={(event) => field.onChange(event.target.value === "" ? null : Number(event.target.value))} className={inputClass} placeholder="Use store default" data-testid={`input-delivery-window-radius-${index}`} /></FormControl><p className="text-xs text-muted-foreground">Leave blank to use the store default ({form.watch("defaultRadiusMeters")} m).</p><FormMessage /></FormItem>
                      )} />
                      <FormField control={form.control} name={`windows.${index}.deliveryFeeOverrideCents`} render={({ field }) => (
                        <FormItem><FormLabel>Fee override (R)<span className="ml-1 font-normal text-muted-foreground">optional</span></FormLabel><FormControl><input type="number" min="0" step="0.01" value={field.value === null ? "" : toRand(field.value)} onChange={(event) => field.onChange(event.target.value === "" ? null : toCents(event.target.value))} className={inputClass} placeholder="Use base fee" data-testid={`input-delivery-window-fee-${index}`} /></FormControl><FormMessage /></FormItem>
                      )} />
                      <FormField control={form.control} name={`windows.${index}.deliveryAllowed`} render={({ field }) => (
                        <FormItem className="flex min-h-11 items-center gap-3 self-end pb-2"><FormControl><input type="checkbox" checked={field.value} onChange={field.onChange} className="size-5 accent-primary" data-testid={`toggle-delivery-window-allowed-${index}`} /></FormControl><FormLabel className="!mt-0">Delivery allowed</FormLabel></FormItem>
                      )} />
                    </div>
                  </article>
                ))}
              </div>
            </section>
            {form.formState.errors.windows?.message ? <p role="alert" className="text-sm font-medium text-destructive" data-testid="error-delivery-windows">{form.formState.errors.windows.message}</p> : null}
            {saveRules.isError ? <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive" data-testid="error-save-delivery-rules">{errorMessage(saveRules.error, "Delivery rules did not save.")}</p> : null}
            {saveRules.isSuccess ? <p role="status" className="rounded-xl border border-leaf/30 bg-leaf/10 px-4 py-3 text-sm font-semibold" data-testid="status-delivery-rules-saved">Delivery rules saved and active.</p> : null}
            <button type="submit" disabled={saveRules.isPending || windows.fields.length > 56} className={btn.primary} data-testid="button-save-delivery-rules">{saveRules.isPending ? "Saving delivery rules…" : "Save delivery rules"}</button>
          </form>
        </Form>
      )}
    </section>
  );
}
