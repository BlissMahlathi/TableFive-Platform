import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getListAuditLogQueryKey } from "@workspace/api-client-react";
import { Bone, ErrorState, btn } from "@/components/states";
import { errorMessage, formatRand } from "@/lib/format";

type AdminStore = {
  id: number;
  slug: string;
  name: string;
  area: string;
  businessType: string;
  status: string;
  isSample: boolean;
  ownerEmail: string | null;
  productCount: number;
};

type AdminCategory = {
  id: number;
  name: string;
  slug: string;
  parentId: number | null;
  isActive: boolean;
};

type AdminProduct = {
  id: number;
  name: string;
  storeName: string;
  storeStatus: string;
  basePriceCents: number;
  isAvailable: boolean;
  isPublished: boolean;
};

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "Request failed.");
  return body;
}

export function AdminStoresPanel() {
  const queryClient = useQueryClient();
  const stores = useQuery({ queryKey: ["admin-stores"], queryFn: () => jsonFetch<AdminStore[]>("/api/admin/stores") });
  const toggleStatus = useMutation({
    mutationFn: ({ id, status }: { id: number; status: "approved" | "suspended" }) =>
      jsonFetch(`/api/admin/stores/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-stores"] });
      void queryClient.invalidateQueries({ queryKey: getListAuditLogQueryKey() });
    },
  });

  return (
    <section className="mt-10" aria-labelledby="admin-stores-heading">
      <h2 id="admin-stores-heading" className="text-2xl font-bold">Stores</h2>
      {stores.isLoading ? <Bone className="mt-3 h-32" /> : stores.isError ? (
        <ErrorState title="Stores did not load" onRetry={() => void stores.refetch()} />
      ) : !stores.data?.length ? (
        <p className="mt-3 text-muted-foreground">No stores yet.</p>
      ) : (
        <div className="table-scroll mt-3 rounded-2xl border border-border bg-card" role="region" aria-label="Stores table" tabIndex={0}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-secondary/50">
              <tr>
                <th className="px-4 py-3 font-semibold">Store</th>
                <th className="px-4 py-3 font-semibold">Area</th>
                <th className="px-4 py-3 font-semibold">Dishes</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {stores.data.map((store) => (
                <tr key={store.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold">{store.name}{store.isSample ? " (sample)" : ""}</p>
                    <p className="text-xs text-muted-foreground">{store.ownerEmail ?? "No owner"}</p>
                  </td>
                  <td className="px-4 py-3">{store.area}</td>
                  <td className="px-4 py-3 tabular-nums">{store.productCount}</td>
                  <td className="px-4 py-3 font-medium capitalize">{store.status.replace(/_/g, " ")}</td>
                  <td className="px-4 py-3 text-right">
                    {store.status === "approved" || store.status === "suspended" ? (
                      <button
                        type="button"
                        disabled={toggleStatus.isPending}
                        onClick={() => toggleStatus.mutate({ id: store.id, status: store.status === "approved" ? "suspended" : "approved" })}
                        className="min-h-9 rounded-full border border-input px-3 font-semibold hover:bg-secondary disabled:opacity-50"
                      >
                        {store.status === "approved" ? "Suspend" : "Reactivate"}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {toggleStatus.isError ? <p className="mt-2 text-sm text-destructive" role="alert">{errorMessage(toggleStatus.error, "Status update failed.")}</p> : null}
    </section>
  );
}

export function AdminCategoriesPanel() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const categories = useQuery({ queryKey: ["admin-categories"], queryFn: () => jsonFetch<AdminCategory[]>("/api/admin/categories") });
  const create = useMutation({
    mutationFn: (categoryName: string) => jsonFetch("/api/admin/categories", { method: "POST", body: JSON.stringify({ name: categoryName }) }),
    onSuccess: () => {
      setName("");
      void queryClient.invalidateQueries({ queryKey: ["admin-categories"] });
      void queryClient.invalidateQueries({ queryKey: getListAuditLogQueryKey() });
    },
  });
  const toggle = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) =>
      jsonFetch(`/api/admin/categories/${id}`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["admin-categories"] }),
  });

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim().length >= 2) create.mutate(name.trim());
  };

  return (
    <section className="mt-10" aria-labelledby="admin-categories-heading">
      <h2 id="admin-categories-heading" className="text-2xl font-bold">Global categories</h2>
      <form onSubmit={onSubmit} className="mt-3 flex max-w-md gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New global category"
          className="min-h-11 flex-1 rounded-xl border border-input bg-card px-3"
          required
          minLength={2}
          maxLength={80}
        />
        <button type="submit" disabled={create.isPending} className={btn.primary}>Add</button>
      </form>
      {create.isError ? <p className="mt-2 text-sm text-destructive" role="alert">{errorMessage(create.error, "Could not add category.")}</p> : null}
      {categories.isLoading ? <Bone className="mt-3 h-24" /> : categories.isError ? (
        <ErrorState title="Categories did not load" onRetry={() => void categories.refetch()} />
      ) : (
        <ul className="mt-4 divide-y divide-border rounded-2xl border border-border bg-card">
          {categories.data?.map((cat) => (
            <li key={cat.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <p className="font-semibold">{cat.name}</p>
                <p className="text-xs text-muted-foreground">{cat.isActive ? "Active" : "Hidden"}</p>
              </div>
              <button
                type="button"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate({ id: cat.id, isActive: !cat.isActive })}
                className="min-h-9 rounded-full border border-input px-3 text-sm font-semibold hover:bg-secondary disabled:opacity-50"
              >
                {cat.isActive ? "Hide" : "Show"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function AdminProductsPanel() {
  const queryClient = useQueryClient();
  const products = useQuery({ queryKey: ["admin-products"], queryFn: () => jsonFetch<AdminProduct[]>("/api/admin/products") });
  const toggle = useMutation({
    mutationFn: ({ id, isPublished }: { id: number; isPublished: boolean }) =>
      jsonFetch(`/api/admin/products/${id}/visibility`, { method: "PATCH", body: JSON.stringify({ isPublished }) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-products"] });
      void queryClient.invalidateQueries({ queryKey: getListAuditLogQueryKey() });
    },
  });

  return (
    <section className="mt-10" aria-labelledby="admin-products-heading">
      <h2 id="admin-products-heading" className="text-2xl font-bold">Product moderation</h2>
      {products.isLoading ? <Bone className="mt-3 h-32" /> : products.isError ? (
        <ErrorState title="Products did not load" onRetry={() => void products.refetch()} />
      ) : !products.data?.length ? (
        <p className="mt-3 text-muted-foreground">No products yet.</p>
      ) : (
        <div className="table-scroll mt-3 rounded-2xl border border-border bg-card" role="region" aria-label="Product moderation table" tabIndex={0}>
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-secondary/50">
              <tr>
                <th className="px-4 py-3 font-semibold">Dish</th>
                <th className="px-4 py-3 font-semibold">Store</th>
                <th className="px-4 py-3 font-semibold">Price</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {products.data.map((product) => (
                <tr key={product.id}>
                  <td className="px-4 py-3 font-semibold">{product.name}</td>
                  <td className="px-4 py-3">{product.storeName}</td>
                  <td className="px-4 py-3 tabular-nums">{formatRand(product.basePriceCents)}</td>
                  <td className="px-4 py-3">{product.isPublished ? "Published" : "Hidden"}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      disabled={toggle.isPending}
                      onClick={() => toggle.mutate({ id: product.id, isPublished: !product.isPublished })}
                      className="min-h-9 rounded-full border border-input px-3 font-semibold hover:bg-secondary disabled:opacity-50"
                    >
                      {product.isPublished ? "Hide" : "Publish"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
