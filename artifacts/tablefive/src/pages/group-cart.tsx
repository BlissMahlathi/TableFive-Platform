import { useState } from "react";
import { Link } from "wouter";
import { Check, Copy, Plus, Users } from "lucide-react";
import { Bone, EmptyState, ErrorState, btn } from "@/components/states";
import { useSession, useTitle } from "@/hooks/use-session";
import { useCart } from "@/lib/cart";
import { formatRand } from "@/lib/format";

export default function GroupCartPage() {
  useTitle("Group cart");
  const { isLoaded, isSignedIn } = useSession();
  const cart = useCart();
  const [simulatedRoommate, setSimulatedRoommate] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!isLoaded || (isSignedIn && cart.isLoading)) {
    return <main className="shell pt-10" role="status" aria-label="Loading group cart"><Bone className="h-12 w-48" /><Bone className="mt-8 h-80 rounded-3xl" /></main>;
  }
  if (!isSignedIn) return <EmptyState heading="h1" title="Sign in to view your group cart" body="Save your share before checking out." action={<Link href="/sign-in" className={btn.primary}>Sign in</Link>} />;
  if (cart.isError) return <ErrorState title="Your cart did not load" onRetry={() => void cart.refetch()} />;

  const data = cart.data;
  if (!data?.items.length) return <EmptyState heading="h1" title="Your cart is empty" body="Add your plate first, then preview a group order." action={<Link href="/explore" className={btn.primary}>Explore food</Link>} />;

  const firstItem = data.items[0]!;
  const deliveryFeeCents = data.vendors[0]?.deliveryFeeCents ?? 0;
  const roommateTotal = simulatedRoommate ? firstItem.lineTotalCents : 0;
  const groupFoodTotal = data.subtotalCents + roommateTotal;
  const yourShare = data.subtotalCents + deliveryFeeCents;
  const inviteUrl = `${window.location.origin}/group-cart?invite=demo`;

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <main className="shell max-w-2xl pb-16 pt-8 md:pt-12">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Together, but separate</p>
          <h1 className="mt-2 font-display text-4xl font-extrabold tracking-tight">Group Cart</h1>
        </div>
        <span className="text-sm font-semibold text-muted-foreground">{simulatedRoommate ? "2 joined" : "1 joined"}</span>
      </div>

      <p className="mt-4 rounded-2xl bg-saffron/20 px-4 py-3 text-sm font-semibold text-ink">
        Design preview: roommate orders are simulated locally. No invitation or split payment is created.
      </p>

      <section className="mt-6 rounded-3xl bg-ink p-6 text-background" aria-labelledby="split-bill-title">
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-background/60">Split the bill</p>
        <h2 id="split-bill-title" className="mt-2 font-display text-3xl font-extrabold">Order together, pay your own share</h2>
        <p className="mt-3 text-sm leading-6 text-background/75">Every roommate picks their meals and pays via Paystack. One runner delivers to your drop zone together.</p>
        <div className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl bg-background/10 p-3">
          <code className="min-w-0 flex-1 break-all text-sm">{inviteUrl}</code>
          <button type="button" onClick={() => void copyInvite()} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-bold text-primary-foreground transition-colors hover:bg-tangerine">
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? "Copied" : "Copy"}
          </button>
        </div>
      </section>

      <section className="mt-8" aria-labelledby="roommates-title">
        <div className="flex items-center justify-between gap-3">
          <h2 id="roommates-title" className="flex items-center gap-2 font-display text-xl font-extrabold"><Users className="size-5" /> Roommates & shares</h2>
          <span className="text-xs text-muted-foreground">Wave preview</span>
        </div>
        <ul className="mt-4 space-y-3">
          <li className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div><p className="font-bold">You <span className="ml-1 text-xs font-normal text-muted-foreground">(Your cart)</span></p><p className="mt-1 text-sm text-muted-foreground">{data.itemCount} item(s) · {firstItem.productName}{data.itemCount > 1 ? " + more" : ""}</p></div>
              <span className="font-bold tabular-nums">{formatRand(data.subtotalCents)}</span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">+{formatRand(deliveryFeeCents)} drop</p>
          </li>
          {simulatedRoommate ? (
            <li className="rounded-2xl border border-dashed border-input bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div><p className="font-bold">Roommate <span className="ml-1 rounded-full bg-saffron/30 px-2 py-0.5 text-xs">SIMULATED</span></p><p className="mt-1 text-sm text-muted-foreground">{firstItem.productName} · design preview</p></div>
                <span className="font-bold tabular-nums">{formatRand(firstItem.lineTotalCents)}</span>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">+{formatRand(deliveryFeeCents)} drop · pending</p>
            </li>
          ) : null}
        </ul>
        <button type="button" onClick={() => setSimulatedRoommate((current) => !current)} className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-input bg-transparent px-4 font-semibold text-muted-foreground transition-colors hover:border-ink hover:text-ink">
          <Plus className="size-4" />{simulatedRoommate ? "Remove simulated roommate" : "Add simulated roommate order"}
        </button>
      </section>

      <section className="mt-8 rounded-3xl border border-border bg-card p-5" aria-labelledby="group-total-title">
        <h2 id="group-total-title" className="sr-only">Group totals</h2>
        <dl className="space-y-3 text-sm">
          <div className="flex justify-between"><dt className="text-muted-foreground">Total Group Food</dt><dd className="font-semibold tabular-nums">{formatRand(groupFoodTotal)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Flat Campus Delivery</dt><dd className="font-semibold tabular-nums">{formatRand(deliveryFeeCents)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted-foreground">Menu Markup</dt><dd className="font-semibold tabular-nums">R0</dd></div>
          <div className="flex justify-between border-t border-border pt-3 text-base font-extrabold"><dt>Your Share</dt><dd className="tabular-nums">{formatRand(yourShare)}</dd></div>
        </dl>
      </section>

      <Link href="/checkout" className={`${btn.ink} mt-6 w-full`}>Proceed to checkout</Link>
      <p className="mt-3 text-center text-xs text-muted-foreground">Checkout includes only the items in your real cart, not the simulated roommate.</p>
    </main>
  );
}
