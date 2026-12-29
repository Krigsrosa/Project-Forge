import { type App, Modal, Notice } from "obsidian";
import { parseQuickCaptureInput } from "../core/QuickCaptureParser";
import { t } from "../i18n";
import type ProjectForgePlugin from "../main";
import { formatLocalDateToIso } from "../utils/dates";

/**
 * Natural-syntax Quick Capture modal (Feature D.1):
 * e.g. `Validate prototype #website @Alex !high due:2027-02-15 est:4h`
 */
export class QuickCaptureModal extends Modal {
  private readonly plugin: ProjectForgePlugin;
  private rawInput = "";
  private selectedProjectId = "";

  constructor(app: App, plugin: ProjectForgePlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    const projects = this.plugin.projectService.getProjects();
    if (projects.length === 0) {
      contentEl.createEl("p", { text: t("common.noProjects") });
      return;
    }
    this.selectedProjectId = projects[0]!.id;

    contentEl.createEl("h2", { text: t("quickCapture.title") });
    contentEl.createEl("p", {
      cls: "project-forge-modal-desc",
      text: "Tokens: #project · @owner · !low|!medium|!high|!critical · due:YYYY-MM-DD|+3d|today · start:... · est:4h · repeat:weekly · [[Note]]",
    });

    const input = contentEl.createEl("input", {
      type: "text",
      cls: "project-forge-full-width",
      attr: {
        placeholder: t("quickCapture.placeholder"),
        "aria-label": t("quickCapture.title"),
      },
    });

    const projectSelect = contentEl.createEl("select", {
      cls: "project-forge-full-width",
    });
    for (const p of projects) {
      projectSelect.createEl("option", { value: p.id, text: p.name });
    }
    projectSelect.value = this.selectedProjectId;
    projectSelect.addEventListener("change", () => {
      this.selectedProjectId = projectSelect.value;
    });

    const previewEl = contentEl.createDiv({ cls: "project-forge-hint" });

    const todayIso = formatLocalDateToIso(new Date());
    const updatePreview = () => {
      const parsed = parseQuickCaptureInput(this.rawInput, projects, todayIso);
      if (parsed.matchedProjectId) {
        this.selectedProjectId = parsed.matchedProjectId;
        projectSelect.value = parsed.matchedProjectId;
      }
      const bits = [
        parsed.title ? `Title: "${parsed.title}"` : "Enter a task title...",
        parsed.priority ? `Priority: ${parsed.priority}` : "",
        parsed.owner ? `Owner: @${parsed.owner}` : "",
        parsed.startDate ? `Start: ${parsed.startDate}` : "",
        parsed.dueDate ? `Due: ${parsed.dueDate}` : "",
        parsed.estimatedHours !== null ? `Est: ${parsed.estimatedHours}h` : "",
        parsed.recurrence ? `Repeat: ${parsed.recurrence}` : "",
      ].filter(Boolean);
      previewEl.setText(bits.join(" · "));
    };

    input.addEventListener("input", () => {
      this.rawInput = input.value;
      updatePreview();
    });

    const submit = async () => {
      const parsed = parseQuickCaptureInput(this.rawInput, projects, todayIso);
      if (!parsed.title) {
        new Notice("Task title is required.");
        return;
      }
      const targetProjectId = parsed.matchedProjectId ?? this.selectedProjectId;
      if (!targetProjectId) {
        new Notice("Select a target project.");
        return;
      }
      try {
        await this.plugin.taskService.createTask(targetProjectId, {
          title: parsed.title,
          priority: parsed.priority ?? this.plugin.settings.defaultPriority,
          owner: parsed.owner,
          startDate: parsed.startDate,
          dueDate: parsed.dueDate,
          estimatedHours: parsed.estimatedHours,
          recurrence: parsed.recurrence,
          relatedNotes: parsed.relatedNotes,
        });
        new Notice(`Created task "${parsed.title}".`);
        this.close();
      } catch (err) {
        new Notice(
          err instanceof Error ? err.message : "Failed to create task.",
        );
      }
    };

    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        void submit();
      }
    });

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      type: "button",
      text: t("common.cancel"),
    });
    cancelBtn.addEventListener("click", () => this.close());

    const createBtn = footer.createEl("button", {
      type: "button",
      cls: "mod-cta",
      text: t("quickCapture.submit"),
    });
    createBtn.addEventListener("click", () => {
      void submit();
    });

    updatePreview();
    input.focus();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
