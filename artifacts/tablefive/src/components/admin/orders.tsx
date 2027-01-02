import { useQuery } from "@tanstack/react-query";
import { Bone, ErrorState } from "@/components/states";
import { formatDate, formatRand } from "@/lib/format";
import { orderStatusLabel, type OrderRecord } from "@/lib/orders";

async function fetchAdminOrders(): Promise<OrderRecord[]> {
  const response = await fetch("/api/admin/orders");
  const body = await response.json().catch(() => ({})) as OrderRecord[] & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Orders did not load.");
  return body;
}

export function AdminOrdersPanel() {
  const orders = useQuery({ queryKey: ["admin-orders"], queryFn: fetchAdminOrders });

  return (
    <section className="mt-10" aria-labelledby="admin-orders-heading">
      <h2 id="admin-orders-heading" className="text-2xl font-bold">Orders</h2>
      {orders.isLoading ? <Bone className="mt-3 h-32" /> : orders.isError ? (
        <ErrorState title="Orders did not load" onRetry={() => void orders.refetch()} />
      ) : !orders.data?.length ? (
        <p className="mt-3 text-muted-foreground">No orders placed yet.</p>
      ) : (
        <div className="table-scroll mt-3 rounded-2xl border border-border bg-card" role="region" aria-label="Orders table" tabIndex={0}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-secondary/50">
              <tr>
                <th className="px-4 py-3 font-semibold">Order</th>
                <th className="px-4 py-3 font-semibold">Store</th>
                <th className="px-4 py-3 font-semibold">Fulfilment</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {orders.data.map((order) => (
                <tr key={order.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold">{order.orderNumber}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(order.createdAt, true)}</p>
                  </td>
                  <td className="px-4 py-3">{order.storeName}</td>
                  <td className="px-4 py-3 capitalize">{order.fulfilmentMethod}</td>
                  <td className="px-4 py-3">{orderStatusLabel(order.status)}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatRand(order.totalCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
