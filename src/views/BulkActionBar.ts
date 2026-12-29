import { Notice } from "obsidian";
import { t } from "../i18n";
import type ProjectForgePlugin from "../main";
import { TASK_STATUSES, type TaskStatus } from "../models/types";
import { runSafeAsync } from "./ViewHelpers";

export interface BulkTaskRef {
  projectId: string;
  taskId: string;
}

/**
 * Reusable floating Bulk Actions bar (Feature D.2) for TaskListView & KanbanView.
 * Allows changing status, priority, owner, or shifting dates (+N/-N days) across
 * multiple selected tasks in one action.
 */
export function renderBulkActionBar(
  parent: HTMLElement,
  plugin: ProjectForgePlugin,
  selected: readonly BulkTaskRef[],
  onClear: () => void,
  onApplied: () => void,
): void {
  if (selected.length === 0) return;

  const bar = parent.createDiv({ cls: "project-forge-bulk-bar" });
  bar.createSpan({
    text: t("bulk.selected", { count: selected.length }),
    cls: "project-forge-item-title",
  });

  const statusSelect = bar.createEl("select", {
    attr: { "aria-label": "Bulk status" },
  });
  statusSelect.createEl("option", { value: "", text: "Status..." });
  for (const s of TASK_STATUSES) {
    statusSelect.createEl("option", { value: s, text: s });
  }

  const prioritySelect = bar.createEl("select", {
    attr: { "aria-label": "Bulk priority" },
  });
  prioritySelect.createEl("option", { value: "", text: "Priority..." });
  for (const p of plugin.settings.availablePriorities) {
    prioritySelect.createEl("option", { value: p, text: p });
  }

  const ownerInput = bar.createEl("input", {
    type: "text",
    attr: { placeholder: "Owner...", "aria-label": "Bulk owner" },
  });

  const shiftInput = bar.createEl("input", {
    type: "number",
    attr: {
      placeholder: "+/- days",
      title: t("bulk.shiftDates"),
      "aria-label": t("bulk.shiftDates"),
    },
  });

  const applyBtn = bar.createEl("button", {
    type: "button",
    cls: "mod-cta",
    text: t("bulk.apply"),
  });
  applyBtn.addEventListener("click", () => {
    const status = statusSelect.value
      ? (statusSelect.value as TaskStatus)
      : undefined;
    const priority = prioritySelect.value || undefined;
    const owner = ownerInput.value.trim() || undefined;
    const shiftDays =
      shiftInput.value.trim().length > 0 ? Number(shiftInput.value) : undefined;

    if (
      status === undefined &&
      priority === undefined &&
      owner === undefined &&
      (shiftDays === undefined || !Number.isFinite(shiftDays) || shiftDays === 0)
    ) {
      new Notice("Choose at least one bulk change to apply.");
      return;
    }

    runSafeAsync(async () => {
      const count = await plugin.taskService.bulkUpdateTasks(selected, {
        status,
        priority,
        owner,
        shiftDays:
          shiftDays !== undefined && Number.isFinite(shiftDays)
            ? Math.trunc(shiftDays)
            : undefined,
      });
      new Notice(`Updated ${count} task(s).`);
      onClear();
      onApplied();
    }, "Failed to apply bulk updates.");
  });

  const clearBtn = bar.createEl("button", {
    type: "button",
    text: t("bulk.clear"),
  });
  clearBtn.addEventListener("click", onClear);
}
