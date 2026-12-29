import {
  addIsoDays,
  parseIsoDate,
  snapToWorkingDay,
  type WorkingCalendar,
} from "../utils/dates";

export type RecurrenceUnit = "day" | "week" | "month";

export interface RecurrenceRule {
  interval: number;
  unit: RecurrenceUnit;
  raw: string;
}

/**
 * Parses human-friendly recurrence expressions (`daily`, `weekly`, `monthly`,
 * `every 2 weeks`, `every 3 days`, `every 1 month`).
 */
export function parseRecurrenceRule(
  raw: string | null | undefined,
): RecurrenceRule | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  if (cleaned === "daily" || cleaned === "every day") {
    return { interval: 1, unit: "day", raw: cleaned };
  }
  if (cleaned === "weekly" || cleaned === "every week") {
    return { interval: 1, unit: "week", raw: cleaned };
  }
  if (cleaned === "biweekly" || cleaned === "fortnightly") {
    return { interval: 2, unit: "week", raw: cleaned };
  }
  if (cleaned === "monthly" || cleaned === "every month") {
    return { interval: 1, unit: "month", raw: cleaned };
  }

  const match = /^every\s+(\d+)\s*(day|days|d|week|weeks|w|month|months|m)$/.exec(
    cleaned,
  );
  if (!match || !match[1] || !match[2]) return null;

  const interval = Number(match[1]);
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) {
    return null;
  }

  const u = match[2];
  const unit: RecurrenceUnit = u.startsWith("d")
    ? "day"
    : u.startsWith("w")
      ? "week"
      : "month";

  return { interval, unit, raw: cleaned };
}

function addMonthsClamped(isoDate: string, months: number): string {
  const parts = parseIsoDate(isoDate);
  if (!parts) return isoDate;
  const totalMonths = parts.year * 12 + (parts.month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  // Last day of targetMonth
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const day = Math.min(parts.day, lastDay);
  return `${String(targetYear).padStart(4, "0")}-${String(targetMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Computes the next occurrence date from `anchorIso` using `rule`.
 */
export function computeNextOccurrence(
  anchorIso: string,
  rule: RecurrenceRule,
  calendar?: WorkingCalendar,
): string {
  let next: string;
  if (rule.unit === "day") {
    next = addIsoDays(anchorIso, rule.interval);
  } else if (rule.unit === "week") {
    next = addIsoDays(anchorIso, rule.interval * 7);
  } else {
    next = addMonthsClamped(anchorIso, rule.interval);
  }
  return calendar ? snapToWorkingDay(next, calendar, 1) : next;
}
