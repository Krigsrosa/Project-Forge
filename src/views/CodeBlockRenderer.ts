import { MarkdownRenderChild, type MarkdownPostProcessorContext } from "obsidian";
import { computeProjectProgressSummary, filterAndSortTasks } from "../core/TaskMilestoneParser";
import type ProjectForgePlugin from "../main";
import type { ProjectRecord } from "../models/types";
import { formatLocalDateToIso } from "../utils/dates";
import { runSafeAsync, sanitizeCssToken } from "./ViewHelpers";

export type EmbedViewMode =
  | "tasks"
  | "progress"
  | "milestones"
  | "risks"
  | "mini-gantt";

export interface CodeBlockQuery {
  view: EmbedViewMode;
  project: string;
  status: string;
  priority: string;
  owner: string;
  overdue: boolean;
  limit: number;
}

/**
 * Parses key-value directives inside a ```project-forge fenced code block.
 */
export function parseProjectForgeCodeBlock(source: string): CodeBlockQuery {
  const query: CodeBlockQuery = {
    view: "tasks",
    project: "current",
    status: "",
    priority: "",
    owner: "",
    overdue: false,
    limit: 20,
  };

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();

    if (
      key === "view" &&
      (val === "tasks" ||
        val === "progress" ||
        val === "milestones" ||
        val === "risks" ||
        val === "mini-gantt")
    ) {
      query.view = val;
    } else if (key === "project") {
      query.project = val;
    } else if (key === "status") {
      query.status = val.toLowerCase();
    } else if (key === "priority") {
      query.priority = val.toLowerCase();
    } else if (key === "owner") {
      query.owner = val;
    } else if (key === "overdue") {
      query.overdue = val.toLowerCase() === "true";
    } else if (key === "limit") {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 1 && n <= 200) {
        query.limit = n;
      }
    }
  }

  return query;
}

class ProjectForgeCodeBlockChild extends MarkdownRenderChild {
  private readonly plugin: ProjectForgePlugin;
  private readonly query: CodeBlockQuery;
  private readonly sourcePath: string;
  private unsubs: Array<() => void> = [];

  constructor(
    containerEl: HTMLElement,
    plugin: ProjectForgePlugin,
    query: CodeBlockQuery,
    sourcePath: string,
  ) {
    super(containerEl);
    this.plugin = plugin;
    this.query = query;
    this.sourcePath = sourcePath;
  }

  onload(): void {
    this.unsubs.push(
      this.plugin.eventBus.on("projects:changed", () => this.render()),
      this.plugin.eventBus.on("tasks:changed", () => this.render()),
      this.plugin.eventBus.on("milestones:changed", () => this.render()),
    );
    this.render();
  }

  onunload(): void {
    for (const unsub of this.unsubs) {
      unsub();
    }
    this.unsubs = [];
  }

  private resolveProjects(): ProjectRecord[] {
    const all = this.plugin.projectService.getProjects();
    if (this.query.project === "all" || this.query.project === "*") {
      return all;
    }
    if (this.query.project === "current" || this.query.project === "") {
      const byPath = this.plugin.projectIndexer.getByPath(this.sourcePath);
      if (byPath) return [byPath];
      return all;
    }
    const q = this.query.project.toLowerCase();
    const matched = all.filter(
      (p) =>
        p.id.toLowerCase() === q ||
        p.name.toLowerCase() === q ||
        p.name.toLowerCase().includes(q),
    );
    return matched;
  }

  private render(): void {
    const el = this.containerEl;
    el.empty();
    const wrapper = el.createDiv({ cls: "project-forge-embed" });
    const projects = this.resolveProjects();

    const header = wrapper.createDiv({ cls: "project-forge-embed-header" });
    header.createSpan({
      text: `Project Forge · ${this.query.view.toUpperCase()}`,
    });

    if (projects.length === 0) {
      wrapper.createDiv({
        text: "No matching projects found.",
        cls: "project-forge-muted",
      });
      return;
    }

    const todayIso = formatLocalDateToIso(new Date());

    if (this.query.view === "progress") {
      for (const project of projects.slice(0, this.query.limit)) {
        const tasks = this.plugin.taskService.getTasksByProject(project.id);
        const milestones =
          this.plugin.milestoneService.getMilestonesByProject(project.id);
        const summary = computeProjectProgressSummary(project, tasks, milestones);
        const row = wrapper.createDiv({ cls: "project-forge-item-row" });
        row.createSpan({ text: project.name, cls: "project-forge-item-title" });
        row.createSpan({
          text: `${summary.effectiveProgress}% (${summary.completedTasks}/${summary.totalTasks} tasks)`,
          cls: "project-forge-muted",
        });
      }
      return;
    }

    if (this.query.view === "milestones") {
      const items = projects.flatMap((p) =>
        this.plugin.milestoneService
          .getMilestonesByProject(p.id)
          .map((m) => ({ project: p, milestone: m })),
      );
      for (const { project, milestone } of items.slice(0, this.query.limit)) {
        const row = wrapper.createDiv({ cls: "project-forge-item-row" });
        row.createSpan({
          text: `◆ ${milestone.title} (${milestone.plannedDate ?? milestone.actualDate ?? "TBD"})`,
        });
        row.createSpan({
          text: `${project.name} · ${milestone.status}`,
          cls: "project-forge-badge",
        });
      }
      return;
    }

    if (this.query.view === "risks") {
      const risks = projects.flatMap((p) =>
        this.plugin.advancedPmService
          .getRisksByProject(p.id)
          .filter((r) => r.status !== "closed")
          .map((r) => ({ project: p, risk: r })),
      );
      if (risks.length === 0) {
        wrapper.createDiv({
          text: "No open risks.",
          cls: "project-forge-muted",
        });
        return;
      }
      for (const { project, risk } of risks.slice(0, this.query.limit)) {
        const row = wrapper.createDiv({ cls: "project-forge-item-row" });
        row.createSpan({ text: `⚠ ${risk.description}` });
        row.createSpan({
          text: `${project.name} · ${risk.probability}/${risk.impact}`,
          cls: "project-forge-badge",
        });
      }
      return;
    }

    // tasks or mini-gantt
    const allTasks = projects.flatMap((p) =>
      this.plugin.taskService.getTasksByProject(p.id),
    );
    const filtered = filterAndSortTasks(
      allTasks,
      {
        status: this.query.status || undefined,
        priority: this.query.priority || undefined,
        owner: this.query.owner || undefined,
        overdueOnly: this.query.overdue,
      },
      { field: "dueDate", direction: "asc" },
      this.plugin.settings.availablePriorities,
      todayIso,
    ).slice(0, this.query.limit);

    if (filtered.length === 0) {
      wrapper.createDiv({
        text: "No matching tasks.",
        cls: "project-forge-muted",
      });
      return;
    }

    if (this.query.view === "mini-gantt") {
      for (const task of filtered) {
        const row = wrapper.createDiv({ cls: "project-forge-item-row" });
        row.createSpan({
          text: `${task.title} (${task.startDate ?? "?"} → ${task.dueDate ?? "?"})`,
          cls: "project-forge-item-title",
        });
        row.createSpan({
          text: `${task.progress}%`,
          cls: "project-forge-badge",
        });
      }
      return;
    }

    for (const task of filtered) {
      const row = wrapper.createDiv({ cls: "project-forge-item-row" });
      const cb = row.createEl("input", { type: "checkbox" });
      cb.checked = task.status === "done";
      cb.addEventListener("change", () => {
        runSafeAsync(
          () =>
            this.plugin.taskService.toggleTaskCompletion(
              task.projectId,
              task.id,
            ),
          "Failed to toggle task.",
        );
      });
      row.createSpan({ text: task.title, cls: "project-forge-item-title" });
      if (task.dueDate) {
        row.createSpan({
          text: task.dueDate,
          cls: "project-forge-muted",
        });
      }
      row.createSpan({
        text: task.priority,
        cls: `project-forge-badge project-forge-priority-${sanitizeCssToken(task.priority)}`,
      });
    }
  }
}

/**
 * Registers the live ```project-forge Markdown code block processor.
 */
export function registerProjectForgeCodeBlock(
  plugin: ProjectForgePlugin,
): void {
  plugin.registerMarkdownCodeBlockProcessor(
    "project-forge",
    (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
      const query = parseProjectForgeCodeBlock(source);
      const child = new ProjectForgeCodeBlockChild(
        el,
        plugin,
        query,
        ctx.sourcePath,
      );
      ctx.addChild(child);
    },
  );
}
