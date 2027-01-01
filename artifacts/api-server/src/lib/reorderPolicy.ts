export type ReorderModifier = {
  groupName: string;
  optionName: string;
  priceDeltaCents: number;
};

export type ReorderConfiguration = {
  productId: number;
  instructions: string | null;
  modifiers: Array<{ groupId: number; optionId: number }>;
};

export function normalizeReorderInstructions(value: string | null | undefined): string | null {
  const normalized = (value ?? "").trim().replace(/\s+/g, " ");
  return normalized ? normalized.slice(0, 300) : null;
}

export function reorderConfigurationKey(configuration: ReorderConfiguration): string {
  const modifierIds = [...new Set(configuration.modifiers.map((modifier) => `${modifier.groupId}:${modifier.optionId}`))]
    .sort((a, b) => a.localeCompare(b));
  return JSON.stringify([
    configuration.productId,
    normalizeReorderInstructions(configuration.instructions),
    modifierIds,
  ]);
}

export function mergeReorderQuantity(existingQuantity: number, requestedQuantity: number): number {
  const existing = Number.isInteger(existingQuantity) && existingQuantity > 0 ? existingQuantity : 0;
  const requested = Number.isInteger(requestedQuantity) && requestedQuantity > 0 ? requestedQuantity : 0;
  return Math.min(20, existing + requested);
}

export function reorderLineAvailable(input: {
  isPublished: boolean;
  isAvailable: boolean;
  canSell: boolean;
  stockQuantity: number | null;
  requestedQuantity: number;
}): boolean {
  if (!input.isPublished || !input.isAvailable || !input.canSell) return false;
  if (!Number.isInteger(input.requestedQuantity) || input.requestedQuantity < 1) return false;
  if (input.requestedQuantity > 20) return false;
  return input.stockQuantity === null || input.stockQuantity >= input.requestedQuantity;
}

export function resolveHistoricalModifier(input: {
  groupName: string;
  optionName: string;
  assignedGroups: Array<{
    id: number;
    name: string;
    isActive: boolean;
    options: Array<{ id: number; name: string; isAvailable: boolean }>;
  }>;
}):
  | { groupId: number; optionId: number }
  | null {
  const matches: Array<{ groupId: number; optionId: number }> = [];
  for (const group of input.assignedGroups) {
    if (!group.isActive || group.name !== input.groupName) continue;
    for (const option of group.options) {
      if (option.name === input.optionName && option.isAvailable) {
        matches.push({ groupId: group.id, optionId: option.id });
      }
    }
  }
  return matches.length === 1 ? matches[0]! : null;
}
