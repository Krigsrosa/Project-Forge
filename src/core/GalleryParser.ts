import type {
  DecisionRecord,
  GalleryItemKind,
  GalleryRecord,
  GallerySourceRef,
  LabTestRecord,
  UnifiedGalleryItem,
} from "../models/types";
import { isValidForgeId } from "../utils/identifiers";
import {
  buildIgnoredLineMask,
  extractBalancedInlineFields,
  findFrontmatterEndLine,
  findSafeLineByExplicitId,
  getLineIndent,
  sanitizeInlineFieldValue,
} from "./MarkdownSectionUtils";

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "avif",
]);

const GALLERY_SECTION_ALIASES = ["gallery", "galeria"];
const BULLET_LINE_PATTERN = /^(\s*[-*+])\s+(.+)$/;
const EMBED_OR_WIKILINK_PATTERN = /!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/;

function hashToSuffix(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(8, "0").slice(0, 8);
}

export function deriveFallbackGalleryId(
  projectId: string,
  lineIndex: number,
  filePath: string,
): string {
  return `pfg-${hashToSuffix(`${projectId}:${lineIndex}:${filePath.trim()}`)}`;
}

export function cleanGalleryPath(raw: string): string {
  return raw
    .trim()
    .replace(/^!?\[\[/, "")
    .replace(/\]\]$/, "")
    .split("|")[0]!
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .trim();
}

export function getFileExtension(filePath: string): string {
  const base = filePath.split("/").pop() ?? filePath;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) {
    return "";
  }
  return base.slice(dot + 1).toLowerCase();
}

export function getFileExtensionLabel(filePath: string): string {
  const ext = getFileExtension(filePath);
  return ext ? ext.toUpperCase() : "FILE";
}

export function detectGalleryItemKind(filePath: string): GalleryItemKind {
  return IMAGE_EXTENSIONS.has(getFileExtension(filePath)) ? "image" : "document";
}

function findGallerySectionBounds(lines: readonly string[]): {
  found: boolean;
  headingLine: number;
  endLine: number;
} {
  const ignored = buildIgnoredLineMask(lines);
  const startLine = findFrontmatterEndLine(lines);
  const aliases = new Set(GALLERY_SECTION_ALIASES);
  let headingLine = -1;
  let headingLevel = 0;

  for (let i = startLine; i < lines.length; i++) {
    if (ignored[i]) continue;
    const line = lines[i] ?? "";
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const level = match[1]!.length;
    const text = match[2]!.trim().toLowerCase();

    if (headingLine === -1) {
      if (aliases.has(text)) {
        headingLine = i;
        headingLevel = level;
      }
    } else if (level <= headingLevel) {
      return { found: true, headingLine, endLine: i };
    }
  }

  if (headingLine !== -1) {
    return { found: true, headingLine, endLine: lines.length };
  }
  return { found: false, headingLine: -1, endLine: lines.length };
}

/**
 * Parses explicit gallery entries under `## Gallery` (or `## Galeria`).
 */
export function parseGalleryFromMarkdown(
  projectId: string,
  content: string,
): GalleryRecord[] {
  const lines = content.split(/\r?\n/);
  const bounds = findGallerySectionBounds(lines);
  if (!bounds.found) {
    return [];
  }

  const ignored = buildIgnoredLineMask(lines);
  const items: GalleryRecord[] = [];

  for (let i = bounds.headingLine + 1; i < bounds.endLine; i++) {
    if (ignored[i]) continue;
    const line = lines[i] ?? "";
    const bullet = BULLET_LINE_PATTERN.exec(line);
    if (!bullet || !bullet[2]) continue;

    const rest = bullet[2];
    const linkMatch = EMBED_OR_WIKILINK_PATTERN.exec(rest);
    if (!linkMatch || !linkMatch[1]) continue;

    const filePath = cleanGalleryPath(linkMatch[1]);
    if (!filePath) continue;

    const fields: Record<string, string> = {};
    for (const f of extractBalancedInlineFields(rest)) {
      fields[f.key] = f.value;
    }

    const rawId = fields.id;
    const hasExplicitId = isValidForgeId(rawId, "pfg");
    const id = hasExplicitId
      ? rawId
      : deriveFallbackGalleryId(projectId, i, filePath);

    const rawKind = (fields.kind ?? "").trim().toLowerCase();
    const kind: GalleryItemKind =
      rawKind === "image" || rawKind === "document"
        ? rawKind
        : detectGalleryItemKind(filePath);

    const caption = (fields.caption ?? linkMatch[2] ?? "").trim();

    items.push({
      id,
      projectId,
      filePath,
      kind,
      caption,
      lineIndex: i,
      hasExplicitId,
    });
  }

  return items;
}

/**
 * Serializes a `GalleryRecord` into a portable Obsidian Markdown bullet.
 * Images use `![[...]]` embed syntax; documents use `[[...]]`.
 */
export function serializeGalleryLine(
  item: Omit<GalleryRecord, "lineIndex" | "hasExplicitId">,
): string {
  const cleanedPath = cleanGalleryPath(item.filePath);
  const linkToken =
    item.kind === "image" ? `![[${cleanedPath}]]` : `[[${cleanedPath}]]`;
  const parts: string[] = [
    `- ${linkToken}`,
    `[id:: ${item.id}]`,
    `[kind:: ${item.kind}]`,
  ];
  const safeCaption = sanitizeInlineFieldValue(item.caption);
  if (safeCaption.length > 0) {
    parts.push(`[caption:: ${safeCaption}]`);
  }
  return parts.join(" ");
}

export function upsertGalleryItemInMarkdown(
  content: string,
  item: Omit<GalleryRecord, "lineIndex" | "hasExplicitId">,
  existingLineIndex?: number,
): string {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const ignored = buildIgnoredLineMask(lines);
  const serialized = serializeGalleryLine(item);

  let targetIdx = findSafeLineByExplicitId(lines, item.id);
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

  const bounds = findGallerySectionBounds(lines);
  if (bounds.found) {
    let insertAt = bounds.endLine;
    while (
      insertAt > bounds.headingLine + 1 &&
      (lines[insertAt - 1]?.trim() ?? "") === ""
    ) {
      insertAt -= 1;
    }
    lines.splice(insertAt, 0, serialized);
    return lines.join(eol);
  }

  while (lines.length > 0 && (lines[lines.length - 1]?.trim() ?? "") === "") {
    lines.pop();
  }
  lines.push("", "## Gallery", "", serialized, "");
  return lines.join(eol);
}

export function deleteGalleryItemFromMarkdown(
  content: string,
  galleryId: string,
  existingLineIndex?: number,
): { content: string; deleted: boolean } {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const ignored = buildIgnoredLineMask(lines);

  let targetIdx = findSafeLineByExplicitId(lines, galleryId);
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

/**
 * Aggregates explicit `## Gallery` items, Decision attachments, and Lab Test
 * attachments into a single deduplicated list for the Project Dashboard.
 */
export function buildUnifiedProjectGallery(
  galleryItems: readonly GalleryRecord[],
  decisions: readonly DecisionRecord[],
  labTests: readonly LabTestRecord[],
): UnifiedGalleryItem[] {
  const byKey = new Map<string, UnifiedGalleryItem>();

  const register = (
    rawPath: string,
    source: GallerySourceRef,
    options: {
      kind?: GalleryItemKind;
      caption?: string;
      galleryId?: string;
    } = {},
  ) => {
    const filePath = cleanGalleryPath(rawPath);
    if (!filePath) return;
    const key = filePath.toLowerCase();
    const existing = byKey.get(key);

    if (existing) {
      const alreadyHasSource = existing.sources.some(
        (s) =>
          s.kind === source.kind &&
          s.entityId === source.entityId &&
          s.label === source.label,
      );
      if (!alreadyHasSource) {
        existing.sources.push(source);
      }
      if (!existing.galleryId && options.galleryId) {
        existing.galleryId = options.galleryId;
      }
      if (!existing.caption && options.caption) {
        existing.caption = options.caption;
      }
      return;
    }

    const fileName = filePath.split("/").pop() ?? filePath;
    byKey.set(key, {
      filePath,
      fileName,
      extensionLabel: getFileExtensionLabel(filePath),
      kind: options.kind ?? detectGalleryItemKind(filePath),
      caption: options.caption ?? "",
      galleryId: options.galleryId ?? null,
      sources: [source],
    });
  };

  for (const item of galleryItems) {
    register(
      item.filePath,
      { kind: "gallery", label: "Gallery", entityId: item.id },
      { kind: item.kind, caption: item.caption, galleryId: item.id },
    );
  }

  for (const dec of decisions) {
    for (const att of dec.attachments ?? []) {
      register(att, {
        kind: "decision",
        label: `Decision: ${dec.title}`,
        entityId: dec.id,
      });
    }
  }

  for (const test of labTests) {
    for (const att of test.reportAttachments ?? []) {
      register(att, {
        kind: "lab",
        label: `Lab: ${test.code || test.title}`,
        entityId: test.id,
      });
    }
  }

  // Sort images first, then documents, alphabetically by file name
  return [...byKey.values()].sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === "image" ? -1 : 1;
    }
    return a.fileName.localeCompare(b.fileName);
  });
}
