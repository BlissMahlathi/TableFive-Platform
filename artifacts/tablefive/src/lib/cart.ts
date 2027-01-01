import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "@/hooks/use-session";

export type CartModifier = {
  groupId: number;
  groupName: string;
  optionId: number;
  optionName: string;
  priceDeltaCents: number;
};

export type CartItem = {
  id: number;
  storeId: number;
  storeName: string;
  storeSlug: string;
  offersDelivery: boolean;
  offersCollection: boolean;
  deliveryFeeCents: number;
  productId: number;
  productName: string;
  imageUrl: string | null;
  unitPriceCents: number;
  extrasCents: number;
  quantity: number;
  lineTotalCents: number;
  instructions: string | null;
  isAvailable: boolean;
  modifiers: CartModifier[];
};

export type CartVendorGroup = {
  storeId: number;
  storeName: string;
  storeSlug: string;
  offersDelivery: boolean;
  offersCollection: boolean;
  deliveryFeeCents: number;
  subtotalCents: number;
  itemCount: number;
  items: CartItem[];
};

export type CartResponse = {
  items: CartItem[];
  vendors: CartVendorGroup[];
  itemCount: number;
  subtotalCents: number;
};

export const CART_QUERY_KEY = ["cart"] as const;

async function cartFetch(url: string, init?: RequestInit): Promise<CartResponse> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await response.json().catch(() => ({})) as CartResponse & { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? "Something went wrong with your cart.");
  }
  return body;
}

export function useCart() {
  const { isLoaded, isSignedIn } = useSession();
  return useQuery({
    queryKey: CART_QUERY_KEY,
    queryFn: () => cartFetch("/api/cart"),
    enabled: isLoaded && isSignedIn,
    staleTime: 15_000,
  });
}

export function useAddToCart() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      productId: number;
      quantity: number;
      modifierOptionIds: number[];
      instructions?: string | null;
    }) => cartFetch("/api/cart/items", { method: "POST", body: JSON.stringify(input) }),
    onSuccess: (data) => client.setQueryData(CART_QUERY_KEY, data),
  });
}

export function useUpdateCartItem() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: {
      id: number;
      quantity?: number;
      modifierOptionIds?: number[];
      instructions?: string | null;
    }) => cartFetch(`/api/cart/items/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    onSuccess: (data) => client.setQueryData(CART_QUERY_KEY, data),
  });
}

export function useRemoveCartItem() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => cartFetch(`/api/cart/items/${id}`, { method: "DELETE" }),
    onSuccess: (data) => client.setQueryData(CART_QUERY_KEY, data),
  });
}

export function useClearCart() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => cartFetch("/api/cart", { method: "DELETE" }),
    onSuccess: (data) => client.setQueryData(CART_QUERY_KEY, data),
  });
}
