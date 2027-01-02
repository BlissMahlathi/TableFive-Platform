import { Link, useParams } from "wouter";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Clock, MessageCircle, ReceiptText, ShieldCheck } from "lucide-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { useSession, useTitle } from "@/hooks/use-session";
import { errorMessage, formatDate, formatRand } from "@/lib/format";
import { orderStatusLabel, type OrderRecord } from "@/lib/orders";
import { getListCustomerRefundCasesQueryKey, useCreateRefundCase, useListCustomerRefundCases } from "@workspace/api-client-react";
import { CaseThread } from "@/components/refund-cases";

function OrderRefundWorkflow({orderId,orderTotalCents,eligible}:{orderId:number;orderTotalCents:number;eligible:boolean}) {
  const client=useQueryClient();
  const cases=useListCustomerRefundCases({query:{queryKey:getListCustomerRefundCasesQueryKey()}});
  const create=useCreateRefundCase();
  const [open,setOpen]=useState(false);
  const [reasonCode,setReasonCode]=useState("missing_items");
  const [description,setDescription]=useState("");
  const [amount,setAmount]=useState("");
  const matching=(cases.data??[]).filter(item=>item.orderId===orderId);
  const submit=(event:FormEvent)=>{event.preventDefault();const requested=Math.round(Number(amount)*100);if(!Number.isFinite(requested)||requested<1||requested>orderTotalCents||description.trim().length<10)return;create.mutate({orderId,data:{reasonCode,description:description.trim(),requestedAmountCents:requested}},{onSuccess:()=>{setOpen(false);setDescription("");setAmount("");void client.invalidateQueries({queryKey:getListCustomerRefundCasesQueryKey()});}});};
  return <section className="mt-8 rounded-3xl border border-border bg-card p-5 md:p-6" aria-labelledby="refund-workflow-title">
     <div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0 flex-1"><p className="text-xs font-bold uppercase tracking-[.16em] text-primary">Order support</p><h2 id="refund-workflow-title" className="mt-1 text-2xl font-extrabold">Refund case</h2><p className="mt-1 max-w-xl text-sm text-muted-foreground">Raise a case about this order and keep the conversation and evidence together. A case request is not a refund confirmation.</p></div>{eligible&&!open?<button type="button" onClick={()=>setOpen(true)} className={`${btn.outline} shrink-0`} data-testid="button-open-refund-case">Request review</button>:null}</div>
     {!eligible?<p className="mt-4 rounded-xl bg-secondary/50 p-4 text-sm text-muted-foreground">Online refund cases are available after a successful payment is confirmed.</p>:null}
    {open?<form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-semibold">What went wrong?<select value={reasonCode} onChange={e=>setReasonCode(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-input bg-background px-3" data-testid="select-refund-reason"><option value="missing_items">Missing items</option><option value="incorrect_order">Incorrect order</option><option value="quality_concern">Food quality concern</option><option value="late_delivery">Late delivery</option><option value="other">Other</option></select></label>
       <label className="text-sm font-semibold">Amount requested (R)<input required type="number" min=".01" max={(orderTotalCents/100).toFixed(2)} step=".01" value={amount} onChange={e=>setAmount(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-input bg-background px-3" data-testid="input-refund-amount"/></label>
      <label className="text-sm font-semibold sm:col-span-2">Tell us what happened<textarea required minLength={10} maxLength={4000} rows={4} value={description} onChange={e=>setDescription(e.target.value)} className="mt-1.5 w-full rounded-xl border border-input bg-background p-3" data-testid="input-refund-description"/></label>
       {Number.isFinite(Number(amount))&&Number(amount)*100>orderTotalCents?<p className="text-sm text-destructive sm:col-span-2" role="alert">Requested amount cannot exceed this vendor order total.</p>:null}
       {create.isError?<p className="text-sm text-destructive sm:col-span-2" role="alert">{errorMessage(create.error,"Your case could not be submitted.")}</p>:null}
      <div className="flex flex-wrap gap-2 sm:col-span-2"><button type="submit" disabled={create.isPending} className={btn.primary} data-testid="button-submit-refund-case">{create.isPending?"Submitting…":"Submit case"}</button><button type="button" onClick={()=>setOpen(false)} className={btn.outline} data-testid="button-cancel-refund-case">Cancel</button></div>
    </form>:null}
    {cases.isError?<p className="mt-4 text-sm text-destructive" role="alert">Your case history could not load. Refresh the page to try again.</p>:cases.isLoading?<div className="mt-4 h-24 animate-pulse rounded-xl bg-secondary" role="status" aria-label="Loading case history"/>:matching.length?<div className="mt-5 space-y-4">{matching.map(item=><CaseThread key={item.id} item={item} audience="customer"/>)}</div>:<p className="mt-4 rounded-xl bg-secondary/50 p-4 text-sm text-muted-foreground">There is no case linked to this order yet.</p>}
  </section>;
}

async function fetchOrder(id: number): Promise<OrderRecord> {
  const response = await fetch(`/api/orders/${id}`);
  const body = await response.json().catch(() => ({})) as OrderRecord & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Order did not load.");
  return body;
}

export default function OrderTicketPage() {
  useTitle("Live ticket");
  const { id = "" } = useParams<{ id: string }>();
  const orderId = Number(id);
  const { isLoaded, isSignedIn } = useSession();
  const order = useQuery({
    queryKey: ["customer-order", orderId],
    queryFn: () => fetchOrder(orderId),
    enabled: isLoaded && isSignedIn && Number.isInteger(orderId) && orderId > 0,
    refetchInterval: 5_000,
  });
  const initialize = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/payments/initialize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checkoutId: order.data?.checkoutId, callbackUrl: `${window.location.origin}/orders` }),
      });
      const body = await response.json().catch(() => ({})) as { authorizationUrl?: string; error?: string };
      if (!response.ok || !body.authorizationUrl) throw new Error(body.error ?? "Paystack could not be opened.");
      return body;
    },
    onSuccess: (body) => window.location.assign(body.authorizationUrl!),
  });

  if (!isLoaded || (isSignedIn && order.isLoading)) {
    return <main className="shell pt-10" role="status" aria-label="Loading live ticket"><Bone className="h-12 w-48" /><Bone className="mt-8 h-80 rounded-3xl" /></main>;
  }
  if (!isSignedIn) return <EmptyState heading="h1" title="Sign in to view your ticket" body="Your live order and pickup code will appear here." action={<Link href="/sign-in" className={btn.primary}>Sign in</Link>} />;
  if (!Number.isInteger(orderId) || orderId < 1) return <EmptyState heading="h1" title="Ticket not found" body="This order link is not valid." action={<Link href="/orders" className={btn.primary}>Back to orders</Link>} />;
  if (order.isError) return <ErrorState title="Your order did not load" onRetry={() => void order.refetch()} />;

  const record = order.data;
  if (!record) return <EmptyState heading="h1" title="Ticket not found" body="This order is not available." action={<Link href="/orders" className={btn.primary}>Back to orders</Link>} />;

  const isPaid = record.paymentMethod === "online"
    ? !["pending_payment", "cancelled", "refunded"].includes(record.status)
    : ["delivered", "completed"].includes(record.status);
  const isDelivery = record.fulfilmentMethod === "delivery";
  const runnerWhatsApp = record.runnerPhone
    ? `https://wa.me/${record.runnerPhone.replace(/^\+/, "")}?text=${encodeURIComponent(`Hello ${record.runnerName || "runner"}, I am collecting order ${record.orderNumber}.`)}`
    : null;
  const timeline = record.history.length ? record.history : [{
    id: -1,
    status: record.status,
    note: null,
    createdAt: record.createdAt,
  }];

  return (
    <main className="shell max-w-2xl pb-16 pt-8 md:pt-12">
      <div className="flex items-center justify-between gap-3">
        <Link href="/orders" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted-foreground transition-colors hover:text-ink"><ArrowLeft className="size-4" /> Orders</Link>
        <span className="font-mono text-xs text-muted-foreground">#{record.orderNumber.replace(/^ORD-/, "")}</span>
      </div>
      <h1 className="mt-4 font-display text-4xl font-extrabold tracking-tight">Live Ticket</h1>

      {record.paymentMethod === "online" && record.status === "pending_payment" ? (
        <div className="mt-6 rounded-3xl border-2 border-saffron bg-saffron/10 p-5">
          <p className="font-bold">Waiting for Paystack confirmation</p>
          <p className="mt-1 text-sm text-muted-foreground">Your order has not been sent to the kitchen yet.</p>
          {initialize.isError ? <p role="alert" className="mt-3 text-sm font-semibold text-destructive">{errorMessage(initialize.error, "Payment could not be opened.")}</p> : null}
          <button type="button" disabled={initialize.isPending} onClick={() => initialize.mutate()} className={`${btn.primary} mt-4 w-full`}>
            {initialize.isPending ? "Opening Paystack..." : `Complete payment · ${formatRand(record.totalCents)}`}
          </button>
        </div>
      ) : null}

      <section className="mt-6 rounded-3xl border-2 border-ink bg-card p-6 text-center" aria-labelledby="pickup-title">
        <p id="pickup-title" className="text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">Your pickup PIN</p>
        <p className="mt-3 font-mono text-7xl font-extrabold tracking-[0.12em]" data-testid="text-pickup-pin">{record.pickupPin ?? "----"}</p>
        <p className="mt-3 text-sm text-muted-foreground">
          Show this code to {record.runnerName ? `runner ${record.runnerName}` : "the runner"} at {record.deliveryAddress || record.storeName}.
        </p>
      </section>

      <section className="mt-6 rounded-3xl border border-border bg-card p-5" aria-labelledby="live-status-title">
        <div className="flex items-center justify-between gap-3 border-b border-border pb-4">
          <h2 id="live-status-title" className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">Live status</h2>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary"><span className="size-2 rounded-full bg-primary" />{orderStatusLabel(record.status)}</span>
        </div>
        <ol className="mt-5 space-y-5">
          {timeline.map((entry, index) => (
            <li key={entry.id} className="relative flex gap-4">
              {index < timeline.length - 1 ? <span className="absolute left-[15px] top-8 h-[calc(100%+8px)] w-px bg-border" aria-hidden="true" /> : null}
              <span className={`relative z-10 grid size-8 shrink-0 place-items-center rounded-full ${index === timeline.length - 1 ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"}`}>
                {index === timeline.length - 1 ? <Check className="size-4" /> : <Clock className="size-4" />}
              </span>
              <div className="min-w-0 flex-1 pb-1">
                <div className="flex flex-wrap justify-between gap-2">
                  <p className="font-bold">{orderStatusLabel(entry.status)}</p>
                  <time className="text-xs text-muted-foreground">{formatDate(entry.createdAt, true)}</time>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{entry.note || (index === timeline.length - 1 ? "Latest update" : "Order update")}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-6 rounded-3xl border border-border bg-card p-5" aria-labelledby="receipt-title">
        <h2 id="receipt-title" className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground"><ReceiptText className="size-4" /> Digital receipt</h2>
        <dl className="mt-4 space-y-3 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Wave</dt><dd className="text-right font-semibold">{record.batchWave || (isDelivery ? "Campus delivery" : "Collection")}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Drop zone</dt><dd className="text-right font-semibold">{record.deliveryAddress || record.storeName}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Payment</dt><dd className="text-right font-semibold">{record.paymentMethod === "online" ? isPaid ? "Paid via Paystack" : "Pending Paystack" : "Pay on delivery"}</dd></div>
          <div className="flex justify-between gap-4 border-t border-border pt-3 text-base font-extrabold"><dt>{isPaid ? "Total paid" : "Total due"}</dt><dd className="tabular-nums">{formatRand(record.totalCents)}</dd></div>
        </dl>
      </section>
       <OrderRefundWorkflow
         orderId={record.id}
         orderTotalCents={record.totalCents}
         eligible={record.paymentMethod === "online" && !["pending_payment", "cancelled", "refunded"].includes(record.status)}
       />

      {runnerWhatsApp ? (
        <a href={runnerWhatsApp} target="_blank" rel="noreferrer" className={`${btn.ink} mt-6 w-full`}><MessageCircle className="size-5" /> WhatsApp Runner ({record.runnerName || "assigned"})</a>
      ) : (
        <p className="mt-6 rounded-2xl bg-secondary/60 px-4 py-3 text-center text-sm text-muted-foreground">Runner contact has not been assigned yet.</p>
      )}
      <p className="mt-4 flex items-center justify-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="size-4" /> Status updates are confirmed by the kitchen and payment provider.</p>
    </main>
  );
}
