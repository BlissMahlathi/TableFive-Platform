import { Link } from "wouter";
import { useGetVendorApplication } from "@workspace/api-client-react";
import { toneStyle } from "@/components/brand";
import { ApplicationWizard } from "@/components/vendor/application-wizard";
import { Bone, ErrorState, btn } from "@/components/states";
import { assetUrl, formatDate } from "@/lib/format";
import { useSession, useTitle } from "@/hooks/use-session";

const statuses = {
  draft: ["Your application draft", "Continue where you left off. Your progress is saved."],
  submitted: ["Application submitted", "Our team has your application and will review it."],
  under_review: ["Under review", "Your business details and documents are being reviewed."],
  info_required: ["We need a little more information", "Update the requested details and submit again."],
  approved: ["You’re approved", "Complete your store setup and payout verification before going live."],
  rejected: ["Application not approved", "Read the note below. You can update your details and submit again."],
  suspended: ["Store suspended", "Your store is temporarily unavailable. Contact TableFive support for details."],
} as const;

function statusDescription(status: string): readonly [string, string] {
  return statuses[status as keyof typeof statuses] ?? ["Status unavailable", "Contact TableFive support for help with your application."];
}

function StatusPanel({ status, reviewMessage, updatedAt, submittedAt }: {
  status: string;
  reviewMessage?: string | null;
  updatedAt: Date | string;
  submittedAt?: Date | string | null;
}) {
  const [title, description] = statusDescription(status);
  return (
    <section aria-labelledby="application-title" className="rounded-3xl border border-border bg-card p-5 md:p-6">
      <p className="font-semibold uppercase tracking-[0.12em] text-primary">Vendor application</p>
      <h2 id="application-title" className="mt-3 text-3xl font-extrabold tracking-tight">{title}</h2>
      <p className="mt-3 text-lg leading-relaxed text-muted-foreground">{description}</p>
      <p className="mt-3 text-sm text-muted-foreground">
        {status === "draft" ? `Draft updated ${formatDate(String(updatedAt), true)}` : submittedAt ? `Submitted ${formatDate(String(submittedAt), true)}` : ""}
      </p>
      {reviewMessage ? <p className="mt-5 whitespace-pre-wrap rounded-2xl border border-border bg-secondary/60 p-4">{reviewMessage}</p> : null}
      {status === "approved" ? <div className="mt-6 flex flex-wrap gap-3">
        <Link href="/vendor/onboarding" className={btn.primary} data-testid="link-vendor-onboarding">Complete store setup</Link>
        <Link href="/vendor/menu" className={btn.outline}>Manage your menu</Link>
      </div> : null}
    </section>
  );
}

export default function VendorInfoPage() {
  useTitle("For food businesses");
  const { isLoaded, isSignedIn, me } = useSession();
  const pending = !isLoaded || (isSignedIn && me.isLoading);
  const role = me.data?.role;
  const isVendor = role === "vendor" || role === "admin";
  const application = useGetVendorApplication({ query: { enabled: isLoaded && isSignedIn && role === "customer", retry: 1 } });
  const current = application.data?.application;
  const editable = current && ["draft", "info_required", "rejected"].includes(current.status);

  return (
    <div>
      <div className="relative">
        <div className="awning absolute inset-x-0 top-0 z-10" style={toneStyle(0)} />
        <img src={assetUrl("/art/vendor-counter.jpg")} alt="A cook plating food at a small stall counter" className="tray-edge h-[36dvh] w-full bg-secondary object-cover md:h-[48dvh]" />
      </div>
      <div className="shell grid gap-10 pt-12 md:pt-16 lg:grid-cols-[1.35fr_0.85fr] lg:gap-16">
        <main>
          {pending ? <div role="status" aria-label="Loading"><Bone className="h-24 w-full max-w-lg" /><Bone className="mt-5 h-16 w-full max-w-md" /></div>
            : isSignedIn && me.isError ? <ErrorState title="Your account did not load" onRetry={() => void me.refetch()} />
              : isVendor ? <section>
                <p className="font-semibold uppercase tracking-[0.12em] text-primary">Vendor dashboard</p>
                <h1 className="mt-3 text-5xl font-extrabold leading-[0.92] tracking-tight md:text-7xl" data-testid="text-vendor-heading">Your kitchen, your menu</h1>
                <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted-foreground">Complete your store setup, manage dishes and orders, and prepare your store for activation.</p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <Link href="/vendor/onboarding" className={btn.primary} data-testid="link-vendor-onboarding">Store setup and activation</Link>
                  <Link href="/vendor/menu" className={btn.outline} data-testid="link-vendor-menu">Manage your menu</Link>
                </div>
              </section>
                : !isSignedIn ? <section>
                  <p className="font-semibold uppercase tracking-[0.12em] text-primary">For food businesses</p>
                  <h1 className="mt-3 text-5xl font-extrabold leading-[0.92] tracking-tight md:text-7xl" data-testid="text-vendor-heading">Become a TableFive vendor</h1>
                  <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted-foreground">Apply for your business to be reviewed. After approval, you’ll configure your menu, fulfilment, and payouts before your store goes live.</p>
                  <Link href="/sign-up" className={`${btn.primary} mt-8`} data-testid="link-vendor-sign-up">Create an account to apply</Link>
                </section>
                : application.isError ? <ErrorState title="Your application status did not load" onRetry={() => void application.refetch()} />
                  : application.isLoading ? <div role="status" aria-label="Loading application"><Bone className="h-12 w-3/4" /><Bone className="mt-5 h-40" /></div>
                    : current && !editable && current.status !== "approved" ? <StatusPanel status={current.status} reviewMessage={current.reviewMessage} updatedAt={current.updatedAt} submittedAt={current.submittedAt} />
                      : current?.status === "approved" ? <StatusPanel status={current.status} reviewMessage={current.reviewMessage} updatedAt={current.updatedAt} submittedAt={current.submittedAt} />
                        : <section aria-labelledby="application-title">
                          <p className="font-semibold uppercase tracking-[0.12em] text-primary">Vendor application</p>
                          <h1 id="application-title" className="mt-3 text-4xl font-extrabold leading-[0.95] tracking-tight md:text-6xl" data-testid="text-vendor-heading">{editable ? statusDescription(current.status)[0] : "Apply to sell on TableFive"}</h1>
                          <p className="mt-4 max-w-xl text-lg leading-relaxed text-muted-foreground">Set up your business profile first. Your menu, storefront, and payout details come after approval.</p>
                          <div className="mt-8">
                            <ApplicationWizard
                              initial={current ?? undefined}
                              requirements={application.data?.requirements ?? []}
                              documents={application.data?.documents ?? []}
                              reviewMessage={current?.reviewMessage}
                            />
                          </div>
                        </section>}
        </main>
        <aside className="self-start rounded-3xl border border-border bg-card p-5 lg:sticky lg:top-24">
          <h2 className="text-2xl font-bold">Your vendor journey</h2>
          <ol className="mt-4 space-y-4">
            {[
              ["Apply", "Business, contact, operations, and verification."],
              ["Get reviewed", "TableFive checks your application and documents."],
              ["Set up your store", "Add your menu, photos, prices, and fulfilment."],
              ["Activate", "Verify payouts and confirm you are ready to sell."],
            ].map(([title, description], index) => <li key={title} className="flex gap-3 border-t border-border pt-4 first:border-0 first:pt-0">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary font-mono text-sm font-bold">{index + 1}</span>
              <div><h3 className="font-bold">{title}</h3><p className="mt-1 text-sm text-muted-foreground">{description}</p></div>
            </li>)}
          </ol>
          <p className="mt-5 rounded-2xl bg-secondary/60 p-4 text-sm text-muted-foreground">Your application draft is saved so you can return later. Approval does not publish your store automatically.</p>
        </aside>
      </div>
    </div>
  );
}
