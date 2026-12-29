import type {
  ProjectMetadata,
  PropertyMapping,
  ValidationResult,
} from "../models/types";
import { isValidDateRange, isValidIsoDate } from "./dates";
import { isValidForgeId } from "./identifiers";

const YAML_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * Normalizes a vault-relative folder path by trimming whitespace, converting
 * backslashes to forward slashes, collapsing repeated slashes, and removing
 * leading/trailing slashes.
 */
export function normalizeFolderPath(rawPath: string): string {
  return rawPath
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

/**
 * Parses a newline- or comma-separated list of folder paths into a clean,
 * deduplicated list of normalized vault-relative folder paths.
 */
export function parseFolderList(input: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of input.split(/[\n,]/)) {
    const normalized = normalizeFolderPath(part);
    if (normalized.length > 0 && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  return result;
}

/**
 * Parses a comma-separated list of non-empty option labels (e.g., statuses or
 * priorities), preserving order while removing duplicates.
 */
export function parseOptionList(input: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of input.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }

  return result;
}

/**
 * Validates a single YAML frontmatter key name.
 */
export function isValidYamlKey(key: unknown): key is string {
  return typeof key === "string" && YAML_KEY_PATTERN.test(key.trim());
}

/**
 * Validates that every property mapping key is syntactically valid and unique
 * so no two canonical fields can overwrite each other in frontmatter.
 */
export function validatePropertyMapping(
  mapping: PropertyMapping,
): ValidationResult {
  const errors: string[] = [];
  const usedKeys = new Map<string, string>();

  const entries = Object.entries(mapping) as Array<
    [keyof PropertyMapping, string]
  >;
  for (const [field, rawKey] of entries) {
    const key = typeof rawKey === "string" ? rawKey.trim() : "";
    if (!isValidYamlKey(key)) {
      errors.push(
        `Invalid YAML key for "${field}": "${rawKey}". Use letters, numbers, underscores, or hyphens starting with a letter or underscore.`,
      );
      continue;
    }

    const existingField = usedKeys.get(key);
    if (existingField !== undefined) {
      errors.push(
        `Duplicate YAML key "${key}" mapped to both "${existingField}" and "${field}".`,
      );
    } else {
      usedKeys.set(key, field);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Validates an optional progress percentage (must be null or finite 0..100).
 */
export function isValidProgress(progress: unknown): boolean {
  if (progress === null || progress === undefined) {
    return true;
  }
  return (
    typeof progress === "number" &&
    Number.isFinite(progress) &&
    progress >= 0 &&
    progress <= 100
  );
}

/**
 * Validates a canonical ProjectMetadata object.
 */
export function validateProjectMetadata(
  project: Partial<ProjectMetadata>,
): ValidationResult {
  const errors: string[] = [];

  if (!isValidForgeId(project.id, "pf")) {
    errors.push(
      `Project ID must match "pf-<alphanumeric>" format (received "${String(project.id)}").`,
    );
  }

  if (typeof project.name !== "string" || project.name.trim().length === 0) {
    errors.push("Project name must be a non-empty string.");
  }

  if (
    project.startDate !== undefined &&
    project.startDate !== null &&
    project.startDate !== "" &&
    !isValidIsoDate(project.startDate)
  ) {
    errors.push(
      `Invalid start date "${project.startDate}". Expected YYYY-MM-DD.`,
    );
  }

  if (
    project.endDate !== undefined &&
    project.endDate !== null &&
    project.endDate !== "" &&
    !isValidIsoDate(project.endDate)
  ) {
    errors.push(`Invalid end date "${project.endDate}". Expected YYYY-MM-DD.`);
  }

  if (!isValidDateRange(project.startDate, project.endDate)) {
    errors.push("Project end date cannot be earlier than start date.");
  }

  if (!isValidProgress(project.progress)) {
    errors.push("Project progress must be a number between 0 and 100.");
  }

  return { valid: errors.length === 0, errors };
}
