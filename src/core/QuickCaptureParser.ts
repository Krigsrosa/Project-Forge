import type { ProjectRecord } from "../models/types";
import { addIsoDays, isValidIsoDate } from "../utils/dates";

/**
 * Pure natural-syntax parser for Quick Capture Modal (Feature D.1).
 * Example:
 *   `Validar protótipo #website @Alex !high due:2027-02-15 est:4h repeat:weekly [[Spec]]`
 */

export interface QuickCaptureParsedTask {
  title: string;
  projectQuery: string | null;
  matchedProjectId: string | null;
  owner: string;
  priority: string | null;
  startDate: string | null;
  dueDate: string | null;
  estimatedHours: number | null;
  recurrence: string | null;
  relatedNotes: string[];
}

function resolveRelativeDateToken(token: string, todayIso: string): string | null {
  const lower = token.trim().toLowerCase();
  if (isValidIsoDate(lower)) return lower;
  if (lower === "today" || lower === "hoje") return todayIso;
  if (lower === "tomorrow" || lower === "amanha" || lower === "amanhã") {
    return addIsoDays(todayIso, 1);
  }
  const relDays = /^\+(\d+)d$/i.exec(lower);
  if (relDays?.[1]) {
    return addIsoDays(todayIso, Number(relDays[1]));
  }
  const relWeeks = /^\+(\d+)w$/i.exec(lower);
  if (relWeeks?.[1]) {
    return addIsoDays(todayIso, Number(relWeeks[1]) * 7);
  }
  return null;
}

export function parseQuickCaptureInput(
  rawInput: string,
  projects: readonly ProjectRecord[],
  todayIso: string,
): QuickCaptureParsedTask {
  let working = rawInput.trim();
  let projectQuery: string | null = null;
  let owner = "";
  let priority: string | null = null;
  let startDate: string | null = null;
  let dueDate: string | null = null;
  let estimatedHours: number | null = null;
  let recurrence: string | null = null;
  const relatedNotes: string[] = [];

  // Extract [[wikilinks]]
  working = working.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, (_m, target: string) => {
    const cleaned = target.trim();
    if (cleaned && !relatedNotes.includes(cleaned)) {
      relatedNotes.push(cleaned);
    }
    return " ";
  });

  // Extract key:value tokens (due:, start:, est:, repeat:)
  working = working.replace(
    /\b(due|start|est|repeat):([^\s]+)/gi,
    (_m, key: string, val: string) => {
      const k = key.toLowerCase();
      if (k === "due") {
        const d = resolveRelativeDateToken(val, todayIso);
        if (d) dueDate = d;
      } else if (k === "start") {
        const d = resolveRelativeDateToken(val, todayIso);
        if (d) startDate = d;
      } else if (k === "est") {
        const num = Number(val.replace(/h$/i, ""));
        if (Number.isFinite(num) && num >= 0) {
          estimatedHours = Math.round(num * 100) / 100;
        }
      } else if (k === "repeat") {
        recurrence = val.trim().toLowerCase();
      }
      return " ";
    },
  );

  // Extract #project
  working = working.replace(/(?:^|\s)#([A-Za-z0-9_-]+)/g, (_m, tag: string) => {
    if (!projectQuery) {
      projectQuery = tag.trim();
    }
    return " ";
  });

  // Extract @owner
  working = working.replace(/(?:^|\s)@([A-Za-z0-9._-]+)/g, (_m, name: string) => {
    if (!owner) {
      owner = name.trim();
    }
    return " ";
  });

  // Extract !priority
  working = working.replace(
    /(?:^|\s)!(low|medium|high|critical)\b/gi,
    (_m, p: string) => {
      priority = p.toLowerCase();
      return " ";
    },
  );

  let matchedProjectId: string | null = null;
  if (projectQuery) {
    const q = (projectQuery as string).toLowerCase();
    const exact = projects.find(
      (p) =>
        p.id.toLowerCase() === q ||
        p.name.toLowerCase() === q ||
        p.name.toLowerCase().replace(/\s+/g, "-") === q,
    );
    const partial =
      exact ??
      projects.find((p) => p.name.toLowerCase().includes(q));
    matchedProjectId = partial?.id ?? null;
  } else if (projects.length === 1) {
    matchedProjectId = projects[0]!.id;
  }

  return {
    title: working.replace(/\s+/g, " ").trim(),
    projectQuery,
    matchedProjectId,
    owner,
    priority,
    startDate,
    dueDate,
    estimatedHours,
    recurrence,
    relatedNotes,
  };
}
