import { useQuery } from "@tanstack/react-query";
import { formatRand } from "@/lib/format";

type RetentionAnalytics = {
  qualifyingPaidOrders: number;
  uniquePaidCustomers: number;
  repeatCustomersWithin14Days: number;
  marketplaceAovCents: number;
};

export function AdminRetentionAnalytics() {
  const analytics = useQuery({
    queryKey: ["admin-retention-analytics"],
    queryFn: async (): Promise<RetentionAnalytics> => {
      const response = await fetch("/api/admin/analytics/retention");
      if (!response.ok) throw new Error("Analytics unavailable");
      return response.json();
    },
  });
  if (analytics.isLoading) return <p className="text-sm text-muted-foreground">Loading retention analytics...</p>;
  if (analytics.isError) return <p className="text-sm text-muted-foreground">Retention analytics are unavailable.</p>;
  if (!analytics.data) return null;
  const data = analytics.data;
  return (
    <section className="mt-10" aria-labelledby="retention-title">
      <h2 id="retention-title" className="text-2xl font-bold">Marketplace retention</h2>
      <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-2xl border-2 border-border p-4"><dt className="text-sm text-muted-foreground">Paid orders</dt><dd className="mt-1 text-2xl font-bold">{data.qualifyingPaidOrders}</dd></div>
        <div className="rounded-2xl border-2 border-border p-4"><dt className="text-sm text-muted-foreground">Paid customers</dt><dd className="mt-1 text-2xl font-bold">{data.uniquePaidCustomers}</dd></div>
        <div className="rounded-2xl border-2 border-border p-4"><dt className="text-sm text-muted-foreground">Repeat within 14 days</dt><dd className="mt-1 text-2xl font-bold">{data.repeatCustomersWithin14Days}</dd></div>
        <div className="rounded-2xl border-2 border-border p-4"><dt className="text-sm text-muted-foreground">Marketplace AOV</dt><dd className="mt-1 text-2xl font-bold">{formatRand(data.marketplaceAovCents)}</dd></div>
      </dl>
    </section>
  );
}
