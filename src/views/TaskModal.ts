import { Modal, Notice, Setting, type App } from "obsidian";
import type ProjectForgePlugin from "../main";
import {
  TASK_CATEGORIES,
  TASK_STATUSES,
  type TaskCategory,
  type TaskRecord,
  type TaskStatus,
} from "../models/types";
import { parseOptionList } from "../utils/validation";

const TASK_CATEGORY_LABELS: Record<TaskCategory, string> = {
  task: "Task",
  lab: "Lab",
  analysis: "Analysis",
};

export interface TaskModalOptions {
  projectId?: string;
  initialStatus?: TaskStatus;
  initialCategory?: TaskCategory;
  initialDueDate?: string;
  initialParentTaskId?: string;
  existingTask?: TaskRecord;
  onSaved?: (task: TaskRecord) => void;
}

interface TaskFormState {
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  category: TaskCategory;
  priority: string;
  startDate: string;
  dueDate: string;
  completedDate: string;
  progressText: string;
  owner: string;
  parentTaskId: string;
  estimatedHoursText: string;
  actualHoursText: string;
  dependenciesText: string;
  relatedNotesText: string;
}

/**
 * Native Obsidian modal for creating and editing Project Forge tasks.
 */
export class TaskModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private readonly options: TaskModalOptions;
  private readonly isEditMode: boolean;
  private state: TaskFormState;
  private errorEl: HTMLElement | null = null;
  private isSubmitting = false;

  constructor(
    app: App,
    plugin: ProjectForgePlugin,
    options: TaskModalOptions = {},
  ) {
    super(app);
    this.plugin = plugin;
    this.options = options;
    this.isEditMode = options.existingTask !== undefined;

    const existing = options.existingTask;
    const projects = plugin.projectService.getProjects();
    const defaultProjectId =
      existing?.projectId ?? options.projectId ?? projects[0]?.id ?? "";

    this.state = existing
      ? {
          projectId: existing.projectId,
          title: existing.title,
          description: existing.description,
          status: existing.status,
          category: existing.category ?? "task",
          priority: existing.priority,
          startDate: existing.startDate ?? "",
          dueDate: existing.dueDate ?? "",
          completedDate: existing.completedDate ?? "",
          progressText: String(existing.progress),
          owner: existing.owner,
          parentTaskId: existing.parentTaskId ?? "",
          estimatedHoursText:
            existing.estimatedHours != null
              ? String(existing.estimatedHours)
              : "",
          actualHoursText:
            existing.actualHours != null ? String(existing.actualHours) : "",
          dependenciesText: existing.dependencies.join(", "),
          relatedNotesText: existing.relatedNotes.join(", "),
        }
      : {
          projectId: defaultProjectId,
          title: "",
          description: "",
          status: options.initialStatus ?? "todo",
          category: options.initialCategory ?? "task",
          priority: plugin.settings.defaultPriority,
          startDate: "",
          dueDate: options.initialDueDate ?? "",
          completedDate: "",
          progressText: options.initialStatus === "done" ? "100" : "0",
          owner: "",
          parentTaskId: options.initialParentTaskId ?? "",
          estimatedHoursText: "",
          actualHoursText: "",
          dependenciesText: "",
          relatedNotesText: "",
        };
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", {
      text: this.isEditMode ? "Edit task" : "Create new task",
      cls: "project-forge-modal-title",
    });

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", {
        text: "Create a project first before adding tasks.",
        cls: "project-forge-body",
      });
      const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
      const closeBtn = footer.createEl("button", {
        text: "Close",
        attr: { type: "button" },
      });
      closeBtn.addEventListener("click", () => this.close());
      return;
    }

    this.errorEl = contentEl.createDiv({
      cls: "project-forge-error-banner is-hidden",
      attr: { role: "alert" },
    });

    if (!this.isEditMode) {
      new Setting(contentEl)
        .setName("Parent project")
        .setDesc("Project note where this task will be stored in Markdown.")
        .addDropdown((dropdown) => {
          for (const project of projects) {
            dropdown.addOption(project.id, project.name);
          }
          dropdown.setValue(this.state.projectId).onChange((value) => {
            this.state.projectId = value;
          });
        });
    }

    new Setting(contentEl)
      .setName("Title")
      .setDesc("Required concise task description.")
      .addText((text) => {
        text
          .setPlaceholder("Design landing page wireframes")
          .setValue(this.state.title)
          .onChange((value) => {
            this.state.title = value;
          });
        text.inputEl.setAttribute("aria-required", "true");
      });

    new Setting(contentEl)
      .setName("Description")
      .setDesc("Optional short notes or acceptance details.")
      .addText((text) =>
        text
          .setPlaceholder("Include desktop and mobile breakpoints")
          .setValue(this.state.description)
          .onChange((value) => {
            this.state.description = value;
          }),
      );

    new Setting(contentEl)
      .setName("Category")
      .setDesc("Classify this work item as Task, Lab, or Analysis.")
      .addDropdown((dropdown) => {
        for (const cat of TASK_CATEGORIES) {
          dropdown.addOption(cat, TASK_CATEGORY_LABELS[cat]);
        }
        dropdown.setValue(this.state.category).onChange((value) => {
          this.state.category = value as TaskCategory;
        });
      });

    new Setting(contentEl).setName("Status").addDropdown((dropdown) => {
      for (const status of TASK_STATUSES) {
        dropdown.addOption(status, status);
      }
      dropdown.setValue(this.state.status).onChange((value) => {
        this.state.status = value as TaskStatus;
      });
    });

    new Setting(contentEl).setName("Priority").addDropdown((dropdown) => {
      const priorities = new Set([
        ...this.plugin.settings.availablePriorities,
        this.state.priority,
      ]);
      for (const priority of priorities) {
        dropdown.addOption(priority, priority);
      }
      dropdown.setValue(this.state.priority).onChange((value) => {
        this.state.priority = value;
      });
    });

    new Setting(contentEl)
      .setName("Start date")
      .setDesc("Optional ISO date (YYYY-MM-DD).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.startDate).onChange((value) => {
          this.state.startDate = value;
        });
      });

    new Setting(contentEl)
      .setName("Due date")
      .setDesc("Optional target due date (YYYY-MM-DD).")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.dueDate).onChange((value) => {
          this.state.dueDate = value;
        });
      });

    new Setting(contentEl)
      .setName("Completion date")
      .setDesc("Auto-filled when marked done, or set explicitly.")
      .addText((text) => {
        text.inputEl.type = "date";
        text.setValue(this.state.completedDate).onChange((value) => {
          this.state.completedDate = value;
        });
      });

    new Setting(contentEl)
      .setName("Progress (%)")
      .setDesc("Completion percentage (0–100). Done tasks are always 100%.")
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.inputEl.max = "100";
        text.setValue(this.state.progressText).onChange((value) => {
          this.state.progressText = value;
        });
      });

    new Setting(contentEl)
      .setName("Owner")
      .setDesc("Optional assignee or responsible role.")
      .addText((text) =>
        text
          .setPlaceholder("Alex")
          .setValue(this.state.owner)
          .onChange((value) => {
            this.state.owner = value;
          }),
      );

    const siblingTasks = this.plugin.taskService
      .getTasksForProject(this.state.projectId)
      .filter((t) => t.id !== this.options.existingTask?.id && t.hasExplicitId);

    new Setting(contentEl)
      .setName("Parent task (WBS)")
      .setDesc("Optional parent task for Work Breakdown Structure hierarchy.")
      .addDropdown((dropdown) => {
        dropdown.addOption("", "None (top-level task)");
        for (const t of siblingTasks) {
          dropdown.addOption(t.id, `${t.title} (${t.id})`);
        }
        dropdown.setValue(this.state.parentTaskId).onChange((value) => {
          this.state.parentTaskId = value;
        });
      });

    new Setting(contentEl)
      .setName("Estimated hours")
      .setDesc("Optional planned effort in hours (e.g. 8 or 4.5).")
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.inputEl.step = "0.5";
        text
          .setPlaceholder("0")
          .setValue(this.state.estimatedHoursText)
          .onChange((value) => {
            this.state.estimatedHoursText = value;
          });
      });

    new Setting(contentEl)
      .setName("Actual hours")
      .setDesc("Optional logged effort in hours.")
      .addText((text) => {
        text.inputEl.type = "number";
        text.inputEl.min = "0";
        text.inputEl.step = "0.5";
        text
          .setPlaceholder("0")
          .setValue(this.state.actualHoursText)
          .onChange((value) => {
            this.state.actualHoursText = value;
          });
      });

    const depHint =
      siblingTasks.length > 0
        ? `Comma-separated task IDs. Available: ${siblingTasks
            .slice(0, 4)
            .map((t) => `${t.id} (${t.title})`)
            .join(", ")}`
        : "Comma-separated prerequisite task IDs (e.g. pft-abc12345).";

    new Setting(contentEl)
      .setName("Dependencies")
      .setDesc(depHint)
      .addText((text) =>
        text
          .setPlaceholder("pft-1234abcd")
          .setValue(this.state.dependenciesText)
          .onChange((value) => {
            this.state.dependenciesText = value;
          }),
      );

    new Setting(contentEl)
      .setName("Related notes")
      .setDesc("Comma-separated note names or paths linked via [[wikilinks]].")
      .addText((text) =>
        text
          .setPlaceholder("Design Spec, API Notes")
          .setValue(this.state.relatedNotesText)
          .onChange((value) => {
            this.state.relatedNotesText = value;
          }),
      );

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());

    const submitBtn = footer.createEl("button", {
      text: this.isEditMode ? "Save task" : "Create task",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    submitBtn.addEventListener("click", () => {
      void this.handleSubmit();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private showError(message: string): void {
    if (!this.errorEl) return;
    this.errorEl.setText(message);
    this.errorEl.removeClass("is-hidden");
  }

  private async handleSubmit(): Promise<void> {
    if (this.isSubmitting) return;
    if (this.errorEl) {
      this.errorEl.addClass("is-hidden");
    }

    const progressVal = this.state.progressText.trim();
    let progress: number | null = null;
    if (progressVal.length > 0) {
      const parsed = Number(progressVal);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
        this.showError("Progress must be a number between 0 and 100.");
        return;
      }
      progress = Math.round(parsed);
    }

    const estVal = this.state.estimatedHoursText.trim();
    let estimatedHours: number | null = null;
    if (estVal.length > 0) {
      const parsed = Number(estVal);
      if (!Number.isFinite(parsed) || parsed < 0) {
        this.showError("Estimated hours must be a non-negative number.");
        return;
      }
      estimatedHours = Math.round(parsed * 100) / 100;
    }

    const actVal = this.state.actualHoursText.trim();
    let actualHours: number | null = null;
    if (actVal.length > 0) {
      const parsed = Number(actVal);
      if (!Number.isFinite(parsed) || parsed < 0) {
        this.showError("Actual hours must be a non-negative number.");
        return;
      }
      actualHours = Math.round(parsed * 100) / 100;
    }

    const parentTaskId = this.state.parentTaskId.trim() || null;
    const dependencies = parseOptionList(this.state.dependenciesText);
    const relatedNotes = parseOptionList(this.state.relatedNotesText);

    this.isSubmitting = true;
    try {
      let saved: TaskRecord;
      if (this.isEditMode && this.options.existingTask) {
        saved = await this.plugin.taskService.updateTask(
          this.state.projectId,
          this.options.existingTask.id,
          {
            title: this.state.title,
            description: this.state.description,
            status: this.state.status,
            category: this.state.category,
            priority: this.state.priority,
            startDate: this.state.startDate || null,
            dueDate: this.state.dueDate || null,
            completedDate: this.state.completedDate || null,
            progress,
            owner: this.state.owner,
            parentTaskId,
            estimatedHours,
            actualHours,
            dependencies,
            relatedNotes,
          },
        );
        new Notice(`Updated task "${saved.title}".`);
      } else {
        saved = await this.plugin.taskService.createTask(this.state.projectId, {
          title: this.state.title,
          description: this.state.description,
          status: this.state.status,
          category: this.state.category,
          priority: this.state.priority,
          startDate: this.state.startDate || null,
          dueDate: this.state.dueDate || null,
          completedDate: this.state.completedDate || null,
          progress,
          owner: this.state.owner,
          parentTaskId,
          estimatedHours,
          actualHours,
          dependencies,
          relatedNotes,
        });
        new Notice(`Created task "${saved.title}".`);
      }

      this.options.onSaved?.(saved);
      this.close();
    } catch (error) {
      this.showError(
        error instanceof Error ? error.message : "Unable to save task.",
      );
    } finally {
      this.isSubmitting = false;
    }
  }
}
