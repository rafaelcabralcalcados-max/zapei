import type { SubscriptionStatus } from '../types/zapei';

export const PLAN_CYCLE_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Local 00:00:00.000 of the calendar day containing `ts`. */
export function startOfLocalDayMs(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
}

/** Local 00:00:00.000 of the calendar day immediately AFTER `ts`. */
export function startOfNextLocalDayMs(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
}

/** Local 23:59:59.999 after adding `days` calendar days to `baseTs` (DST-safe). */
export function addCalendarDaysEndOfDay(baseTs: number, days: number): number {
  const d = new Date(baseTs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 23, 59, 59, 999).getTime();
}

/** End of yesterday (local 23:59:59.999) — used when expiring a plan immediately. */
export function endOfYesterdayMs(nowMs = Date.now()): number {
  return startOfLocalDayMs(nowMs) - 1;
}

export function formatPlanDatePtBr(ms?: number): string {
  if (!ms || ms <= 0) return '—';
  return new Date(ms).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export interface EvaluatedSubscriptionCycle {
  rawStatus: SubscriptionStatus;
  effectiveStatus: SubscriptionStatus;
  /** Due date timestamp (local 23:59:59.999 of the 30th day). 0 if free or legacy active without end date. */
  endsAt: number;
  /** Timestamp when expiration takes effect (00:00 of the day AFTER due date). */
  expiresAt: number;
  /** Full calendar days remaining until due date (0 on due day or expired). */
  daysLeft: number;
  /** True on the exact calendar day the plan/trial reaches its due date. */
  isDueToday: boolean;
  /** True when 1..3 calendar days remain before due date. */
  isExpiringSoon: boolean;
  /** True when stored status is still active/trial but we are already on the next day after due date. */
  needsPersistExpiration: boolean;
}

/**
 * Evaluates a user's 30-day plan or trial cycle using local calendar days:
 * - Before due day: active / trial with `daysLeft >= 1`
 * - On due day (`today === dueDay`): still active / trial with `isDueToday = true` (expires tomorrow)
 * - Next day after due day (`today > dueDay`): automatically `effectiveStatus = 'expired'`
 *   without ever deleting any storefront or user data.
 */
export function evaluateSubscriptionCycle(params: {
  rawStatus?: SubscriptionStatus | null;
  subscriptionEndsAt?: number | null;
  trialEndsAt?: number | null;
  nowMs?: number;
}): EvaluatedSubscriptionCycle {
  const rawStatus: SubscriptionStatus =
    params.rawStatus === 'active' ||
    params.rawStatus === 'trial' ||
    params.rawStatus === 'expired' ||
    params.rawStatus === 'free'
      ? params.rawStatus
      : 'free';

  const nowMs = params.nowMs ?? Date.now();
  const subEndsAt =
    typeof params.subscriptionEndsAt === 'number' && params.subscriptionEndsAt > 0
      ? params.subscriptionEndsAt
      : 0;
  const trialEndsAt =
    typeof params.trialEndsAt === 'number' && params.trialEndsAt > 0 ? params.trialEndsAt : 0;

  let endsAt = 0;
  if (rawStatus === 'active') {
    endsAt = subEndsAt;
  } else if (rawStatus === 'trial') {
    endsAt = trialEndsAt;
  } else if (rawStatus === 'expired') {
    endsAt = Math.max(subEndsAt, trialEndsAt);
  }

  if (endsAt <= 0) {
    return {
      rawStatus,
      effectiveStatus: rawStatus,
      endsAt: 0,
      expiresAt: 0,
      daysLeft: 0,
      isDueToday: false,
      isExpiringSoon: false,
      needsPersistExpiration: false,
    };
  }

  const todayStart = startOfLocalDayMs(nowMs);
  const dueDayStart = startOfLocalDayMs(endsAt);
  const expiresAt = startOfNextLocalDayMs(endsAt);

  if (rawStatus === 'expired') {
    return {
      rawStatus,
      effectiveStatus: 'expired',
      endsAt,
      expiresAt,
      daysLeft: 0,
      isDueToday: false,
      isExpiringSoon: false,
      needsPersistExpiration: false,
    };
  }

  // Next day after due date -> expired automatically
  if (nowMs >= expiresAt || todayStart > dueDayStart) {
    return {
      rawStatus,
      effectiveStatus: 'expired',
      endsAt,
      expiresAt,
      daysLeft: 0,
      isDueToday: false,
      isExpiringSoon: false,
      needsPersistExpiration: rawStatus === 'active' || rawStatus === 'trial',
    };
  }

  // Exact due day -> still active/trial today, warning to renew before expiring tomorrow
  if (todayStart === dueDayStart) {
    return {
      rawStatus,
      effectiveStatus: rawStatus,
      endsAt,
      expiresAt,
      daysLeft: 0,
      isDueToday: true,
      isExpiringSoon: false,
      needsPersistExpiration: false,
    };
  }

  // Still valid before due day
  const calendarDaysLeft = Math.max(1, Math.round((dueDayStart - todayStart) / MS_PER_DAY));
  return {
    rawStatus,
    effectiveStatus: rawStatus,
    endsAt,
    expiresAt,
    daysLeft: calendarDaysLeft,
    isDueToday: false,
    isExpiringSoon: calendarDaysLeft <= 3,
    needsPersistExpiration: false,
  };
}

/**
 * Computes the next 30-day validity end timestamp when a payment is confirmed:
 * - If currently active and still valid (including on the due day): extends +30 calendar days from current due date.
 * - If expired, free, trial, or without a prior due date: counts 30 calendar days from payment confirmation (`nowMs`).
 */
export function computeNext30DayPlanEndMs(params: {
  rawStatus?: SubscriptionStatus | null;
  subscriptionEndsAt?: number | null;
  nowMs?: number;
  days?: number;
}): number {
  const nowMs = params.nowMs ?? Date.now();
  const days = params.days ?? PLAN_CYCLE_DAYS;
  const currentEndsAt =
    typeof params.subscriptionEndsAt === 'number' && params.subscriptionEndsAt > 0
      ? params.subscriptionEndsAt
      : 0;

  const isCurrentlyValidActive =
    params.rawStatus === 'active' &&
    currentEndsAt > 0 &&
    startOfLocalDayMs(nowMs) <= startOfLocalDayMs(currentEndsAt);

  const baseTs = isCurrentlyValidActive ? currentEndsAt : nowMs;
  return addCalendarDaysEndOfDay(baseTs, days);
}

/**
 * Computes the next 30-day trial end timestamp (used on initial trial activation or Admin Trial +30d).
 */
export function computeNext30DayTrialEndMs(
  currentTrialEndsAt?: number | null,
  nowMs = Date.now(),
  days = PLAN_CYCLE_DAYS
): number {
  const existing =
    typeof currentTrialEndsAt === 'number' && currentTrialEndsAt > 0 ? currentTrialEndsAt : 0;
  const isStillValid = existing > 0 && startOfLocalDayMs(nowMs) <= startOfLocalDayMs(existing);
  const baseTs = isStillValid ? existing : nowMs;
  return addCalendarDaysEndOfDay(baseTs, days);
}
