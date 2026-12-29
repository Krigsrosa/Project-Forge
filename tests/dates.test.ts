import { describe, expect, it } from "vitest";
import {
  compareIsoDates,
  formatLocalDateToIso,
  isValidDateRange,
  isValidIsoDate,
  parseIsoDate,
} from "../src/utils/dates";

describe("date utilities", () => {
  it("parses and validates valid ISO calendar dates including leap years", () => {
    expect(parseIsoDate("2027-01-10")).toEqual({
      year: 2027,
      month: 1,
      day: 10,
    });
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2028-02-29")).toBe(true);
    expect(isValidIsoDate("2000-02-29")).toBe(true);
  });

  it("rejects non-existent calendar dates and invalid formats", () => {
    expect(isValidIsoDate("2027-02-29")).toBe(false); // non-leap year
    expect(isValidIsoDate("1900-02-29")).toBe(false); // century non-leap year
    expect(isValidIsoDate("2027-02-30")).toBe(false);
    expect(isValidIsoDate("2027-04-31")).toBe(false);
    expect(isValidIsoDate("2027-13-01")).toBe(false);
    expect(isValidIsoDate("2027-00-10")).toBe(false);
    expect(isValidIsoDate("01-10-2027")).toBe(false);
    expect(isValidIsoDate("2027-1-5")).toBe(false);
    expect(isValidIsoDate("2027-01-10T10:00:00Z")).toBe(false);
    expect(isValidIsoDate(null)).toBe(false);
  });

  it("formats local Date objects to YYYY-MM-DD", () => {
    const date = new Date(2027, 5, 3); // June 3, 2027 (0-indexed month)
    expect(formatLocalDateToIso(date)).toBe("2027-06-03");
  });

  it("compares valid ISO dates deterministically", () => {
    expect(compareIsoDates("2027-01-10", "2027-06-30")).toBe(-1);
    expect(compareIsoDates("2027-06-30", "2027-06-30")).toBe(0);
    expect(compareIsoDates("2027-07-01", "2027-06-30")).toBe(1);
    expect(() => compareIsoDates("invalid", "2027-06-30")).toThrow();
  });

  it("validates optional and bounded date ranges", () => {
    expect(isValidDateRange(null, null)).toBe(true);
    expect(isValidDateRange("2027-01-10", null)).toBe(true);
    expect(isValidDateRange(null, "2027-06-30")).toBe(true);
    expect(isValidDateRange("2027-01-10", "2027-01-10")).toBe(true);
    expect(isValidDateRange("2027-01-10", "2027-06-30")).toBe(true);
    expect(isValidDateRange("2027-06-30", "2027-01-10")).toBe(false);
    expect(isValidDateRange("2027-02-30", "2027-06-30")).toBe(false);
  });
});
