const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export interface CalendarDateParts {
  year: number;
  month: number;
  day: number;
}

/**
 * Parses a calendar-only ISO 8601 date string (`YYYY-MM-DD`) and verifies
 * that the calendar date actually exists (including leap year rules).
 * Returns `null` if invalid.
 */
export function parseIsoDate(value: unknown): CalendarDateParts | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  const match = ISO_DATE_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  // Construct in UTC to avoid local timezone DST/offset shifts.
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

/**
 * Returns true if the input is a valid `YYYY-MM-DD` calendar date.
 */
export function isValidIsoDate(value: unknown): value is string {
  return parseIsoDate(value) !== null;
}

/**
 * Formats a JavaScript Date into a local calendar `YYYY-MM-DD` string.
 */
export function formatLocalDateToIso(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Formats a UTC Date into a `YYYY-MM-DD` string.
 */
export function formatUtcDateToIso(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isoToUtcEpochMs(isoDate: string): number {
  const parts = parseIsoDate(isoDate);
  if (!parts) {
    throw new Error(`Invalid ISO date: "${isoDate}"`);
  }
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

/**
 * Computes exact whole calendar days from `startIso` to `endIso`
 * (`endIso - startIso`) using UTC midnight to prevent DST drift.
 */
export function diffIsoDays(startIso: string, endIso: string): number {
  return Math.round(
    (isoToUtcEpochMs(endIso) - isoToUtcEpochMs(startIso)) / MS_PER_DAY,
  );
}

/**
 * Shifts a valid `YYYY-MM-DD` date by `deltaDays` (positive or negative)
 * using UTC calendar arithmetic without timezone or DST drift.
 */
export function addIsoDays(isoDate: string, deltaDays: number): string {
  const ms = isoToUtcEpochMs(isoDate) + Math.trunc(deltaDays) * MS_PER_DAY;
  return formatUtcDateToIso(new Date(ms));
}

/**
 * Returns the day of week (0 = Sunday .. 6 = Saturday) for a valid ISO date.
 */
export function getIsoDayOfWeek(isoDate: string): number {
  return new Date(isoToUtcEpochMs(isoDate)).getUTCDay();
}

/**
 * Returns the ISO-8601 week number (1..53) for a valid `YYYY-MM-DD` date.
 */
export function getIsoWeekNumber(isoDate: string): number {
  const date = new Date(isoToUtcEpochMs(isoDate));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.ceil(((date.getTime() - yearStart) / MS_PER_DAY + 1) / 7);
}

/**
 * Compares two valid `YYYY-MM-DD` dates.
 * Returns -1 if `a < b`, 0 if equal, 1 if `a > b`.
 * Throws if either input is not a valid ISO calendar date.
 */
export function compareIsoDates(a: string, b: string): -1 | 0 | 1 {
  const parsedA = parseIsoDate(a);
  const parsedB = parseIsoDate(b);

  if (!parsedA || !parsedB) {
    throw new Error(`Invalid ISO date comparison: "${a}" vs "${b}"`);
  }

  const normalizedA = a.trim();
  const normalizedB = b.trim();
  if (normalizedA < normalizedB) return -1;
  if (normalizedA > normalizedB) return 1;
  return 0;
}

/**
 * Validates an optional start/end date pair.
 * Empty/null dates are permitted; when both are present, `startDate <= endDate`
 * must hold.
 */
export function isValidDateRange(
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): boolean {
  const hasStart =
    startDate !== null && startDate !== undefined && startDate !== "";
  const hasEnd = endDate !== null && endDate !== undefined && endDate !== "";

  if (hasStart && !isValidIsoDate(startDate)) {
    return false;
  }
  if (hasEnd && !isValidIsoDate(endDate)) {
    return false;
  }
  if (hasStart && hasEnd) {
    return compareIsoDates(startDate, endDate) <= 0;
  }
  return true;
}

/**
 * Working-day calendar configuration for Gantt, CPM, and cascade scheduling.
 */
export interface WorkingCalendar {
  /** Days of week considered working days (0 = Sun .. 6 = Sat). Default Mon-Fri [1,2,3,4,5]. */
  workingDays: readonly number[];
  /** Explicit holiday ISO dates (`YYYY-MM-DD`) excluded from working days. */
  holidays: readonly string[];
}

export const DEFAULT_WORKING_CALENDAR: WorkingCalendar = {
  workingDays: [1, 2, 3, 4, 5],
  holidays: [],
};

export function isWorkingDay(
  isoDate: string,
  calendar: WorkingCalendar = DEFAULT_WORKING_CALENDAR,
): boolean {
  const dow = getIsoDayOfWeek(isoDate);
  if (!calendar.workingDays.includes(dow)) {
    return false;
  }
  return !calendar.holidays.includes(isoDate);
}

/**
 * Snaps a date forward (or backward if `direction === -1`) to the nearest
 * working day according to `calendar`.
 */
export function snapToWorkingDay(
  isoDate: string,
  calendar: WorkingCalendar = DEFAULT_WORKING_CALENDAR,
  direction: 1 | -1 = 1,
): string {
  if (calendar.workingDays.length === 0) return isoDate;
  let cursor = isoDate;
  for (let guard = 0; guard < 366; guard++) {
    if (isWorkingDay(cursor, calendar)) {
      return cursor;
    }
    cursor = addIsoDays(cursor, direction);
  }
  return isoDate;
}

/**
 * Shifts `isoDate` by `deltaWorkingDays` working days, skipping non-working
 * days and configured holidays.
 */
export function addWorkingDays(
  isoDate: string,
  deltaWorkingDays: number,
  calendar: WorkingCalendar = DEFAULT_WORKING_CALENDAR,
): string {
  if (calendar.workingDays.length === 0 || deltaWorkingDays === 0) {
    return addIsoDays(isoDate, deltaWorkingDays);
  }
  const step: 1 | -1 = deltaWorkingDays > 0 ? 1 : -1;
  let remaining = Math.abs(Math.trunc(deltaWorkingDays));
  let cursor = isoDate;
  let guard = 0;
  while (remaining > 0 && guard < 3660) {
    cursor = addIsoDays(cursor, step);
    guard += 1;
    if (isWorkingDay(cursor, calendar)) {
      remaining -= 1;
    }
  }
  return cursor;
}

/**
 * Counts working days elapsed from `startIso` to `endIso` (signed).
 */
export function diffWorkingDays(
  startIso: string,
  endIso: string,
  calendar: WorkingCalendar = DEFAULT_WORKING_CALENDAR,
): number {
  if (calendar.workingDays.length === 0) {
    return diffIsoDays(startIso, endIso);
  }
  const cmp = compareIsoDates(startIso, endIso);
  if (cmp === 0) return 0;
  const step: 1 | -1 = cmp < 0 ? 1 : -1;
  let cursor = startIso;
  let count = 0;
  let guard = 0;
  while (cursor !== endIso && guard < 3660) {
    cursor = addIsoDays(cursor, step);
    guard += 1;
    if (isWorkingDay(cursor, calendar)) {
      count += step;
    }
  }
  return count;
}
