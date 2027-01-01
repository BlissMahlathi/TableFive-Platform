import { useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetVendorApplicationQueryKey,
  usePatchVendorApplicationDraft,
  useSubmitVendorApplication,
  type VendorApplication,
  type VendorApplicationDraft,
  type VendorApplicationInput,
  type VendorApplicationState,
} from "@workspace/api-client-react";
import { btn } from "@/components/states";
import { errorMessage } from "@/lib/format";
import { ApplicationDocuments } from "./application-documents";
import { Field, field } from "./shared";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

const emptyForm: VendorApplicationInput = {
  storeName: "", description: "", businessType: "", area: "",
  opensAt: "09:00", closesAt: "17:00", prepMinutes: 20,
  offersDelivery: false, offersCollection: true, deliveryFeeCents: 0,
  ownerName: "", contactEmail: "", whatsappNumber: "", physicalAddress: "",
  serviceArea: "", openingDays: [], deliveryRadiusKm: null, termsAccepted: false,
};

const steps = [
  ["Business profile", "Tell customers what you sell."],
  ["Contact and location", "How we can reach you and find you."],
  ["Operations", "When and how you fulfil orders."],
  ["Verification", "Required business and food-safety documents."],
  ["Review and submit", "Check everything before sending it."],
] as const;

type Application = VendorApplication | VendorApplicationDraft;

function formFromApplication(initial?: Application): VendorApplicationInput {
  if (!initial) return emptyForm;
  return {
    storeName: initial.storeName ?? "",
    description: initial.description ?? "",
    businessType: initial.businessType ?? "",
    area: initial.area ?? "",
    opensAt: initial.opensAt ?? "09:00",
    closesAt: initial.closesAt ?? "17:00",
    prepMinutes: initial.prepMinutes ?? 20,
    offersDelivery: initial.offersDelivery ?? false,
    offersCollection: initial.offersCollection ?? true,
    deliveryFeeCents: initial.deliveryFeeCents ?? 0,
    ownerName: initial.ownerName ?? "",
    contactEmail: initial.contactEmail ?? "",
    whatsappNumber: initial.whatsappNumber ?? "",
    physicalAddress: initial.physicalAddress ?? "",
    serviceArea: initial.serviceArea ?? "",
    openingDays: initial.openingDays ?? [],
    deliveryRadiusKm: initial.deliveryRadiusKm ?? null,
    termsAccepted: initial.termsAccepted ?? Boolean(initial.termsAcceptedAt),
  };
}

function initialStep(initial?: Application): number {
  const step = initial && "step" in initial ? initial.step : undefined;
  return typeof step === "number" ? Math.min(5, Math.max(1, step)) : 1;
}

function StepError({ error }: { error: string }) {
  return error ? <p className="rounded-xl bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive" role="alert">{error}</p> : null;
}

export function ApplicationWizard({ initial, requirements, documents, reviewMessage, onSaved }: {
  initial?: Application;
  requirements: Array<{
    id: number; label: string; description: string; isRequired: boolean;
    acceptedMimeTypes: string[]; maxBytes: number;
  }>;
  documents: Array<{
    id: number; requirementId: number; fileName: string;
    status: "pending" | "accepted" | "rejected"; reviewMessage: string | null;
  }>;
  reviewMessage?: string | null;
  onSaved?: (application: Application) => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<VendorApplicationInput>(() => formFromApplication(initial));
  const [step, setStep] = useState(() => initialStep(initial));
  const [stepError, setStepError] = useState("");
  const [draftSaved, setDraftSaved] = useState(false);
  const patchDraft = usePatchVendorApplicationDraft();
  const submit = useSubmitVendorApplication();

  const update = <K extends keyof VendorApplicationInput>(key: K, value: VendorApplicationInput[K]) => {
    setDraftSaved(false);
    setStepError("");
    setForm((current) => ({ ...current, [key]: value }));
  };
  const sync = (application: Application) => {
    queryClient.setQueryData<VendorApplicationState>(getGetVendorApplicationQueryKey(), (current) =>
      current ? { ...current, application } : current);
    void queryClient.invalidateQueries({ queryKey: getGetVendorApplicationQueryKey() });
    onSaved?.(application);
  };
  const saveDraft = async (target = step) => {
    const application = await patchDraft.mutateAsync({ data: { ...form, step: target } });
    setStep(target);
    setDraftSaved(true);
    sync(application);
    return application;
  };
  const validateStep = () => {
    if (step === 1 && (form.storeName.trim().length < 2 || form.businessType.trim().length < 2
      || form.description.trim().length < 20 || form.area.trim().length < 2)) {
      return "Complete the business name, category, description, and area.";
    }
    if (step === 2 && ((form.ownerName?.trim().length ?? 0) < 2
      || !form.contactEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.contactEmail)
      || !form.whatsappNumber || !/^\+[1-9]\d{7,14}$/.test(form.whatsappNumber)
      || (form.physicalAddress?.trim().length ?? 0) < 5)) {
      return "Enter the owner, a valid email, international WhatsApp number, and physical address.";
    }
    if (step === 3 && (!form.openingDays?.length || !form.offersCollection && !form.offersDelivery
      || (form.offersDelivery && (!form.deliveryRadiusKm || form.deliveryRadiusKm < 1 || form.deliveryRadiusKm > 500)))) {
      return "Choose opening days and fulfilment options, including a delivery radius when needed.";
    }
    if (step === 5 && form.termsAccepted !== true) return "Accept the vendor terms before submitting.";
    return "";
  };
  const continueStep = () => {
    const error = validateStep();
    if (error) {
      setStepError(error);
      return;
    }
    setStepError("");
    setStep((current) => Math.min(5, current + 1));
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (step !== 5) {
      continueStep();
      return;
    }
    const error = validateStep();
    if (error) {
      setStepError(error);
      return;
    }
    submit.mutate({ data: form }, { onSuccess: sync });
  };

  const renderStep = (): ReactNode => {
    if (step === 1) return (
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name">
            <input required minLength={2} maxLength={100} value={form.storeName} onChange={(e) => update("storeName", e.target.value)} className={field} autoComplete="organization" data-testid="input-application-store-name" />
          </Field>
          <Field label="What do you sell?" hint="Select or describe your food business category.">
            <input required minLength={2} maxLength={80} value={form.businessType} onChange={(e) => update("businessType", e.target.value)} className={field} placeholder="Home kitchen, café, food truck..." data-testid="input-application-business-type" />
          </Field>
        </div>
        <Field label="Business description" hint="At least 20 characters. This becomes your storefront description after approval.">
          <textarea required minLength={20} maxLength={1000} rows={4} value={form.description} onChange={(e) => update("description", e.target.value)} className={`${field} h-auto py-2`} data-testid="input-application-description" />
        </Field>
        <Field label="Where do you operate?" hint="Campus, village, town, or your main service area.">
          <input required minLength={2} maxLength={100} value={form.area} onChange={(e) => update("area", e.target.value)} className={field} placeholder="e.g. Braamfontein" data-testid="input-application-area" />
        </Field>
      </div>
    );
    if (step === 2) return (
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Owner or manager">
            <input required minLength={2} maxLength={120} value={form.ownerName ?? ""} onChange={(e) => update("ownerName", e.target.value)} className={field} autoComplete="name" data-testid="input-application-owner-name" />
          </Field>
          <Field label="Contact email">
            <input required type="email" value={form.contactEmail ?? ""} onChange={(e) => update("contactEmail", e.target.value)} className={field} autoComplete="email" data-testid="input-application-contact-email" />
          </Field>
          <Field label="WhatsApp number" hint="International format, for example +27821234567.">
            <input required type="tel" value={form.whatsappNumber ?? ""} onChange={(e) => update("whatsappNumber", e.target.value)} className={field} autoComplete="tel" data-testid="input-application-whatsapp" />
          </Field>
          <Field label="Additional service area" hint="Optional if your area above is enough.">
            <input maxLength={200} value={form.serviceArea ?? ""} onChange={(e) => update("serviceArea", e.target.value)} className={field} data-testid="input-application-service-area" />
          </Field>
        </div>
        <Field label="Physical business address">
          <textarea required minLength={5} maxLength={300} rows={3} value={form.physicalAddress ?? ""} onChange={(e) => update("physicalAddress", e.target.value)} className={`${field} h-auto py-2`} autoComplete="street-address" data-testid="input-application-physical-address" />
        </Field>
      </div>
    );
    if (step === 3) return (
      <div className="space-y-5">
        <fieldset className="rounded-2xl border border-border p-4">
          <legend className="px-1 font-display text-lg font-bold">Opening days</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {DAYS.map((day) => (
              <label key={day} className="inline-flex min-h-11 items-center gap-2 font-medium">
                <input type="checkbox" className="size-5 accent-primary" checked={form.openingDays?.includes(day) ?? false} onChange={(e) => {
                  const current = form.openingDays ?? [];
                  update("openingDays", e.target.checked ? [...current, day] : current.filter((item) => item !== day));
                }} data-testid={`input-application-day-${day.toLowerCase()}`} />
                {day}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Opens at"><input required type="time" value={form.opensAt} onChange={(e) => update("opensAt", e.target.value)} className={field} data-testid="input-application-opens-at" /></Field>
          <Field label="Closes at"><input required type="time" value={form.closesAt} onChange={(e) => update("closesAt", e.target.value)} className={field} data-testid="input-application-closes-at" /></Field>
          <Field label="Typical prep time (minutes)"><input required type="number" min={1} max={600} value={form.prepMinutes} onChange={(e) => update("prepMinutes", Number(e.target.value))} className={field} data-testid="input-application-prep-minutes" /></Field>
        </div>
        <fieldset className="rounded-2xl border border-border p-4">
          <legend className="px-1 font-display text-lg font-bold">Fulfilment</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-3">
            <label className="inline-flex min-h-11 items-center gap-2 font-medium"><input type="checkbox" checked={form.offersCollection} onChange={(e) => update("offersCollection", e.target.checked)} className="size-5 accent-primary" data-testid="input-application-collection" />Collection</label>
            <label className="inline-flex min-h-11 items-center gap-2 font-medium"><input type="checkbox" checked={form.offersDelivery} onChange={(e) => update("offersDelivery", e.target.checked)} className="size-5 accent-primary" data-testid="input-application-delivery" />Delivery</label>
          </div>
          {form.offersDelivery ? <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Delivery fee (rand)" hint="Enter 0 for free delivery."><input required type="number" min={0} max={100000} step="0.01" value={form.deliveryFeeCents / 100} onChange={(e) => update("deliveryFeeCents", Math.round(Number(e.target.value) * 100))} className={field} data-testid="input-application-delivery-fee" /></Field>
            <Field label="Delivery radius (km)"><input required type="number" min={1} max={500} value={form.deliveryRadiusKm ?? ""} onChange={(e) => update("deliveryRadiusKm", e.target.value === "" ? null : Number(e.target.value))} className={field} data-testid="input-application-delivery-radius" /></Field>
          </div> : null}
        </fieldset>
      </div>
    );
    if (step === 4) return (
      <ApplicationDocuments requirements={requirements} documents={documents} beforeUpload={() => saveDraft(4)} />
    );
    return (
      <div className="space-y-5">
        <p className="text-muted-foreground">Review your application. You can go back to make changes before submitting.</p>
        <dl className="grid gap-x-6 gap-y-3 rounded-2xl border border-border bg-card p-4 text-sm sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Business</dt><dd className="font-semibold">{form.storeName} · {form.businessType}</dd></div>
          <div><dt className="text-muted-foreground">Area</dt><dd className="font-semibold">{form.area}</dd></div>
          <div><dt className="text-muted-foreground">Contact</dt><dd className="font-semibold">{form.ownerName} · {form.contactEmail}</dd></div>
          <div><dt className="text-muted-foreground">WhatsApp</dt><dd className="font-semibold">{form.whatsappNumber}</dd></div>
          <div><dt className="text-muted-foreground">Opening days</dt><dd className="font-semibold">{form.openingDays?.join(", ")}</dd></div>
          <div><dt className="text-muted-foreground">Hours</dt><dd className="font-semibold">{form.opensAt}–{form.closesAt} · {form.prepMinutes} min prep</dd></div>
          <div><dt className="text-muted-foreground">Fulfilment</dt><dd className="font-semibold">{[form.offersCollection ? "Collection" : "", form.offersDelivery ? `Delivery (${form.deliveryRadiusKm} km)` : ""].filter(Boolean).join(" · ")}</dd></div>
        </dl>
        <label className="flex min-h-12 items-start gap-3 rounded-2xl border border-border p-4 font-medium">
          <input type="checkbox" className="mt-1 size-5 accent-primary" checked={form.termsAccepted === true} onChange={(e) => update("termsAccepted", e.target.checked)} data-testid="input-application-terms" />
          <span>I accept the TableFive vendor terms and confirm that the business and verification information is accurate.</span>
        </label>
      </div>
    );
  };

  return (
    <div>
      <div className="mb-6 flex items-center gap-3" aria-label={`Step ${step} of 5`}>
        <span className="rounded-full bg-secondary px-3 py-1 text-sm font-semibold">Step {step} of 5</span>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${step * 20}%` }} /></div>
      </div>
      <div className="mb-6">
        <h2 className="text-2xl font-bold">{steps[step - 1][0]}</h2>
        <p className="mt-1 text-muted-foreground">{steps[step - 1][1]}</p>
      </div>
      <form onSubmit={onSubmit} className="space-y-5" data-testid="form-vendor-application">
        {reviewMessage ? <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4" role="status"><p className="font-semibold">Note from the review team</p><p className="mt-1 whitespace-pre-wrap">{reviewMessage}</p></div> : null}
        {renderStep()}
        <StepError error={stepError} />
        {patchDraft.isError ? <StepError error={errorMessage(patchDraft.error, "Your draft did not save. Try again.")} /> : null}
        {submit.isError ? <StepError error={errorMessage(submit.error, "Your application did not submit. Try again.")} /> : null}
        {draftSaved ? <p className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm font-medium" role="status">Draft saved. You can return to this step later.</p> : null}
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
          {step > 1 ? <button type="button" onClick={() => { setStep((current) => current - 1); setStepError(""); }} className={btn.outline} data-testid="button-application-back">Back</button> : null}
          <button type="button" onClick={() => { void saveDraft().catch(() => undefined); }} disabled={patchDraft.isPending || submit.isPending} className={btn.outline} data-testid="button-save-vendor-application-draft">{patchDraft.isPending ? "Saving..." : "Save draft"}</button>
          <button type="submit" disabled={patchDraft.isPending || submit.isPending} className={btn.primary} data-testid={step === 5 ? "button-submit-vendor-application" : "button-application-continue"}>
            {submit.isPending ? "Submitting..." : step === 5 ? "Submit application" : "Continue"}
          </button>
        </div>
      </form>
      <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><span className="size-2 rounded-full bg-primary" aria-hidden="true" />Your progress is saved as a draft.</p>
    </div>
  );
}
