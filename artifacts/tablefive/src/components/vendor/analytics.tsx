import { useQuery } from "@tanstack/react-query";
import { formatRand } from "@/lib/format";

type VendorAnalytics = {
  storeId: number;
  qualifyingPaidOrders: number;
  vendorAovCents: number;
  firstTimeCustomers: number;
  repeatCustomers: number;
};

export function VendorAnalytics() {
  const analytics = useQuery({
    queryKey: ["vendor-analytics"],
    queryFn: async (): Promise<VendorAnalytics> => {
      const response = await fetch("/api/vendor/analytics");
      if (!response.ok) throw new Error("Analytics unavailable");
      return response.json();
    },
  });
  if (analytics.isLoading) return <p className="text-sm text-muted-foreground">Loading analytics...</p>;
  if (analytics.isError) return <p className="text-sm text-muted-foreground">Analytics are unavailable.</p>;
  if (!analytics.data) return null;
  const data = analytics.data;
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <div className="rounded-2xl border-2 border-border p-4"><dt className="text-sm text-muted-foreground">Paid orders</dt><dd className="mt-1 text-2xl font-bold">{data.qualifyingPaidOrders}</dd></div>
      <div className="rounded-2xl border-2 border-border p-4"><dt className="text-sm text-muted-foreground">AOV</dt><dd className="mt-1 text-2xl font-bold">{formatRand(data.vendorAovCents)}</dd></div>
      <div className="rounded-2xl border-2 border-border p-4"><dt className="text-sm text-muted-foreground">First-time customers</dt><dd className="mt-1 text-2xl font-bold">{data.firstTimeCustomers}</dd></div>
      <div className="rounded-2xl border-2 border-border p-4"><dt className="text-sm text-muted-foreground">Repeat customers</dt><dd className="mt-1 text-2xl font-bold">{data.repeatCustomers}</dd></div>
    </dl>
  );
}
