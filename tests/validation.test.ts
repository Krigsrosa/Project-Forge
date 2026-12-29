import { describe, expect, it } from "vitest";
import { DEFAULT_PROPERTY_MAPPING } from "../src/settings/defaults";
import {
  isValidProgress,
  isValidYamlKey,
  normalizeFolderPath,
  parseFolderList,
  parseOptionList,
  validateProjectMetadata,
  validatePropertyMapping,
} from "../src/utils/validation";

describe("validation utilities", () => {
  it("normalizes vault-relative folder paths consistently", () => {
    expect(normalizeFolderPath(" /Projects/Active/ ")).toBe("Projects/Active");
    expect(normalizeFolderPath("Work\\\\Initiatives\\Q1\\")).toBe(
      "Work/Initiatives/Q1",
    );
    expect(normalizeFolderPath("///")).toBe("");
  });

  it("parses and deduplicates folder lists from newlines and commas", () => {
    expect(
      parseFolderList("Projects/\nWork/Active, /Projects, , Archive\\Old"),
    ).toEqual(["Projects", "Work/Active", "Archive/Old"]);
  });

  it("parses and deduplicates option lists", () => {
    expect(parseOptionList("planned, active, planned, , completed ")).toEqual([
      "planned",
      "active",
      "completed",
    ]);
  });

  it("validates YAML property key syntax", () => {
    expect(isValidYamlKey("project_forge_id")).toBe(true);
    expect(isValidYamlKey("start-date")).toBe(true);
    expect(isValidYamlKey("_internal")).toBe(true);
    expect(isValidYamlKey("")).toBe(false);
    expect(isValidYamlKey("123invalid")).toBe(false);
    expect(isValidYamlKey("has space")).toBe(false);
    expect(isValidYamlKey("key:colon")).toBe(false);
  });

  it("detects duplicate or invalid YAML property mappings", () => {
    expect(validatePropertyMapping(DEFAULT_PROPERTY_MAPPING).valid).toBe(true);

    const duplicateResult = validatePropertyMapping({
      ...DEFAULT_PROPERTY_MAPPING,
      endDate: DEFAULT_PROPERTY_MAPPING.startDate,
    });
    expect(duplicateResult.valid).toBe(false);
    expect(duplicateResult.errors[0]).toContain("Duplicate YAML key");

    const invalidKeyResult = validatePropertyMapping({
      ...DEFAULT_PROPERTY_MAPPING,
      owner: "bad key",
    });
    expect(invalidKeyResult.valid).toBe(false);
  });

  it("validates progress bounds", () => {
    expect(isValidProgress(null)).toBe(true);
    expect(isValidProgress(0)).toBe(true);
    expect(isValidProgress(50)).toBe(true);
    expect(isValidProgress(100)).toBe(true);
    expect(isValidProgress(-1)).toBe(false);
    expect(isValidProgress(101)).toBe(false);
    expect(isValidProgress(Number.NaN)).toBe(false);
  });

  it("validates canonical ProjectMetadata objects", () => {
    const valid = validateProjectMetadata({
      id: "pf-abc12345",
      name: "Example Project",
      startDate: "2027-01-10",
      endDate: "2027-06-30",
      progress: 25,
    });
    expect(valid.valid).toBe(true);

    const invalid = validateProjectMetadata({
      id: "bad-id",
      name: "   ",
      startDate: "2027-06-30",
      endDate: "2027-01-10",
      progress: 150,
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThanOrEqual(4);
  });
});
