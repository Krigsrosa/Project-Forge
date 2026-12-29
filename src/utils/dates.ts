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
