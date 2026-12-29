import {
  EXTERNAL_LINK_KINDS,
  EXTERNAL_PROVIDER_IDS,
  type ExternalLinkKind,
  type ExternalLinkRecord,
  type ExternalProviderId,
} from "../models/types";
import {
  buildIgnoredLineMask,
  findSafeLineByExplicitId,
  getLineIndent,
} from "../core/MarkdownSectionUtils";
import { isValidForgeId } from "../utils/identifiers";

const INLINE_FIELD_PATTERN = /\[([a-z_]+)::\s*([^\]]*)\]/gi;
const MD_LINK_PATTERN = /\[([^\]]+)\]\(([^)\s]+)\)/;
const BARE_URL_PATTERN = /(https?:\/\/[^\s<>()]+|file:\/\/[^\s<>()]+)/i;
const BULLET_LINE_PATTERN = /^(\s*[-*+])\s+(.+)$/;

const EXTERNAL_LINK_SECTION_ALIASES = ["external links", "documents"];

const ALLOWED_URL_PROTOCOLS = new Set([
  "https:",
  "http:",
  "file:",
  "obsidian:",
  "msteams:",
  "onedrive:",
]);

function hashToSuffix(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(8, "0").slice(0, 8);
}

function sanitizeInlineValue(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .replace(/[[\]]/g, "")
    .trim();
}

function sanitizeLinkLabel(label: string): string {
  return label
    .replace(/[\r\n]+/g, " ")
    .replace(/[[\]()]/g, "")
    .trim();
}

/**
 * Validates and normalizes an external URL:
 * - Rejects unsafe protocols (`javascript:`, `data:`, `vbscript:`, etc.)
 * - Rejects embedded credentials (`https://user:pass@host`) so secrets are
 *   never written into Markdown notes.
 */
export function validateAndSanitizeExternalUrl(rawUrl: string): {
  valid: boolean;
  url: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, url: "", error: "URL is required." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      url: "",
      error: `Invalid URL "${trimmed}". Include a valid scheme such as https://.`,
    };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (!ALLOWED_URL_PROTOCOLS.has(protocol)) {
    return {
      valid: false,
      url: "",
      error: `Unsupported or unsafe URL scheme "${protocol}". Allowed: https, http, file, obsidian, msteams, onedrive.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      url: "",
      error:
        "URLs containing embedded credentials (username:password@) are not allowed in Markdown notes.",
    };
  }

  return { valid: true, url: parsed.toString() };
}

/**
 * Pure offline provider detection from an external URL's hostname/scheme.
 */
export function detectProviderFromUrl(rawUrl: string): ExternalProviderId {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    const protocol = parsed.protocol.toLowerCase();

    if (host === "github.com" || host.endsWith(".github.com")) {
      return "github";
    }
    if (host === "gitlab.com" || host.includes("gitlab")) {
      return "gitlab";
    }
    if (
      host === "drive.google.com" ||
      host === "docs.google.com" ||
      host.endsWith(".google.com")
    ) {
      return "google-drive";
    }
    if (
      host.endsWith(".sharepoint.com") ||
      host === "sharepoint.com" ||
      host === "onedrive.live.com" ||
      protocol === "onedrive:"
    ) {
      return "sharepoint";
    }
    if (
      host === "tasks.office.com" ||
      host === "planner.cloud.microsoft" ||
      host.includes("planner")
    ) {
      return "planner";
    }
    if (
      host === "teams.microsoft.com" ||
      host === "teams.live.com" ||
      protocol === "msteams:"
    ) {
      return "teams";
    }
  } catch {
    // Fall through to generic
  }
  return "generic";
}

/**
 * Suggests an `ExternalLinkKind` from a URL and detected provider.
 */
export function suggestKindFromUrl(
  rawUrl: string,
  provider: ExternalProviderId = detectProviderFromUrl(rawUrl),
): ExternalLinkKind {
  const lower = rawUrl.toLowerCase();
  if (
    provider === "github" ||
    provider === "gitlab" ||
    provider === "planner" ||
    provider === "teams"
  ) {
    return "project-ref";
  }
  if (
    lower.includes("/folders/") ||
    lower.includes("shared%20documents") ||
    lower.includes("/forms/allitems") ||
    lower.startsWith("onedrive:")
  ) {
    return "cloud-folder";
  }
  if (
    provider === "google-drive" ||
    provider === "sharepoint" ||
    /\.(pdf|docx?|xlsx?|pptx?|csv)(\?|$)/i.test(lower)
  ) {
    return "document";
  }
  return "url";
}

/**
 * Extracts a compact external reference (e.g., `owner/repo` for GitHub/GitLab,
 * Drive file/folder ID, Planner plan ID) from a URL when recognizable.
 */
export function extractExternalRefFromUrl(
  rawUrl: string,
  provider: ExternalProviderId = detectProviderFromUrl(rawUrl),
): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const segments = parsed.pathname.split("/").filter(Boolean);

    if (provider === "github" && segments.length >= 2) {
      const repo = `${segments[0]}/${segments[1]}`;
      if (
        (segments[2] === "issues" || segments[2] === "pull") &&
        segments[3] &&
        /^\d+$/.test(segments[3])
      ) {
        return `${repo}#${segments[3]}`;
      }
      return repo;
    }

    if (provider === "gitlab" && segments.length >= 2) {
      const dashIdx = segments.indexOf("-");
      const pathParts =
        dashIdx > 0 ? segments.slice(0, dashIdx) : segments.slice(0, 2);
      return pathParts.join("/");
    }

    if (provider === "google-drive") {
      const dIdx = segments.indexOf("d");
      if (dIdx !== -1 && segments[dIdx + 1]) {
        return segments[dIdx + 1]!;
      }
      const fIdx = segments.indexOf("folders");
      if (fIdx !== -1 && segments[fIdx + 1]) {
        return segments[fIdx + 1]!;
      }
      const idParam = parsed.searchParams.get("id");
      if (idParam) return idParam;
    }

    if (provider === "planner") {
      const planId = parsed.searchParams.get("planId");
      if (planId) return planId;
      // Planner places the plan ID inside the hash fragment
      // (e.g. "#/plantaskboard?planId=..."), which URLSearchParams ignores.
      const hashMatch = /[?&#]planId=([^&#]+)/i.exec(parsed.hash);
      if (hashMatch?.[1]) return decodeURIComponent(hashMatch[1]);
    }

    if (provider === "teams") {
      const groupId = parsed.searchParams.get("groupId");
      if (groupId) return groupId;
    }

    if (provider === "sharepoint" && segments[0] === "sites" && segments[1]) {
      return `sites/${segments[1]}`;
    }
  } catch {
    // Ignore parse errors
  }
  return "";
}

function findFrontmatterEndLine(lines: readonly string[]): number {
  if (lines[0]?.trim() !== "---") return 0;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === "---") return i + 1;
  }
  return 0;
}

function parseLinkKind(
  raw: string | undefined,
  url: string,
  provider: ExternalProviderId,
): ExternalLinkKind {
  const lower = raw?.trim().toLowerCase();
  if (lower && (EXTERNAL_LINK_KINDS as readonly string[]).includes(lower)) {
    return lower as ExternalLinkKind;
  }
  return suggestKindFromUrl(url, provider);
}

function parseProvider(
  raw: string | undefined,
  url: string,
): ExternalProviderId {
  const lower = raw?.trim().toLowerCase();
  if (lower && (EXTERNAL_PROVIDER_IDS as readonly string[]).includes(lower)) {
    return lower as ExternalProviderId;
  }
  return detectProviderFromUrl(url);
}

/**
 * Parses external links stored under `## External Links` or `## Documents` in
 * a project Markdown note. Supports both structured Project Forge lines and
 * plain hand-written Markdown links (`- [Spec](https://...)`).
 */
export function parseExternalLinksFromMarkdown(
  projectId: string,
  content: string,
): ExternalLinkRecord[] {
  const lines = content.split(/\r?\n/);
  const startLine = findFrontmatterEndLine(lines);
  const aliasSet = new Set(EXTERNAL_LINK_SECTION_ALIASES);
  const links: ExternalLinkRecord[] = [];

  let inCodeBlock = false;
  let inSection = false;
  let sectionLevel = 0;

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const headingMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!.trim().toLowerCase();
      if (aliasSet.has(text)) {
        inSection = true;
        sectionLevel = level;
      } else if (inSection && level <= sectionLevel) {
        inSection = false;
      }
      continue;
    }

    if (!inSection) continue;

    const bullet = BULLET_LINE_PATTERN.exec(line);
    if (!bullet) continue;
    const rawRest = bullet[2]!;

    const fields: Record<string, string> = {};
    const withoutFields = rawRest.replace(
      INLINE_FIELD_PATTERN,
      (_m, key: string, value: string) => {
        fields[key.trim().toLowerCase()] = value.trim();
        return " ";
      },
    );

    let label = "";
    let rawUrl = "";
    const mdMatch = MD_LINK_PATTERN.exec(withoutFields);
    if (mdMatch) {
      label = mdMatch[1]!.trim();
      rawUrl = mdMatch[2]!.trim();
    } else {
      const bareMatch = BARE_URL_PATTERN.exec(withoutFields);
      if (bareMatch) {
        rawUrl = bareMatch[1]!.trim();
        label = withoutFields.replace(bareMatch[0], "").trim() || rawUrl;
      }
    }

    if (!rawUrl) continue;
    const urlCheck = validateAndSanitizeExternalUrl(rawUrl);
    if (!urlCheck.valid) continue;

    const hasExplicitId = isValidForgeId(fields.id, "pfl");
    const id = hasExplicitId
      ? fields.id!
      : `pfl-${hashToSuffix(`${projectId}:link:${i}:${urlCheck.url}`)}`;

    const provider = parseProvider(fields.provider, urlCheck.url);
    const kind = parseLinkKind(fields.kind, urlCheck.url, provider);
    const externalRef =
      fields.ref?.trim() || extractExternalRefFromUrl(urlCheck.url, provider);

    links.push({
      id,
      projectId,
      label: label || urlCheck.url,
      url: urlCheck.url,
      kind,
      provider,
      externalRef,
      notes: fields.notes?.trim() ?? "",
      lineIndex: i,
      hasExplicitId,
    });
  }

  return links;
}

/**
 * Serializes an `ExternalLinkRecord` into a standard Markdown link bullet
 * under `## External Links`. Credentials are never written.
 */
export function serializeExternalLinkLine(
  link: Omit<ExternalLinkRecord, "lineIndex" | "hasExplicitId">,
): string {
  const safeLabel = sanitizeLinkLabel(link.label) || link.url;
  const safeUrl = link.url.replace(/\(/g, "%28").replace(/\)/g, "%29");
  const parts: string[] = [`- [${safeLabel}](${safeUrl})`];
  parts.push(`[id:: ${link.id}]`);
  parts.push(`[kind:: ${link.kind}]`);
  if (link.provider !== "generic") {
    parts.push(`[provider:: ${link.provider}]`);
  }
  if (link.externalRef.trim()) {
    parts.push(`[ref:: ${sanitizeInlineValue(link.externalRef)}]`);
  }
  if (link.notes.trim()) {
    parts.push(`[notes:: ${sanitizeInlineValue(link.notes)}]`);
  }
  return parts.join(" ");
}

function findLineByExplicitId(lines: readonly string[], id: string): number {
  return findSafeLineByExplicitId(lines, id);
}

function findSectionInsertIndex(
  lines: readonly string[],
  aliases: readonly string[],
): { found: boolean; insertIndex: number } {
  const startLine = findFrontmatterEndLine(lines);
  const aliasSet = new Set(aliases.map((a) => a.toLowerCase()));
  let inCodeBlock = false;
  let headingIndex = -1;
  let headingLevel = 0;

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const level = match[1]!.length;
    const text = match[2]!.trim().toLowerCase();

    if (headingIndex === -1) {
      if (aliasSet.has(text)) {
        headingIndex = i;
        headingLevel = level;
      }
    } else if (level <= headingLevel) {
      let insertAt = i;
      while (
        insertAt > headingIndex + 1 &&
        lines[insertAt - 1]?.trim() === ""
      ) {
        insertAt -= 1;
      }
      return { found: true, insertIndex: insertAt };
    }
  }

  if (headingIndex !== -1) {
    let insertAt = lines.length;
    while (insertAt > headingIndex + 1 && lines[insertAt - 1]?.trim() === "") {
      insertAt -= 1;
    }
    return { found: true, insertIndex: insertAt };
  }

  return { found: false, insertIndex: lines.length };
}

export function upsertExternalLinkInMarkdown(
  content: string,
  link: Omit<ExternalLinkRecord, "lineIndex" | "hasExplicitId">,
  existingLineIndex?: number,
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const serialized = serializeExternalLinkLine(link);

  const ignored = buildIgnoredLineMask(lines);
  let targetIdx = findLineByExplicitId(lines, link.id);
  if (
    targetIdx === -1 &&
    existingLineIndex !== undefined &&
    existingLineIndex >= 0 &&
    existingLineIndex < lines.length &&
    !ignored[existingLineIndex] &&
    BULLET_LINE_PATTERN.test(lines[existingLineIndex] ?? "")
  ) {
    targetIdx = existingLineIndex;
  }

  if (targetIdx !== -1) {
    const indent = getLineIndent(lines[targetIdx] ?? "");
    lines[targetIdx] = `${indent}${serialized}`;
    return lines.join(eol);
  }

  // Prefer `## External Links`, fallback to `## Documents`, or append `## External Links`
  const extSection = findSectionInsertIndex(lines, ["external links"]);
  if (extSection.found) {
    lines.splice(extSection.insertIndex, 0, serialized);
    return lines.join(eol);
  }

  const docsSection = findSectionInsertIndex(lines, ["documents"]);
  if (docsSection.found) {
    lines.splice(docsSection.insertIndex, 0, serialized);
    return lines.join(eol);
  }

  while (lines.length > 0 && lines[lines.length - 1]?.trim() === "") {
    lines.pop();
  }
  lines.push("", "## External Links", "", serialized, "");
  return lines.join(eol);
}

export function deleteExternalLinkFromMarkdown(
  content: string,
  linkId: string,
  existingLineIndex?: number,
): { content: string; deleted: boolean } {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);

  const ignored = buildIgnoredLineMask(lines);
  let targetIdx = findLineByExplicitId(lines, linkId);
  if (
    targetIdx === -1 &&
    existingLineIndex !== undefined &&
    existingLineIndex >= 0 &&
    existingLineIndex < lines.length &&
    !ignored[existingLineIndex] &&
    BULLET_LINE_PATTERN.test(lines[existingLineIndex] ?? "")
  ) {
    targetIdx = existingLineIndex;
  }

  if (targetIdx === -1) {
    return { content, deleted: false };
  }

  lines.splice(targetIdx, 1);
  return { content: lines.join(eol), deleted: true };
}
