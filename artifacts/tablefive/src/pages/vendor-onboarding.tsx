import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Redirect } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod/v4";
import {
  getGetVendorPayoutBanksQueryKey,
  getGetVendorPayoutQueryKey,
  getGetVendorMenuQueryKey,
  getGetVendorOnboardingQueryKey,
  useGetVendorPayout,
  useGetVendorPayoutBanks,
  useSetupVendorPayout,
  useValidateVendorPayoutAccount,
  useActivateVendorStore,
  useGetVendorOnboarding,
  useMarkVendorOnboardingReady,
  getGetVendorDirectTransferAccountQueryKey,
  useGetVendorDirectTransferAccount,
  useSaveVendorDirectTransferAccount,
  type DirectTransferAccountInput,
  getListAdminVendorDirectTransferAccountsQueryKey,
  getGetCartQueryKey,
} from "@workspace/api-client-react";
import { StoreProfilePanel } from "@/components/vendor/store-profile";
import { RefundCaseList } from "@/components/refund-cases";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { errorMessage, errorStatus } from "@/lib/format";
import { useSession, useTitle } from "@/hooks/use-session";

const payoutFormSchema = z.object({
  bankCode: z.string().min(3).max(12),
  bankName: z.string().min(1).max(120),
  accountHolderName: z.string().min(2).max(120),
  accountNumber: z.string().regex(/^[0-9 ]{6,24}$/),
  accountType: z.enum(["personal", "business"]),
  documentType: z.enum(["identityNumber", "passportNumber", "businessRegistrationNumber"]).optional(),
  documentNumber: z.string().max(30).optional(),
});

type PayoutFormValues = z.infer<typeof payoutFormSchema>;

function ChecklistItem({ complete, title, description, action }: {
  complete: boolean;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <li className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div><h3 className="font-bold">{title}</h3><p className="mt-1 text-sm text-muted-foreground">{description}</p></div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${complete ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"}`}>{complete ? "Complete" : "Incomplete"}</span>
      </div>
      {action ? <div className="mt-3">{action}</div> : null}
    </li>
  );
}

export default function VendorOnboardingPage() {
  useTitle("Store setup");
  const { isLoaded, isSignedIn } = useSession();
  const queryClient = useQueryClient();
  const onboarding = useGetVendorOnboarding({ query: { enabled: isLoaded && isSignedIn, retry: (count, error) => errorStatus(error) !== 403 && count < 2 } });
  const ready = useMarkVendorOnboardingReady();
  const activate = useActivateVendorStore();
  const payoutState = useGetVendorPayout({
    query: {
      enabled: isLoaded && isSignedIn && Boolean(onboarding.data),
      queryKey: getGetVendorPayoutQueryKey(),
      retry: (count, error) => errorStatus(error) !== 403 && count < 2,
    },
  });
  const directTransfer = useGetVendorDirectTransferAccount({
    query: {
      enabled: isLoaded && isSignedIn && Boolean(onboarding.data),
      queryKey: getGetVendorDirectTransferAccountQueryKey(),
      retry: 1,
    },
  });
  const saveDirectTransfer = useSaveVendorDirectTransferAccount();
  const [transferDetails, setTransferDetails] = useState<DirectTransferAccountInput>({
    bankName: "",
    accountHolderName: "",
    accountNumber: "",
    accountType: "personal",
    branchCode: "",
  });
  useEffect(() => {
    const account = directTransfer.data?.account;
    if (account) setTransferDetails({
      bankName: account.bankName,
      accountHolderName: account.accountHolderName,
      accountNumber: account.accountNumber,
      accountType: account.accountType,
      branchCode: account.branchCode ?? "",
    });
  }, [directTransfer.data?.account]);
  const banks = useGetVendorPayoutBanks({
    query: {
      enabled: payoutState.data?.setupEnabled === true && payoutState.data.canSubmit,
      queryKey: getGetVendorPayoutBanksQueryKey(),
      retry: 1,
    },
  });
  const validatePayout = useValidateVendorPayoutAccount();
  const setupPayout = useSetupVendorPayout();
  const [validatedDetails, setValidatedDetails] = useState<PayoutFormValues | null>(null);
  const payoutForm = useForm<PayoutFormValues>({
    resolver: zodResolver(payoutFormSchema),
    defaultValues: {
      bankCode: "",
      bankName: "",
      accountHolderName: "",
      accountNumber: "",
      accountType: "personal",
      documentType: "identityNumber",
      documentNumber: "",
    },
  });
  if (isLoaded && !isSignedIn) return <Redirect to="/sign-in" />;
  if (onboarding.isError && errorStatus(onboarding.error) === 403) {
    return <EmptyState heading="h1" title="Vendor setup is not available" body="Apply for a vendor account first, or contact support if you already have an application." action={<Link href="/vendor" className={btn.ink}>Back to vendor application</Link>} />;
  }
  if (onboarding.isError) return <ErrorState title="Your store setup did not load" onRetry={() => void onboarding.refetch()} />;
  if (!onboarding.data) return <div className="shell max-w-4xl pt-10" role="status"><Bone className="h-12 w-64" /><Bone className="mt-8 h-72" /></div>;

  const state = onboarding.data;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: getGetVendorOnboardingQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getGetVendorMenuQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getGetVendorPayoutQueryKey() });
    void queryClient.invalidateQueries({ queryKey: getGetVendorPayoutBanksQueryKey() });
  };
  const onValidatePayout = (details: PayoutFormValues) => {
    setValidatedDetails(null);
    validatePayout.mutate({ data: details }, {
      onSuccess: (result) => {
        if (result.verified) setValidatedDetails(details);
      },
    });
  };
  const onSetupPayout = () => {
    if (!validatedDetails) return;
    setupPayout.mutate({ data: validatedDetails }, {
      onSuccess: () => {
        payoutForm.reset();
        setValidatedDetails(null);
        refresh();
      },
    });
  };
  const payout = payoutState.data;
  const payoutVerified = payout?.status === "verified";

  return (
    <div className="shell max-w-5xl pt-8 md:pt-12">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-semibold uppercase tracking-[0.12em] text-primary">Vendor dashboard</p>
          <h1 className="mt-2 text-4xl font-extrabold tracking-tight md:text-5xl">Store setup and activation</h1>
          <p className="mt-3 max-w-2xl text-lg text-muted-foreground">Your application is approved. Complete these steps before your store becomes visible to customers.</p>
        </div>
        <span className="rounded-full bg-secondary px-4 py-2 text-sm font-semibold">{state.setupStatus.replaceAll("_", " ")}</span>
      </div>

      {state.setupStatus === "active" ? <div className="mt-6 rounded-2xl border border-primary/30 bg-primary/5 p-4" role="status">
        <p className="font-bold">Your store is active.</p>
        <p className="mt-1 text-sm text-muted-foreground">Published dishes are now visible on the marketplace.</p>
        <Link href={`/vendors/${state.storeSlug}`} className="mt-3 inline-flex font-semibold text-primary underline underline-offset-4">View your storefront</Link>
      </div> : null}

      <section className="mt-8" aria-labelledby="readiness-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 id="readiness-title" className="text-2xl font-bold">Readiness checklist</h2><p className="mt-1 text-sm text-muted-foreground">The checklist is checked again by the server before activation.</p></div>
          {state.setupStatus !== "active" ? <button type="button" disabled={ready.isPending || activate.isPending} onClick={() => ready.mutate(undefined, { onSuccess: refresh })} className={btn.outline} data-testid="button-vendor-check-readiness">{ready.isPending ? "Checking..." : "Check readiness"}</button> : null}
        </div>
        {state.checklist.missing.length ? <div className="mt-4 rounded-2xl bg-secondary/60 p-4 text-sm" role="status"><p className="font-semibold">Still needed:</p><ul className="mt-2 list-disc pl-5">{state.checklist.missing.map((item) => <li key={item}>{item}</li>)}</ul></div> : <p className="mt-4 rounded-2xl border border-primary/30 bg-primary/5 p-4 font-medium text-primary" role="status">Everything is ready for activation.</p>}
        <ul className="mt-4 grid gap-4 md:grid-cols-2">
          <ChecklistItem complete={state.checklist.profileComplete} title="Business and operations" description="Contact, location, opening days, hours, and fulfilment details." action={<Link href="#store-profile" className="font-semibold text-primary underline underline-offset-4">Edit store profile</Link>} />
          <ChecklistItem complete={state.checklist.menuComplete} title="Published menu" description="At least one available, published dish with pricing and details." action={<Link href="/vendor/menu" className="font-semibold text-primary underline underline-offset-4">Manage menu</Link>} />
          <ChecklistItem complete={state.checklist.payoutVerified} title="Payment setup" description="An approved manual-transfer account or a fully verified Paystack arrangement is required before activation." action={<a href="#direct-transfer-title" className="font-semibold text-primary underline underline-offset-4">Payment setup</a>} />
          <ChecklistItem complete={state.checklist.termsAccepted} title="Vendor terms" description="Your approved application includes acceptance of the vendor terms." />
        </ul>
        {ready.isError ? <p className="mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive" role="alert">{errorMessage(ready.error, "The readiness check did not complete.")}</p> : null}
        {state.setupStatus === "ready_for_activation" ? <div className="mt-6 rounded-2xl border border-primary/30 bg-primary/5 p-5"><p className="font-bold">Ready for activation</p><p className="mt-1 text-sm text-muted-foreground">Activate the store when you are ready to accept orders.</p><button type="button" disabled={activate.isPending} onClick={() => activate.mutate(undefined, { onSuccess: refresh })} className={`${btn.primary} mt-4`} data-testid="button-activate-vendor-store">{activate.isPending ? "Activating..." : "Activate store"}</button>{activate.isError ? <p className="mt-3 text-sm text-destructive" role="alert">{errorMessage(activate.error, "The store did not activate.")}</p> : null}</div> : null}
      </section>

      <section className="mt-10 rounded-3xl border border-border bg-card p-5 md:p-6" aria-labelledby="direct-transfer-title">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">Customer payment setup</p>
        <h2 id="direct-transfer-title" className="mt-2 text-2xl font-bold">Direct bank transfers</h2>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Customers pay your store directly. These account details are shared only with a customer placing a pending bank-transfer order. TableFive does not verify incoming transfers.</p>
        {directTransfer.data?.enabled === false ? <p className="mt-4 rounded-xl bg-secondary/60 p-3 text-sm text-muted-foreground" role="status">Direct-transfer setup is currently disabled by marketplace configuration. You can review and prepare your details, but cannot submit them until the platform enables the feature.</p> : null}
        {directTransfer.isLoading ? <div className="mt-5 space-y-3" role="status" aria-label="Loading transfer account"><div className="h-10 animate-pulse rounded-xl bg-secondary" /><div className="h-24 animate-pulse rounded-xl bg-secondary" /></div>
          : directTransfer.isError ? <div className="mt-4"><p className="text-sm text-destructive" role="alert">{errorMessage(directTransfer.error, "Your transfer account could not load.")}</p><button type="button" onClick={() => void directTransfer.refetch()} className={`${btn.outline} mt-3`}>Try again</button></div>
            : <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_0.85fr]">
              <form className="space-y-4" onSubmit={(event) => {
                event.preventDefault();
                saveDirectTransfer.mutate({ data: { ...transferDetails, branchCode: transferDetails.branchCode?.trim() || undefined } }, {
                  onSuccess: () => {
                    void queryClient.invalidateQueries({ queryKey: getGetVendorDirectTransferAccountQueryKey() });
                    void queryClient.invalidateQueries({ queryKey: getGetVendorOnboardingQueryKey() });
                    void queryClient.invalidateQueries({ queryKey: getListAdminVendorDirectTransferAccountsQueryKey() });
                    void queryClient.invalidateQueries({ queryKey: getGetCartQueryKey() });
                  },
                });
              }}>
                <label className="block text-sm font-semibold">Bank name
                    <input required disabled={directTransfer.data?.enabled !== true} minLength={2} maxLength={100} value={transferDetails.bankName} onChange={(event) => setTransferDetails((current) => ({ ...current, bankName: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 disabled:opacity-60" data-testid="input-direct-transfer-bank" />
                </label>
                <label className="block text-sm font-semibold">Account holder name
                    <input required disabled={directTransfer.data?.enabled !== true} minLength={2} maxLength={120} value={transferDetails.accountHolderName} onChange={(event) => setTransferDetails((current) => ({ ...current, accountHolderName: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 disabled:opacity-60" data-testid="input-direct-transfer-holder" />
                </label>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm font-semibold">Account number
                    <input required disabled={directTransfer.data?.enabled !== true} inputMode="numeric" pattern="[0-9 ]{6,24}" value={transferDetails.accountNumber} onChange={(event) => setTransferDetails((current) => ({ ...current, accountNumber: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 disabled:opacity-60" data-testid="input-direct-transfer-number" />
                  </label>
                  <label className="block text-sm font-semibold">Account type
                    <select disabled={directTransfer.data?.enabled !== true} value={transferDetails.accountType} onChange={(event) => setTransferDetails((current) => ({ ...current, accountType: event.target.value as DirectTransferAccountInput["accountType"] }))} className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 disabled:opacity-60" data-testid="select-direct-transfer-type"><option value="personal">Personal</option><option value="business">Business</option></select>
                  </label>
                </div>
                <label className="block text-sm font-semibold">Branch code <span className="font-normal text-muted-foreground">optional</span>
                    <input disabled={directTransfer.data?.enabled !== true} inputMode="numeric" maxLength={8} pattern="[0-9]{0,8}" value={transferDetails.branchCode ?? ""} onChange={(event) => setTransferDetails((current) => ({ ...current, branchCode: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 disabled:opacity-60" data-testid="input-direct-transfer-branch" />
                </label>
                {saveDirectTransfer.isError ? <p className="text-sm text-destructive" role="alert">{errorMessage(saveDirectTransfer.error, "Bank details could not be submitted.")}</p> : null}
                {saveDirectTransfer.isSuccess ? <p className="text-sm font-semibold text-primary" role="status">Bank details submitted. Admin approval is required before customers can use direct transfer.</p> : null}
                <button type="submit" disabled={directTransfer.data?.enabled !== true || saveDirectTransfer.isPending || !transferDetails.bankName.trim() || !transferDetails.accountHolderName.trim() || !/^[0-9 ]{6,24}$/.test(transferDetails.accountNumber)} className={btn.primary} data-testid="button-save-direct-transfer">{saveDirectTransfer.isPending ? "Submitting…" : directTransfer.data?.account ? "Save bank details for review" : "Submit bank details"}</button>
              </form>
              {directTransfer.data?.account ? <aside className="rounded-2xl bg-secondary/50 p-4" data-testid="status-direct-transfer-account">
                <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold">Your submitted account</h3><span className="rounded-full bg-card px-3 py-1 text-xs font-semibold capitalize">{directTransfer.data.account.status.replaceAll("_", " ")}</span></div>
                <p className="mt-3 text-sm font-semibold">{directTransfer.data.account.bankName} · {directTransfer.data.account.accountType}</p>
                <p className="text-sm text-muted-foreground">{directTransfer.data.account.accountHolderName} · account ending {directTransfer.data.account.accountNumber.slice(-4)}</p>
                {directTransfer.data.account.reviewMessage ? <p className="mt-3 rounded-xl border border-border bg-card p-3 text-sm">{directTransfer.data.account.reviewMessage}</p> : null}
                {directTransfer.data.account.status === "pending_review" ? <p className="mt-3 text-sm text-muted-foreground">Waiting for admin review. Saving changed details returns this account to review.</p> : null}
                {directTransfer.data.account.status === "action_required" ? <p className="mt-3 text-sm text-muted-foreground">Update the details above and resubmit. An admin must approve them before transfers are available.</p> : null}
                {directTransfer.data.account.status === "approved" ? <p className="mt-3 text-sm text-primary">Approved for direct customer transfers.</p> : null}
              </aside> : <aside className="rounded-2xl bg-secondary/50 p-4 text-sm text-muted-foreground">Your details will remain unavailable to customers until an admin approves them.</aside>}
            </div>}
      </section>

      <section id="payout" className="mt-10 scroll-mt-24 rounded-3xl border border-border bg-card p-5 md:p-6" aria-labelledby="payout-title">
        <h2 id="payout-title" className="text-2xl font-bold">Payout setup</h2>
        <p className="mt-2 max-w-2xl text-muted-foreground">Bank details are sent only to the TableFive API for Paystack validation and are not stored in TableFive.</p>
        {payoutVerified ? <div className="mt-4 rounded-2xl border border-primary/30 bg-primary/5 p-4" role="status" data-testid="status-payout-verified">
          <p className="font-medium text-primary">Payout verification is complete for {payout.accountHolderName}.</p>
          {!payout.settlementEnabled ? <p className="mt-2 text-sm text-muted-foreground">New orders remain paused until the marketplace settlement configuration is enabled.</p> : null}
        </div> : <>
          {payoutState.isError ? <p className="mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">{errorMessage(payoutState.error, "Payout status did not load.")}</p> : null}
          {payout ? <div className="mt-4 rounded-2xl bg-secondary/60 p-4 text-sm" data-testid="status-vendor-payout">
            <p className="font-semibold">Status: {payout.status.replaceAll("_", " ")}</p>
            {payout.reviewMessage ? <p className="mt-1 text-destructive">{payout.reviewMessage}</p>
              : payout.status === "pending_verification" ? <p className="mt-1 text-muted-foreground">Your validated payout account is waiting for TableFive review.</p>
                : payout.status === "action_required" ? <p className="mt-1 text-muted-foreground">Contact TableFive before submitting banking details again.</p>
                  : null}
          </div> : null}
          {payoutState.isLoading ? <p className="mt-4 text-sm text-muted-foreground" role="status">Loading payout status…</p>
            : payoutState.isError ? null
              : payout?.setupEnabled ? payout.canSubmit ? <>
            {banks.isError ? <p className="mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">{errorMessage(banks.error, "The bank list did not load.")}</p>
              : banks.isLoading ? <p className="mt-4 text-sm text-muted-foreground" role="status">Loading supported banks…</p>
                : <form onSubmit={payoutForm.handleSubmit(onValidatePayout)} onChange={() => {
                  setValidatedDetails(null);
                  validatePayout.reset();
                }} className="mt-5 max-w-2xl space-y-4" autoComplete="off">
                  <label className="block font-semibold" htmlFor="payout-bank-code">Bank
                    <select id="payout-bank-code" {...payoutForm.register("bankCode", {
                      onChange: (event) => {
                        const bank = banks.data?.banks.find((item) => item.code === event.target.value);
                        payoutForm.setValue("bankName", bank?.name ?? "");
                        setValidatedDetails(null);
                      },
                    })} className="mt-2 min-h-12 w-full rounded-xl border border-input bg-background px-3" data-testid="input-payout-bank">
                      <option value="">Choose a bank</option>
                      {banks.data?.banks.map((bank) => <option key={bank.code} value={bank.code} disabled={!bank.verificationSupported}>
                        {bank.verificationSupported ? bank.name : `${bank.name} (verification unavailable)`}
                      </option>)}
                    </select>
                  </label>
                  <input type="hidden" {...payoutForm.register("bankName")} />
                  {payoutForm.formState.errors.bankCode ? <p className="text-sm text-destructive" role="alert">Choose a bank from the list.</p> : null}
                  <label className="block font-semibold" htmlFor="payout-account-holder">Account-holder name
                    <input id="payout-account-holder" {...payoutForm.register("accountHolderName")} maxLength={120} className="mt-2 min-h-12 w-full rounded-xl border border-input bg-background px-3" data-testid="input-payout-account-holder" />
                  </label>
                  {payoutForm.formState.errors.accountHolderName ? <p className="text-sm text-destructive" role="alert">Enter the account-holder name as it appears at the bank.</p> : null}
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block font-semibold" htmlFor="payout-account-type">Account type
                      <select id="payout-account-type" {...payoutForm.register("accountType", {
                        onChange: (event) => payoutForm.setValue("documentType", event.target.value === "business" ? "businessRegistrationNumber" : "identityNumber"),
                      })} className="mt-2 min-h-12 w-full rounded-xl border border-input bg-background px-3" data-testid="input-payout-account-type">
                        <option value="personal">Personal</option><option value="business">Business</option>
                      </select>
                    </label>
                    <label className="block font-semibold" htmlFor="payout-document-type">Identity document
                      <select id="payout-document-type" {...payoutForm.register("documentType")} className="mt-2 min-h-12 w-full rounded-xl border border-input bg-background px-3" data-testid="input-payout-document-type">
                        <option value="identityNumber">Identity number</option>
                        <option value="passportNumber">Passport number</option>
                        <option value="businessRegistrationNumber">Business registration</option>
                      </select>
                    </label>
                  </div>
                  <label className="block font-semibold" htmlFor="payout-account-number">Bank account number
                    <input id="payout-account-number" type="password" inputMode="numeric" autoComplete="new-password" {...payoutForm.register("accountNumber")} className="mt-2 min-h-12 w-full rounded-xl border border-input bg-background px-3" data-testid="input-payout-account-number" />
                  </label>
                  {payoutForm.formState.errors.accountNumber ? <p className="text-sm text-destructive" role="alert">Enter a valid account number.</p> : null}
                  <label className="block font-semibold" htmlFor="payout-document-number">Identity or business registration number
                    <input id="payout-document-number" type="password" autoComplete="new-password" {...payoutForm.register("documentNumber")} className="mt-2 min-h-12 w-full rounded-xl border border-input bg-background px-3" data-testid="input-payout-document-number" />
                  </label>
                  <p className="text-sm text-muted-foreground">These details are sent to Paystack for validation. TableFive does not store the account or document numbers.</p>
                  <button type="submit" disabled={validatePayout.isPending || !banks.data?.banks.length} className={btn.primary} data-testid="button-validate-payout">
                    {validatePayout.isPending ? "Validating…" : "Validate bank account"}
                  </button>
                  {validatePayout.isError ? <p className="text-sm text-destructive" role="alert">{errorMessage(validatePayout.error, "The account could not be validated.")}</p> : null}
                  {validatePayout.data ? <div className="rounded-2xl border border-border p-4 text-sm" role="status">
                    <p className="font-semibold">{validatePayout.data.verified ? "Bank account validation passed." : "Bank account validation did not pass."}</p>
                    <p className="mt-1 text-muted-foreground">{validatePayout.data.message}</p>
                    {validatedDetails ? <button type="button" onClick={onSetupPayout} disabled={setupPayout.isPending} className={`${btn.primary} mt-4`} data-testid="button-create-payout-subaccount">
                      {setupPayout.isPending ? "Submitting…" : "Submit verified payout details"}
                    </button> : null}
                  </div> : null}
                  {setupPayout.isError ? <p className="text-sm text-destructive" role="alert">{errorMessage(setupPayout.error, "Payout setup did not complete. Do not retry; contact TableFive.")}</p> : null}
                </form>}
          </> : <p className="mt-4 rounded-xl border border-border bg-secondary/40 p-4 text-sm text-muted-foreground">Bank details cannot be changed while this payout request is under review. Contact TableFive if the information needs correction.</p>
                : <p className="mt-4 rounded-xl border border-border bg-secondary/40 p-4 text-sm text-muted-foreground" role="status">Banking and subaccount setup are disabled until written Paystack settlement confirmation and the commission, delivery-fee, and refund rules are configured.</p>}
        </>}
      </section>

      <section id="store-profile" className="mt-10 scroll-mt-24" aria-labelledby="store-profile-title">
        <h2 id="store-profile-title" className="text-2xl font-bold">Store profile and operations</h2>
        <p className="mt-2 text-muted-foreground">Keep your public details and operational settings up to date.</p>
        <div className="mt-5"><StoreProfilePanel /></div>
      </section>
      <RefundCaseList audience="vendor" />
    </div>
  );
}
