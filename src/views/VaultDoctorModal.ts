import { type App, Modal, Notice } from "obsidian";
import { runVaultDoctorAudit, type DoctorIssue } from "../core/VaultDoctorEngine";
import { t } from "../i18n";
import type ProjectForgePlugin from "../main";
import { runSafeAsync } from "./ViewHelpers";

/**
 * Interactive "Project Doctor / Vault Audit" modal (Feature D.3) with 1-click
 * safe auto-fixes after previewing detected issues.
 */
export class VaultDoctorModal extends Modal {
  private readonly plugin: ProjectForgePlugin;

  constructor(app: App, plugin: ProjectForgePlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen(): void {
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", { text: t("doctor.title") });

    const projects = this.plugin.projectService.getProjects();
    const tasksByProject = new Map(
      projects.map((p) => [p.id, this.plugin.taskService.getTasksByProject(p.id)]),
    );
    const milestonesByProject = new Map(
      projects.map((p) => [
        p.id,
        this.plugin.milestoneService.getMilestonesByProject(p.id),
      ]),
    );
    const decisionsByProject = new Map(
      projects.map((p) => [p.id, this.plugin.knowledgeService.getDecisions(p.id)]),
    );

    const issues = runVaultDoctorAudit({
      projects,
      duplicateProjectIds: this.plugin.projectIndexer.getDuplicateProjectIds(),
      tasksByProjectId: tasksByProject,
      milestonesByProjectId: milestonesByProject,
      decisionsByProjectId: decisionsByProject,
      resolveLinkExists: (target, sourcePath) =>
        this.plugin.repository.resolveLinkTarget(target, sourcePath) !== null,
    });

    if (issues.length === 0) {
      contentEl.createDiv({
        text: t("doctor.healthy"),
        cls: "project-forge-empty-state",
      });
      return;
    }

    const fixable = issues.filter((i) => i.autoFixable);
    const summaryBar = contentEl.createDiv({ cls: "project-forge-toolbar" });
    summaryBar.createSpan({
      text: `Found ${issues.length} issue(s) (${fixable.length} auto-fixable).`,
    });

    if (fixable.length > 0) {
      const fixAllBtn = summaryBar.createEl("button", {
        text: t("doctor.fixAll"),
        cls: "mod-cta",
        attr: { type: "button" },
      });
      fixAllBtn.addEventListener("click", () => {
        runSafeAsync(async () => {
          let fixed = 0;
          for (const issue of fixable) {
            if (await this.applyFix(issue)) fixed += 1;
          }
          new Notice(`Fixed ${fixed} issue(s).`);
          this.render();
        }, "Failed to apply auto-fixes.");
      });
    }

    const listEl = contentEl.createDiv({ cls: "project-forge-doctor-list" });
    for (const issue of issues) {
      const row = listEl.createDiv({ cls: "project-forge-item-row" });
      const info = row.createDiv({ cls: "project-forge-item-content" });
      info.createSpan({
        text: `[${issue.severity.toUpperCase()}] `,
        cls: issue.severity === "error" ? "project-forge-overdue" : "project-forge-muted",
      });
      info.createSpan({ text: issue.message });

      if (issue.autoFixable) {
        const btn = row.createEl("button", {
          text: issue.fixDescription ?? t("doctor.fixSelected"),
          attr: { type: "button" },
        });
        btn.addEventListener("click", () => {
          runSafeAsync(async () => {
            await this.applyFix(issue);
            new Notice("Issue fixed.");
            this.render();
          }, "Failed to fix issue.");
        });
      }
    }
  }

  private async applyFix(issue: DoctorIssue): Promise<boolean> {
    if (!issue.projectId || !issue.entityId) return false;
    const task = this.plugin.taskService.getTaskById(
      issue.projectId,
      issue.entityId,
    );
    if (!task) return false;

    if (issue.kind === "broken-dependency" && issue.meta?.dep) {
      const nextDeps = task.dependencies.filter((d) => d !== issue.meta?.dep);
      await this.plugin.taskService.updateTask(issue.projectId, task.id, {
        dependencies: nextDeps,
      });
      return true;
    }

    if (issue.kind === "parent-cycle") {
      await this.plugin.taskService.updateTask(issue.projectId, task.id, {
        parentTaskId: null,
      });
      return true;
    }

    if (issue.kind === "invalid-date-range" && task.startDate && task.dueDate) {
      await this.plugin.taskService.updateTask(issue.projectId, task.id, {
        startDate: task.dueDate,
        dueDate: task.startDate,
      });
      return true;
    }

    return false;
  }
}
