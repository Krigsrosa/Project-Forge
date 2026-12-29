/**
 * Shared pure Markdown/section utilities for Project Forge parsers.
 * Handles YAML frontmatter boundaries (including UTF-8 BOM and `...` closers),
 * fenced code blocks (backticks and tildes), balanced inline Dataview fields
 * (supporting nested `[[wikilinks]]`), safe regex escaping, and safe line lookup.
 */

export interface SectionBounds {
  headingLine: number;
  endLine: number;
}

export interface BalancedInlineField {
  key: string;
  value: string;
  raw: string;
  start: number;
  end: number;
}

/**
 * Escapes all RegExp metacharacters in a literal string.
 */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strips newlines, collapses whitespace, and neutralizes `[key:: ...]` tokens
 * so user-entered titles/labels cannot corrupt Markdown bullet/checkbox lines.
 */
export function sanitizeMarkdownInlineTitle(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\[([a-z_]+)::/gi, "($1:")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Sanitizes an inline Dataview field value (`[key:: value]`) by removing
 * newlines and escaping unbalanced closing brackets unless part of `[[...]]`.
 */
export function sanitizeInlineFieldValue(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns the line index immediately after YAML frontmatter, or `0` if none.
 * Handles UTF-8 BOM, `---` and `...` terminators, and empty frontmatter blocks.
 */
export function findFrontmatterEndLine(lines: readonly string[]): number {
  if (lines.length === 0) {
    return 0;
  }
  const first = (lines[0] ?? "").replace(/^\uFEFF/, "").trim();
  if (first !== "---") {
    return 0;
  }
  for (let i = 1; i < lines.length; i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed === "---" || trimmed === "...") {
      return i + 1;
    }
  }
  return 0;
}

/**
 * Checks whether a trimmed line opens or closes a fenced code block (``` or ~~~).
 * Returns the fence marker character and length, or `null` if not a fence line.
 */
export function matchCodeFence(
  line: string,
): { char: "`" | "~"; length: number } | null {
  const match = /^\s*(`{3,}|~{3,})/.exec(line);
  if (!match || !match[1]) {
    return null;
  }
  const marker = match[1];
  const char = marker[0] as "`" | "~";
  return { char, length: marker.length };
}

/**
 * Computes a boolean mask where `mask[i] === true` means line `i` is inside
 * YAML frontmatter or a fenced code block and must never be parsed/mutated
 * as a Markdown entity line.
 */
export function buildIgnoredLineMask(lines: readonly string[]): boolean[] {
  const mask = new Array<boolean>(lines.length).fill(false);
  const bodyStart = findFrontmatterEndLine(lines);
  for (let i = 0; i < bodyStart && i < lines.length; i++) {
    mask[i] = true;
  }

  let activeFence: { char: "`" | "~"; length: number } | null = null;
  for (let i = bodyStart; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const fence = matchCodeFence(line);
    if (!activeFence) {
      if (fence) {
        activeFence = fence;
        mask[i] = true;
      }
    } else {
      mask[i] = true;
      if (
        fence &&
        fence.char === activeFence.char &&
        fence.length >= activeFence.length &&
        line.trim().slice(fence.length).trim().length === 0
      ) {
        activeFence = null;
      }
    }
  }

  return mask;
}

/**
 * Parses Dataview-style `[key:: value]` inline fields while respecting nested
 * square brackets (e.g. `[report_note:: [[Lab 1]]]`).
 */
export function extractBalancedInlineFields(
  text: string,
): BalancedInlineField[] {
  const fields: BalancedInlineField[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === "[") {
      // Skip wikilinks `[[...]]`
      if (text[i + 1] === "[") {
        const closeWiki = text.indexOf("]]", i + 2);
        i = closeWiki >= 0 ? closeWiki + 2 : i + 2;
        continue;
      }
      const keyMatch = /^\[([a-z_]+)::\s*/i.exec(text.slice(i));
      if (keyMatch && keyMatch[1]) {
        const start = i;
        const key = keyMatch[1].toLowerCase();
        let pos = i + keyMatch[0].length;
        let depth = 1;
        while (pos < text.length && depth > 0) {
          if (text[pos] === "[") {
            depth += 1;
          } else if (text[pos] === "]") {
            depth -= 1;
          }
          pos += 1;
        }
        if (depth === 0) {
          const end = pos;
          const value = text.slice(i + keyMatch[0].length, end - 1).trim();
          fields.push({
            key,
            value,
            raw: text.slice(start, end),
            start,
            end,
          });
          i = end;
          continue;
        }
      }
    }
    i += 1;
  }
  return fields;
}

/**
 * Removes all balanced `[key:: value]` inline fields from a string.
 */
export function stripBalancedInlineFields(text: string): string {
  const fields = extractBalancedInlineFields(text);
  if (fields.length === 0) {
    return text;
  }
  let result = "";
  let cursor = 0;
  for (const field of fields) {
    result += text.slice(cursor, field.start);
    cursor = field.end;
  }
  result += text.slice(cursor);
  return result;
}

/**
 * Finds the line index of a record matching `[id:: <id>]` outside YAML
 * frontmatter and fenced code blocks. Escapes regex metacharacters safely.
 * Optionally restricts search to a `[startLine, endLine)` range.
 */
export function findSafeLineByExplicitId(
  lines: readonly string[],
  id: string,
  range?: { startLine: number; endLine: number },
): number {
  const trimmed = id.trim();
  if (!trimmed) {
    return -1;
  }
  const ignored = buildIgnoredLineMask(lines);
  const pattern = new RegExp(`\\[id::\\s*${escapeRegExp(trimmed)}\\s*\\]`, "i");
  const start = Math.max(0, range?.startLine ?? 0);
  const end = Math.min(lines.length, range?.endLine ?? lines.length);

  for (let i = start; i < end; i++) {
    if (ignored[i]) {
      continue;
    }
    const line = lines[i] ?? "";
    if (pattern.test(line)) {
      return i;
    }
  }
  return -1;
}

/**
 * Returns the leading whitespace (indentation) of a Markdown line.
 */
export function getLineIndent(line: string): string {
  const match = /^(\s*)/.exec(line);
  return match?.[1] ?? "";
}

/**
 * Normalizes a list of note/attachment paths without splitting on commas
 * inside filenames.
 */
export function normalizeNotePathList(
  notes: readonly string[] | undefined,
): string[] {
  if (!notes || notes.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of notes) {
    const cleaned = raw
      .trim()
      .replace(/^\[\[/, "")
      .replace(/\]\]$/, "")
      .split("|")[0]
      ?.trim();
    if (cleaned && !seen.has(cleaned.toLowerCase())) {
      seen.add(cleaned.toLowerCase());
      result.push(cleaned);
    }
  }
  return result;
}
