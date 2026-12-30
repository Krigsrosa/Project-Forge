/**
 * Prefixes for stable, path-independent Project Forge entity identifiers.
 */
export type ForgeEntityPrefix =
  | "pf"
  | "pft"
  | "pfm"
  | "pfr"
  | "pfd"
  | "pfi"
  | "pfc"
  | "pfl"
  | "pflt"
  | "pfg";

const ID_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const DEFAULT_RANDOM_LENGTH = 8;
const FORGE_ID_PATTERN =
  /^(pf|pft|pfm|pfr|pfd|pfi|pfc|pfl|pflt|pfg)-[a-z0-9]{4,32}$/;

/**
 * Generates cryptographically strong random bytes using Web Crypto when
 * available (standard in Obsidian Desktop & Mobile), with a safe fallback.
 */
function getRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
    return bytes;
  }

  for (let i = 0; i < length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

/**
 * Generates a collision-resistant, human-scannable stable identifier
 * decoupled from note titles and file paths.
 */
export function generateForgeId(
  prefix: ForgeEntityPrefix,
  length: number = DEFAULT_RANDOM_LENGTH,
): string {
  const safeLength = Math.max(4, Math.min(32, Math.floor(length)));
  const bytes = getRandomBytes(safeLength);
  let suffix = "";

  for (let i = 0; i < safeLength; i++) {
    const byte = bytes[i] ?? 0;
    suffix += ID_ALPHABET[byte % ID_ALPHABET.length] ?? "0";
  }

  return `${prefix}-${suffix}`;
}

export function generateProjectId(): string {
  return generateForgeId("pf");
}

export function generateTaskId(): string {
  return generateForgeId("pft");
}

export function generateMilestoneId(): string {
  return generateForgeId("pfm");
}

export function generateDecisionId(): string {
  return generateForgeId("pfd");
}

export function generateRiskId(): string {
  return generateForgeId("pfr");
}

export function generateIssueId(): string {
  return generateForgeId("pfi");
}

export function generateChangeLogId(): string {
  return generateForgeId("pfc");
}

export function generateExternalLinkId(): string {
  return generateForgeId("pfl");
}

export function generateLabTestId(): string {
  return generateForgeId("pflt");
}

export function generateGalleryItemId(): string {
  return generateForgeId("pfg");
}

/**
 * Checks whether a string conforms to the Project Forge stable ID format.
 * Optionally enforces a specific entity prefix.
 */
export function isValidForgeId(
  value: unknown,
  expectedPrefix?: ForgeEntityPrefix,
): value is string {
  if (typeof value !== "string") {
    return false;
  }
  if (!FORGE_ID_PATTERN.test(value)) {
    return false;
  }
  if (expectedPrefix !== undefined) {
    return value.startsWith(`${expectedPrefix}-`);
  }
  return true;
}
