export const DELIVERY_TIME_ZONE = "Africa/Johannesburg";
const WEEK_MINUTES = 7 * 24 * 60;
const WEEKDAY_NUMBER: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function deliveryRulesFeatureEnabled(): boolean {
  return process.env.TABLEFIVE_DELIVERY_RULES_ENABLED === "true";
}

export type DeliveryWindowRule = {
  id: number;
  dayOfWeek: number;
  startLocalTime: string;
  endLocalTime: string;
  deliveryAllowed: boolean;
  radiusMeters: number | null;
  deliveryFeeOverrideCents: number | null;
};

export type DeliveryRuleSettings = {
  version: number;
  timezone: string;
  collectionEnabled: boolean;
  deliveryEnabled: boolean;
  latitude: number | null;
  longitude: number | null;
  minimumOrderCents: number;
  baseDeliveryFeeCents: number;
  freeDeliveryThresholdCents: number | null;
  defaultRadiusMeters: number;
};

type LocalDateTime = {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
};

export type DeliveryQuote = {
  available: boolean;
  status: "available" | "closed" | "outside_radius" | "below_minimum" | "not_offered" | "invalid_location";
  message: string;
  deliveryFeeCents: number;
  distanceMeters: number | null;
  radiusMeters: number | null;
  minimumOrderCents: number;
  freeDeliveryThresholdCents: number | null;
  ruleVersion: number;
  windowId: number | null;
  activeWindowEndsAt: string | null;
  nextOpenAt: string | null;
};

export type DeliveryScheduleState = {
  status: "available" | "closed" | "not_offered";
  radiusMeters: number | null;
  feeCents: number;
  activeWindowEndsAt: string | null;
  nextOpenAt: string | null;
};

export type DeliveryRuleActor = { id: string; role: "customer" | "vendor" | "admin" };
export type DeliveryRuleStoreAccess = { ownerUserId: string | null; status: string };

export function canManageDeliveryRules(actor: DeliveryRuleActor, store: DeliveryRuleStoreAccess): boolean {
  return actor.role !== "customer" && actor.id === store.ownerUserId && store.status === "approved";
}

function localParts(instant: Date, timezone: string): LocalDateTime {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(formatter.formatToParts(instant).map((part) => [part.type, part.value]));
  const weekday = WEEKDAY_NUMBER[parts.weekday ?? ""];
  if (weekday === undefined) throw new Error(`Unsupported weekday returned for ${timezone}`);
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function timeMinutes(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) throw new Error("Delivery times must use HH:MM");
  return Number(match[1]) * 60 + Number(match[2]);
}

function localDateToUtc(parts: Omit<LocalDateTime, "weekday">, timezone: string): Date {
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  let estimate = target;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const seen = localParts(new Date(estimate), timezone);
    const observed = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
    const correction = target - observed;
    estimate += correction;
    if (correction === 0) break;
  }
  return new Date(estimate);
}

function endInstant(
  now: Date,
  window: DeliveryWindowRule,
  startDayOffset: -1 | 0,
  timezone: string,
): Date {
  const local = localParts(now, timezone);
  const end = timeMinutes(window.endLocalTime);
  const start = timeMinutes(window.startLocalTime);
  const crossesMidnight = end <= start;
  const addDay = startDayOffset === 0 && crossesMidnight;
  const endDate = new Date(Date.UTC(local.year, local.month - 1, local.day + (addDay ? 1 : 0)));
  return localDateToUtc({
    year: endDate.getUTCFullYear(),
    month: endDate.getUTCMonth() + 1,
    day: endDate.getUTCDate(),
    hour: Math.floor(end / 60),
    minute: end % 60,
  }, timezone);
}

function findActiveWindow(windows: DeliveryWindowRule[], now: Date, timezone: string) {
  const local = localParts(now, timezone);
  const currentMinutes = local.hour * 60 + local.minute;
  for (const window of windows) {
    const start = timeMinutes(window.startLocalTime);
    const end = timeMinutes(window.endLocalTime);
    if (start < end && window.dayOfWeek === local.weekday && currentMinutes >= start && currentMinutes < end) {
      return { window, startDayOffset: 0 as const, endsAt: endInstant(now, window, 0, timezone) };
    }
    if (start > end) {
      if (window.dayOfWeek === local.weekday && currentMinutes >= start) {
        return { window, startDayOffset: 0 as const, endsAt: endInstant(now, window, 0, timezone) };
      }
      const previousDay = (local.weekday + 6) % 7;
      if (window.dayOfWeek === previousDay && currentMinutes < end) {
        return { window, startDayOffset: -1 as const, endsAt: endInstant(now, window, -1, timezone) };
      }
    }
  }
  return null;
}

function nextOpening(windows: DeliveryWindowRule[], now: Date, timezone: string): Date | null {
  const local = localParts(now, timezone);
  const base = new Date(Date.UTC(local.year, local.month - 1, local.day));
  const candidates: Date[] = [];
  for (let delta = 0; delta <= 7; delta += 1) {
    const date = new Date(base.getTime() + delta * 86_400_000);
    const weekday = date.getUTCDay();
    for (const window of windows) {
      if (!window.deliveryAllowed || window.dayOfWeek !== weekday) continue;
      const start = timeMinutes(window.startLocalTime);
      if (delta === 0 && start <= local.hour * 60 + local.minute) continue;
      candidates.push(localDateToUtc({
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour: Math.floor(start / 60),
        minute: start % 60,
      }, timezone));
    }
  }
  return candidates
    .filter((candidate) => candidate.getTime() > now.getTime())
    .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
}

export function deliveryScheduleState(
  settings: DeliveryRuleSettings,
  windows: DeliveryWindowRule[],
  now = new Date(),
): DeliveryScheduleState {
  if (!settings.deliveryEnabled) {
    return { status: "not_offered", radiusMeters: null, feeCents: 0, activeWindowEndsAt: null, nextOpenAt: null };
  }
  const active = findActiveWindow(windows, now, settings.timezone);
  const nextOpenAt = nextOpening(windows, now, settings.timezone)?.toISOString() ?? null;
  if (!active || !active.window.deliveryAllowed) {
    return {
      status: "closed",
      radiusMeters: active?.window.radiusMeters ?? settings.defaultRadiusMeters,
      feeCents: settings.baseDeliveryFeeCents,
      activeWindowEndsAt: active?.endsAt.toISOString() ?? null,
      nextOpenAt,
    };
  }
  return {
    status: "available",
    radiusMeters: active.window.radiusMeters ?? settings.defaultRadiusMeters,
    feeCents: active.window.deliveryFeeOverrideCents ?? settings.baseDeliveryFeeCents,
    activeWindowEndsAt: active.endsAt.toISOString(),
    nextOpenAt,
  };
}

export function distanceMeters(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const earthRadiusMeters = 6_371_000;
  const latDelta = radians(to.latitude - from.latitude);
  const lonDelta = radians(to.longitude - from.longitude);
  const rawA = Math.sin(latDelta / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(lonDelta / 2) ** 2;
  const a = Math.min(1, Math.max(0, rawA));
  return Math.round(earthRadiusMeters * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function weeklySegments(window: DeliveryWindowRule): Array<[number, number]> {
  const start = window.dayOfWeek * 1440 + timeMinutes(window.startLocalTime);
  let end = window.dayOfWeek * 1440 + timeMinutes(window.endLocalTime);
  if (end <= start) end += 1440;
  if (end <= WEEK_MINUTES) return [[start, end]];
  return [[start, WEEK_MINUTES], [0, end - WEEK_MINUTES]];
}

export function validateDeliveryWindows(windows: DeliveryWindowRule[]): string | null {
  if (windows.length > 56) return "Use no more than 56 delivery windows";
  for (const window of windows) {
    if (!Number.isInteger(window.dayOfWeek) || window.dayOfWeek < 0 || window.dayOfWeek > 6) {
      return "Choose a valid weekday for every delivery window";
    }
    if (window.radiusMeters !== null
      && (!Number.isInteger(window.radiusMeters) || window.radiusMeters < 100 || window.radiusMeters > 500_000)) {
      return "Delivery window radius must be between 0.1 and 500 km";
    }
    try {
      if (timeMinutes(window.startLocalTime) === timeMinutes(window.endLocalTime)) {
        return "A delivery window cannot start and end at the same time";
      }
    } catch {
      return "Delivery window times must use HH:MM";
    }
  }
  for (let left = 0; left < windows.length; left += 1) {
    const leftSegments = weeklySegments(windows[left]!);
    for (let right = left + 1; right < windows.length; right += 1) {
      const rightSegments = weeklySegments(windows[right]!);
      if (leftSegments.some(([leftStart, leftEnd]) => rightSegments.some(([rightStart, rightEnd]) =>
        leftStart < rightEnd && rightStart < leftEnd))) {
        return "Delivery windows cannot overlap; use one window for each active period";
      }
    }
  }
  return null;
}

export function validateDeliveryRuleConfiguration(input: {
  collectionEnabled: boolean;
  deliveryEnabled: boolean;
  latitude: number | null;
  longitude: number | null;
  minimumOrderCents: number;
  baseDeliveryFeeCents: number;
  freeDeliveryThresholdCents: number | null;
  defaultRadiusMeters: number;
  windows: DeliveryWindowRule[];
}): string | null {
  if (!input.collectionEnabled && !input.deliveryEnabled) return "Enable collection, delivery, or both";
  if ((input.latitude === null) !== (input.longitude === null)) return "Set both coordinates or clear both";
  if (input.deliveryEnabled) {
    if (input.latitude === null || input.longitude === null) {
      return "Set a private store location before enabling delivery";
    }
    if (input.latitude < -90 || input.latitude > 90 || input.longitude < -180 || input.longitude > 180) {
      return "Set valid store coordinates before enabling delivery";
    }
    if (!input.windows.some((window) => window.deliveryAllowed)) {
      return "Add at least one delivery window before enabling delivery";
    }
  } else if (input.windows.some((window) => window.deliveryAllowed)) {
    return "Turn delivery on or mark each delivery window as paused";
  }
  if (!Number.isInteger(input.minimumOrderCents) || input.minimumOrderCents < 0 || input.minimumOrderCents > 10_000_000
    || !Number.isInteger(input.baseDeliveryFeeCents) || input.baseDeliveryFeeCents < 0 || input.baseDeliveryFeeCents > 10_000_000
    || (input.freeDeliveryThresholdCents !== null
      && (!Number.isInteger(input.freeDeliveryThresholdCents) || input.freeDeliveryThresholdCents < 0 || input.freeDeliveryThresholdCents > 10_000_000))
    || !Number.isInteger(input.defaultRadiusMeters) || input.defaultRadiusMeters < 100 || input.defaultRadiusMeters > 500_000) {
    return "Check the fee, minimum order, free-delivery threshold, and radius values";
  }
  return validateDeliveryWindows(input.windows);
}

export function quoteDelivery(input: {
  settings: DeliveryRuleSettings;
  windows: DeliveryWindowRule[];
  customerLocation: { latitude: number; longitude: number };
  subtotalCents: number;
  now?: Date;
}): DeliveryQuote {
  const { settings, windows } = input;
  const now = input.now ?? new Date();
  const validLocation = Number.isFinite(input.customerLocation.latitude)
    && input.customerLocation.latitude >= -90 && input.customerLocation.latitude <= 90
    && Number.isFinite(input.customerLocation.longitude)
    && input.customerLocation.longitude >= -180 && input.customerLocation.longitude <= 180;
  const empty = {
    deliveryFeeCents: 0,
    distanceMeters: null,
    radiusMeters: null,
    minimumOrderCents: settings.minimumOrderCents,
    freeDeliveryThresholdCents: settings.freeDeliveryThresholdCents,
    ruleVersion: settings.version,
    windowId: null,
    activeWindowEndsAt: null,
  };
  if (!settings.deliveryEnabled) {
    return { ...empty, available: false, status: "not_offered", message: "This store has delivery turned off.", nextOpenAt: null };
  }
  if (!validLocation || settings.latitude === null || settings.longitude === null) {
    return { ...empty, available: false, status: "invalid_location", message: "Share a valid delivery location to check this store.", nextOpenAt: null };
  }

  const active = findActiveWindow(windows, now, settings.timezone);
  if (!active || !active.window.deliveryAllowed) {
    const nextOpenAt = nextOpening(windows, now, settings.timezone);
    return {
      ...empty,
      available: false,
      status: "closed",
      message: active ? "Delivery is paused during this time window." : "This store is outside its delivery hours.",
      nextOpenAt: nextOpenAt?.toISOString() ?? null,
    };
  }

  const distance = distanceMeters(
    { latitude: settings.latitude, longitude: settings.longitude },
    input.customerLocation,
  );
  const radius = active.window.radiusMeters ?? settings.defaultRadiusMeters;
  const feeBeforeThreshold = active.window.deliveryFeeOverrideCents ?? settings.baseDeliveryFeeCents;
  const fee = settings.freeDeliveryThresholdCents !== null
    && input.subtotalCents >= settings.freeDeliveryThresholdCents
    ? 0
    : feeBeforeThreshold;
  const activeWindowEndsAt = active.endsAt.toISOString();
  const nextOpenAt = nextOpening(windows, now, settings.timezone)?.toISOString() ?? null;
  const common = {
    deliveryFeeCents: fee,
    distanceMeters: distance,
    radiusMeters: radius,
    minimumOrderCents: settings.minimumOrderCents,
    freeDeliveryThresholdCents: settings.freeDeliveryThresholdCents,
    ruleVersion: settings.version,
    windowId: active.window.id,
    activeWindowEndsAt,
  };
  if (distance > radius) {
    return { ...common, available: false, status: "outside_radius", message: "This delivery location is outside the active radius.", nextOpenAt: null };
  }
  if (input.subtotalCents < settings.minimumOrderCents) {
    return { ...common, available: false, status: "below_minimum", message: "Add items to meet this store's minimum delivery order.", nextOpenAt: null };
  }
  return { ...common, available: true, status: "available", message: "Delivery is available for this location.", nextOpenAt };
}
