export type CartModifierGroupRule = {
  id: number;
  name: string;
  minSelect: number;
  maxSelect: number;
  isActive: boolean;
  options: Array<{
    id: number;
    name: string;
    priceDeltaCents: number;
    isAvailable: boolean;
  }>;
};

export type ValidatedModifier = {
  groupId: number;
  groupName: string;
  optionId: number;
  optionName: string;
  priceDeltaCents: number;
};

export const MAX_CART_ITEM_QUANTITY = 20;
export const MAX_CART_INSTRUCTIONS_LENGTH = 500;

export function normalizeInstructions(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_CART_INSTRUCTIONS_LENGTH);
}

export function validateModifierSelections(
  groups: CartModifierGroupRule[],
  rawOptionIds: number[],
): { ok: true; selected: ValidatedModifier[]; extrasCents: number } | { ok: false; error: string } {
  const uniqueIds = [...new Set(rawOptionIds)];
  const activeGroups = groups.filter((g) => g.isActive);
  const optionLookup = new Map<number, { group: CartModifierGroupRule; option: CartModifierGroupRule["options"][number] }>();

  for (const group of activeGroups) {
    for (const option of group.options) {
      optionLookup.set(option.id, { group, option });
    }
  }

  const countsByGroup = new Map<number, number>();
  const selected: ValidatedModifier[] = [];

  for (const optionId of uniqueIds) {
    const found = optionLookup.get(optionId);
    if (!found) {
      return { ok: false, error: "One of the selected options is no longer valid for this dish" };
    }
    if (!found.option.isAvailable) {
      return { ok: false, error: `"${found.option.name}" is currently unavailable` };
    }
    countsByGroup.set(found.group.id, (countsByGroup.get(found.group.id) ?? 0) + 1);
    selected.push({
      groupId: found.group.id,
      groupName: found.group.name,
      optionId: found.option.id,
      optionName: found.option.name,
      priceDeltaCents: found.option.priceDeltaCents,
    });
  }

  for (const group of activeGroups) {
    const count = countsByGroup.get(group.id) ?? 0;
    if (count < group.minSelect) {
      return { ok: false, error: `Please choose at least ${group.minSelect} option(s) for "${group.name}"` };
    }
    if (count > group.maxSelect) {
      return { ok: false, error: `You can choose at most ${group.maxSelect} option(s) for "${group.name}"` };
    }
  }

  selected.sort((a, b) => a.groupId - b.groupId || a.optionId - b.optionId);
  const extrasCents = selected.reduce((sum, item) => sum + item.priceDeltaCents, 0);
  return { ok: true, selected, extrasCents };
}

export type CartItemDTO = {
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
  modifiers: ValidatedModifier[];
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
  items: CartItemDTO[];
};

export function groupCartByVendor(items: CartItemDTO[]) {
  const byStore = new Map<number, CartVendorGroup>();
  for (const item of items) {
    let group = byStore.get(item.storeId);
    if (!group) {
      group = {
        storeId: item.storeId,
        storeName: item.storeName,
        storeSlug: item.storeSlug,
        offersDelivery: item.offersDelivery,
        offersCollection: item.offersCollection,
        deliveryFeeCents: item.deliveryFeeCents,
        subtotalCents: 0,
        itemCount: 0,
        items: [],
      };
      byStore.set(item.storeId, group);
    }
    group.items.push(item);
    group.subtotalCents += item.lineTotalCents;
    group.itemCount += item.quantity;
  }

  const vendors = [...byStore.values()].sort((a, b) => a.storeName.localeCompare(b.storeName));
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const subtotalCents = items.reduce((sum, i) => sum + i.lineTotalCents, 0);
  return { items, vendors, itemCount, subtotalCents };
}
