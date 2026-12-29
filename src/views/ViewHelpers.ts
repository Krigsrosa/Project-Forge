import { Notice } from "obsidian";
import type { ProjectRecord } from "../models/types";
import type ProjectForgePlugin from "../main";

/**
 * Sanitizes an arbitrary string (status, priority, etc.) for safe use as a
 * CSS modifier token.
 */
export function sanitizeCssToken(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "default"
  );
}

/**
 * Resolves the currently selected project or falls back to the first available
 * indexed project.
 */
export function resolveActiveProject(
  plugin: ProjectForgePlugin,
  projectId: string | null,
): ProjectRecord | null {
  if (projectId) {
    const found = plugin.projectService.getProjectById(projectId);
    if (found) {
      return found;
    }
  }
  const all = plugin.projectService.getProjects();
  return all[0] ?? null;
}

/**
 * Validates that a URL is safe to bind to an `<a href>` (strictly `http:` or
 * `https:` without embedded credentials). Returns `null` if unsafe.
 */
export function safeExternalHref(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Executes an async UI action safely, catching unexpected rejections and
 * surfacing a user-friendly `Notice` instead of failing silently.
 */
export function runSafeAsync(
  task: () => Promise<unknown>,
  fallbackMessage = "Operation failed",
): void {
  void task().catch((error: unknown) => {
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : fallbackMessage;
    new Notice(message);
  });
}
