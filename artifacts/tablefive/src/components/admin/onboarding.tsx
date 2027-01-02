import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListAdminVendorOnboardingQueryKey,
  getGetCartQueryKey,
  getListAuditLogQueryKey,
  useListAdminVendorOnboarding,
  useReviewVendorPayout,
  getListAdminVendorDirectTransferAccountsQueryKey,
  useListAdminVendorDirectTransferAccounts,
  useReviewVendorDirectTransferAccount,
} from "@workspace/api-client-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { errorMessage } from "@/lib/format";

export function AdminOnboardingPanel() {
  const queryClient = useQueryClient();
  const onboarding = useListAdminVendorOnboarding();
  const review = useReviewVendorPayout();
  const directAccounts = useListAdminVendorDirectTransferAccounts();
  const reviewDirect = useReviewVendorDirectTransferAccount();
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [transferNotes, setTransferNotes] = useState<Record<number, string>>({});

  const decide = (storeId: number, status: "verified" | "action_required") => {
    review.mutate({ storeId, data: { status, reviewMessage: notes[storeId]?.trim() || null } }, {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getListAdminVendorOnboardingQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getListAuditLogQueryKey() });
      },
    });
  };
  const decideDirect = (storeId: number, status: "approved" | "action_required") => {
    const reviewMessage = transferNotes[storeId]?.trim() || null;
    if (status === "action_required" && (!reviewMessage || reviewMessage.length < 8)) return;
    reviewDirect.mutate({ storeId, data: { status, reviewMessage } }, {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getListAdminVendorDirectTransferAccountsQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getListAdminVendorOnboardingQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getListAuditLogQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetCartQueryKey() });
      },
    });
  };

  return (
    <section className="mt-10" aria-labelledby="vendor-onboarding-title">
      <div className="mb-4">
        <h2 id="vendor-onboarding-title" className="text-2xl font-bold">Vendor onboarding readiness</h2>
        <p className="mt-1 text-sm text-muted-foreground">Missing verification documents and incomplete store setups in one place.</p>
      </div>
      {onboarding.isError ? <ErrorState title="Vendor readiness did not load" onRetry={() => void onboarding.refetch()} />
        : onboarding.isLoading ? <div className="space-y-2" role="status"><Bone className="h-24" /><Bone className="h-24" /></div>
          : !onboarding.data?.length ? <EmptyState title="No vendor onboarding yet" body="Applications and approved store setups will appear here." />
            : <ul className="space-y-4">
              {onboarding.data.map((row) => {
                const needsAttention = row.missingDocuments.length > 0 || Boolean(row.checklist?.missing.length)
                  || row.setupStatus === "in_progress" || row.setupStatus === "ready_for_activation"
                  || (row.checklist ? !row.checklist.payoutVerified : row.payoutStatus !== "verified");
                return <li key={`${row.applicationId ?? "store"}-${row.storeId ?? row.applicationId}`} className="rounded-2xl border border-border bg-card p-4 md:p-5" data-testid={`row-vendor-onboarding-${row.storeId ?? row.applicationId}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><h3 className="text-xl font-bold">{row.storeName}</h3><p className="break-all text-sm text-muted-foreground">{row.applicantName ? `${row.applicantName} · ` : ""}{row.applicantEmail}</p></div>
                    <span className={`rounded-full px-3 py-1 text-sm font-semibold ${needsAttention ? "bg-secondary" : "bg-primary/10 text-primary"}`}>{needsAttention ? "Needs attention" : "Ready"}</span>
                  </div>
                  <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
                    <div><dt className="text-muted-foreground">Application</dt><dd className="font-medium">{row.applicationStatus?.replaceAll("_", " ") ?? "No application"}</dd></div>
                    <div><dt className="text-muted-foreground">Store setup</dt><dd className="font-medium">{row.setupStatus?.replaceAll("_", " ") ?? "Not created"}</dd></div>
                    <div><dt className="text-muted-foreground">Payout</dt><dd className="font-medium">{row.payoutStatus.replaceAll("_", " ")}</dd></div>
                  </dl>
                  {row.payoutAccountHolderName ? <p className="mt-3 text-sm"><span className="text-muted-foreground">Account holder:</span> {row.payoutAccountHolderName} · {row.payoutHasSubaccount ? "Paystack subaccount recorded" : "No Paystack subaccount recorded"}</p> : null}
                  {row.missingDocuments.length ? <div className="mt-3 rounded-xl bg-secondary/60 p-3 text-sm"><p className="font-semibold">Missing or unaccepted documents:</p><ul className="mt-1 list-disc pl-5">{row.missingDocuments.map((label) => <li key={label}>{label}</li>)}</ul></div> : null}
                  {row.checklist?.missing.length ? <div className="mt-3 rounded-xl bg-secondary/60 p-3 text-sm"><p className="font-semibold">Incomplete setup:</p><ul className="mt-1 list-disc pl-5">{row.checklist.missing.map((label) => <li key={label}>{label}</li>)}</ul></div> : null}
                  {row.storeId && row.payoutStatus !== "verified" && row.payoutStatus !== "not_started" ? <div className="mt-4 border-t border-border pt-4">
                    {!row.settlementReady ? <p className="mb-3 rounded-xl bg-secondary/60 p-3 text-sm text-muted-foreground" role="status">Payout approval is disabled until written settlement confirmation and the commission, delivery-fee, and refund rules are configured.</p> : null}
                    <label className="block text-sm font-semibold">Payout review note<textarea rows={2} maxLength={1000} value={notes[row.storeId] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [row.storeId!]: event.target.value }))} className="mt-1 w-full rounded-xl border border-input bg-background px-3 py-2 font-normal" placeholder="Required when requesting changes" /></label>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" disabled={review.isPending || !row.payoutReviewable || !row.settlementReady} onClick={() => decide(row.storeId!, "verified")} className={btn.primary} data-testid={`button-verify-payout-${row.storeId}`}>Verify payout</button>
                      <button type="button" disabled={review.isPending || !notes[row.storeId]?.trim()} onClick={() => decide(row.storeId!, "action_required")} className={btn.outline} data-testid={`button-payout-action-${row.storeId}`}>Request changes</button>
                    </div>
                  </div> : null}
                </li>;
              })}
            </ul>}
      {review.isError ? <p className="mt-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive" role="alert">{errorMessage(review.error, "The payout review did not save.")}</p> : null}
      <section className="mt-10 border-t border-border pt-8" aria-labelledby="direct-transfer-review-title">
        <div className="mb-4">
          <h2 id="direct-transfer-review-title" className="text-2xl font-bold">Direct-transfer bank accounts</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Review each vendor's submitted account before customers can transfer. Approval is an administrative review, not bank-account verification.</p>
          {!directAccounts.data?.enabled ? <p className="mt-3 rounded-xl bg-secondary/60 p-3 text-sm text-muted-foreground" role="status">Direct-transfer checkout is disabled in marketplace configuration.</p> : null}
        </div>
        {directAccounts.isError ? <ErrorState title="Direct-transfer accounts did not load" onRetry={() => void directAccounts.refetch()} />
          : directAccounts.isLoading ? <div className="space-y-3" role="status"><Bone className="h-28" /><Bone className="h-28" /></div>
            : !directAccounts.data?.accounts.length ? <EmptyState title="No bank accounts to review" body="Vendor direct-transfer details will appear here after submission." />
              : <ul className="space-y-4">
                {directAccounts.data.accounts.map((account) => <li key={account.id} className="rounded-2xl border border-border bg-card p-4 md:p-5" data-testid={`row-direct-transfer-${account.storeId}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-bold">{account.storeName}</h3><p className="text-sm text-muted-foreground">Submitted {new Date(account.createdAt).toLocaleDateString()}</p></div><span className="rounded-full bg-secondary px-3 py-1 text-sm font-semibold capitalize">{account.status.replaceAll("_", " ")}</span></div>
                  <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                    <div><dt className="text-muted-foreground">Bank</dt><dd className="font-semibold">{account.bankName}</dd></div>
                    <div><dt className="text-muted-foreground">Account holder</dt><dd className="font-semibold">{account.accountHolderName}</dd></div>
                    <div><dt className="text-muted-foreground">Account number</dt><dd className="font-mono font-semibold">{account.accountNumber}</dd></div>
                    <div><dt className="text-muted-foreground">Account type / branch</dt><dd className="font-semibold capitalize">{account.accountType}{account.branchCode ? ` · ${account.branchCode}` : ""}</dd></div>
                  </dl>
                  {account.reviewMessage ? <p className="mt-3 rounded-xl bg-secondary/50 p-3 text-sm">{account.reviewMessage}</p> : null}
                  {account.status !== "approved" ? <div className="mt-4 border-t border-border pt-4">
                    <label className="block text-sm font-semibold">Review explanation<textarea rows={2} maxLength={1000} value={transferNotes[account.storeId] ?? ""} onChange={(event) => setTransferNotes((current) => ({ ...current, [account.storeId]: event.target.value }))} className="mt-1.5 w-full rounded-xl border border-input bg-background px-3 py-2 font-normal" placeholder="Required when requesting changes" data-testid={`input-direct-transfer-note-${account.storeId}`} /></label>
                    <p className="mt-1 text-xs text-muted-foreground">Requesting changes requires at least 8 characters.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" disabled={reviewDirect.isPending} onClick={() => decideDirect(account.storeId, "approved")} className={btn.primary} data-testid={`button-approve-transfer-${account.storeId}`}>Approve account</button>
                      <button type="button" disabled={reviewDirect.isPending || (transferNotes[account.storeId] ?? "").trim().length < 8} onClick={() => decideDirect(account.storeId, "action_required")} className={btn.outline} data-testid={`button-request-transfer-changes-${account.storeId}`}>Request changes</button>
                    </div>
                  </div> : <p className="mt-4 text-sm font-semibold text-primary">Approved{account.reviewedAt ? ` · reviewed ${new Date(account.reviewedAt).toLocaleDateString()}` : ""}</p>}
                </li>)}
              </ul>}
        {reviewDirect.isError ? <p className="mt-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm font-medium text-destructive" role="alert">{errorMessage(reviewDirect.error, "The bank-account review did not save.")}</p> : null}
      </section>
    </section>
  );
}
