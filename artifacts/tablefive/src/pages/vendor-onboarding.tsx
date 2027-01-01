import { useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, Redirect } from "wouter";
import {
  getGetVendorMenuQueryKey,
  getGetVendorOnboardingQueryKey,
  useActivateVendorStore,
  useGetVendorOnboarding,
  useMarkVendorOnboardingReady,
  useRequestVendorPayoutVerification,
} from "@workspace/api-client-react";
import { StoreProfilePanel } from "@/components/vendor/store-profile";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { errorMessage, errorStatus } from "@/lib/format";
import { useSession, useTitle } from "@/hooks/use-session";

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
  const requestPayout = useRequestVendorPayoutVerification();
  const [accountHolderName, setAccountHolderName] = useState("");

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
  };
  const onPayoutSubmit = (event: FormEvent) => {
    event.preventDefault();
    requestPayout.mutate({ data: { accountHolderName } }, { onSuccess: refresh });
  };
  const payout = state.payout;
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
          <ChecklistItem complete={state.checklist.payoutVerified} title="Payout verification" description="A verified payout arrangement is required before activation." action={<a href="#payout" className="font-semibold text-primary underline underline-offset-4">Payout setup</a>} />
          <ChecklistItem complete={state.checklist.termsAccepted} title="Vendor terms" description="Your approved application includes acceptance of the vendor terms." />
        </ul>
        {ready.isError ? <p className="mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive" role="alert">{errorMessage(ready.error, "The readiness check did not complete.")}</p> : null}
        {state.setupStatus === "ready_for_activation" ? <div className="mt-6 rounded-2xl border border-primary/30 bg-primary/5 p-5"><p className="font-bold">Ready for activation</p><p className="mt-1 text-sm text-muted-foreground">Activate the store when you are ready to accept orders.</p><button type="button" disabled={activate.isPending} onClick={() => activate.mutate(undefined, { onSuccess: refresh })} className={`${btn.primary} mt-4`} data-testid="button-activate-vendor-store">{activate.isPending ? "Activating..." : "Activate store"}</button>{activate.isError ? <p className="mt-3 text-sm text-destructive" role="alert">{errorMessage(activate.error, "The store did not activate.")}</p> : null}</div> : null}
      </section>

      <section id="payout" className="mt-10 scroll-mt-24 rounded-3xl border border-border bg-card p-5 md:p-6" aria-labelledby="payout-title">
        <h2 id="payout-title" className="text-2xl font-bold">Payout setup</h2>
        <p className="mt-2 max-w-2xl text-muted-foreground">Request a payout verification with the account-holder name. Bank details are handled through the secure payment process and are not stored in this form.</p>
        {payoutVerified ? <p className="mt-4 rounded-2xl border border-primary/30 bg-primary/5 p-4 font-medium text-primary" role="status">Payout verification is complete for {payout.accountHolderName}.</p> : <>
          {payout ? <div className="mt-4 rounded-2xl bg-secondary/60 p-4 text-sm"><p className="font-semibold">Status: {payout.status.replaceAll("_", " ")}</p>{payout.reviewMessage ? <p className="mt-1 text-destructive">{payout.reviewMessage}</p> : <p className="mt-1 text-muted-foreground">Your verification request is with the TableFive review team.</p>}</div> : null}
          <form onSubmit={onPayoutSubmit} className="mt-5 max-w-xl">
            <label className="block font-semibold" htmlFor="payout-account-holder">Account-holder name</label>
            <input id="payout-account-holder" required minLength={2} maxLength={120} value={accountHolderName} onChange={(event) => setAccountHolderName(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-input bg-background px-3" data-testid="input-payout-account-holder" />
            <button type="submit" disabled={requestPayout.isPending} className={`${btn.primary} mt-4`} data-testid="button-request-payout-verification">{requestPayout.isPending ? "Requesting..." : payout ? "Request verification again" : "Request payout verification"}</button>
            {requestPayout.isError ? <p className="mt-3 text-sm text-destructive" role="alert">{errorMessage(requestPayout.error, "The payout request did not save.")}</p> : null}
          </form>
        </>}
      </section>

      <section id="store-profile" className="mt-10 scroll-mt-24" aria-labelledby="store-profile-title">
        <h2 id="store-profile-title" className="text-2xl font-bold">Store profile and operations</h2>
        <p className="mt-2 text-muted-foreground">Keep your public details and operational settings up to date.</p>
        <div className="mt-5"><StoreProfilePanel /></div>
      </section>
    </div>
  );
}
