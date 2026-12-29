import {
  ItemView,
  Notice,
  setIcon,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import type ProjectForgePlugin from "../main";
import type {
  AutomatedStatusSummary,
  MeetingActionItemSuggestion,
  ProjectRecord,
  RelationshipSuggestion,
  TaskSuggestion,
} from "../models/types";

export const PROJECT_AUTOMATION_VIEW_TYPE = "project-forge-automation";
export const PROJECT_AUTOMATION_ICON = "sparkles";

export type AutomationTab = "actions" | "tasks" | "summary" | "relationships";

export interface AutomationViewState extends Record<string, unknown> {
  projectId?: string;
  tab?: AutomationTab;
}

/**
 * Phase 9 Optional Knowledge Automation View:
 * Strictly opt-in, 100% local & offline-first assistant providing:
 * - Meeting Action-Item Extraction
 * - Deterministic Task Suggestions
 * - Automated Markdown Status Summaries
 * - Vault Relationship Suggestions
 */
export class AutomationView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  private selectedProjectId: string | null = null;
  private activeTab: AutomationTab = "actions";
  private renderSequence = 0;

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_AUTOMATION_VIEW_TYPE;
  }

  getDisplayText(): string {
    const project = this.getActiveProject();
    return project ? `Automation: ${project.name}` : "Knowledge Automation";
  }

  getIcon(): string {
    return PROJECT_AUTOMATION_ICON;
  }

  getState(): AutomationViewState {
    return {
      projectId: this.selectedProjectId ?? undefined,
      tab: this.activeTab,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (typeof state === "object" && state !== null) {
      const s = state as AutomationViewState;
      if (typeof s.projectId === "string" && s.projectId.trim().length > 0) {
        this.selectedProjectId = s.projectId;
      }
      if (
        s.tab === "actions" ||
        s.tab === "tasks" ||
        s.tab === "summary" ||
        s.tab === "relationships"
      ) {
        this.activeTab = s.tab;
      }
    }
    await super.setState(state, result);
    void this.render();
  }

  setFilterState(projectId?: string, tab?: AutomationTab): void {
    if (projectId !== undefined) {
      this.selectedProjectId = projectId || null;
    }
    if (tab !== undefined) {
      this.activeTab = tab;
    }
    void this.render();
  }

  async onOpen(): Promise<void> {
    this.unsubscribeEvents.push(
      this.plugin.eventBus.on("projects:changed", () => {
        void this.render();
      }),
    );
    await this.render();
  }

  async onClose(): Promise<void> {
    this.renderSequence += 1;
    for (const unsub of this.unsubscribeEvents) {
      unsub();
    }
    this.unsubscribeEvents = [];
    this.contentEl.empty();
  }

  refresh(): void {
    void this.render();
  }

  private getActiveProject(): ProjectRecord | null {
    if (this.selectedProjectId) {
      const found = this.plugin.projectService.getProjectById(
        this.selectedProjectId,
      );
      if (found) return found;
    }
    return this.plugin.projectService.getProjects()[0] ?? null;
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSequence;
    const container = this.contentEl;
    const allProjects = this.plugin.projectService.getProjects();
    const project = this.getActiveProject();
    const enabled = this.plugin.knowledgeAutomationService.isEnabled();

    let meetingActions: MeetingActionItemSuggestion[] = [];
    let taskSuggestions: TaskSuggestion[] = [];
    let statusSummary: AutomatedStatusSummary | null = null;
    let relationships: RelationshipSuggestion[] = [];

    if (enabled && project) {
      this.selectedProjectId = project.id;
      try {
        // Compute only what is needed for the active tab (plus lightweight summary)
        if (this.activeTab === "actions") {
          meetingActions =
            await this.plugin.knowledgeAutomationService.getMeetingActionItems(
              project.id,
            );
        } else if (this.activeTab === "suggestions") {
          taskSuggestions =
            await this.plugin.knowledgeAutomationService.getTaskSuggestions(
              project.id,
            );
        } else if (this.activeTab === "relationships") {
          relationships =
            await this.plugin.knowledgeAutomationService.getRelationshipSuggestions(
              project.id,
            );
        }
        statusSummary =
          this.plugin.knowledgeAutomationService.generateStatusSummary(
            project.id,
          );
      } catch (err) {
        if (seq !== this.renderSequence) return;
        new Notice(
          err instanceof Error
            ? err.message
            : "Failed to run knowledge automation analysis.",
        );
      }
    }

    if (seq !== this.renderSequence) return;

    container.empty();
    container.addClass("project-forge-view");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Knowledge Automation");

    this.renderHeader(container, allProjects, project, enabled);

    if (!enabled) {
      this.renderOptInGate(container);
      return;
    }

    if (!project) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text: "Create a project first to run local knowledge automation.",
      });
      return;
    }

    this.renderTabs(
      container,
      meetingActions.filter((a) => !a.alreadyTracked).length,
      taskSuggestions.length,
      relationships.length,
    );

    if (this.activeTab === "actions") {
      this.renderMeetingActionsTab(container, project, meetingActions);
    } else if (this.activeTab === "tasks") {
      this.renderTaskSuggestionsTab(container, taskSuggestions);
    } else if (this.activeTab === "summary") {
      this.renderStatusSummaryTab(container, statusSummary);
    } else {
      this.renderRelationshipsTab(container, project, relationships);
    }
  }

  private renderHeader(
    container: HTMLElement,
    allProjects: readonly ProjectRecord[],
    activeProject: ProjectRecord | null,
    enabled: boolean,
  ): void {
    const header = container.createDiv({ cls: "project-forge-header" });
    const titleGroup = header.createDiv({ cls: "project-forge-title-group" });
    const iconEl = titleGroup.createSpan({
      cls: "project-forge-header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, PROJECT_AUTOMATION_ICON);

    const headingWrap = titleGroup.createDiv();
    headingWrap.createEl("h2", {
      text: "Knowledge Automation",
      cls: "project-forge-title",
    });
    headingWrap.createEl("p", {
      text: "Optional, 100% local and offline-first suggestions for meeting actions, tasks, status summaries, and note relationships.",
      cls: "project-forge-subtitle",
    });

    if (!enabled) return;

    const controls = container.createDiv({
      cls: "project-forge-dashboard-bar",
    });
    const switcher = controls.createDiv({ cls: "project-forge-switcher" });
    switcher.createEl("label", {
      text: "Project",
      cls: "project-forge-meta-label",
      attr: { for: "pf-automation-project-select" },
    });

    const select = switcher.createEl("select", {
      cls: "dropdown",
      attr: { id: "pf-automation-project-select" },
    });
    if (allProjects.length === 0) {
      select.createEl("option", { value: "", text: "No projects" });
      select.disabled = true;
    } else {
      for (const proj of allProjects) {
        select.createEl("option", { value: proj.id, text: proj.name });
      }
      select.value = activeProject?.id ?? allProjects[0]!.id;
      select.addEventListener("change", () => {
        this.selectedProjectId = select.value;
        void this.render();
      });
    }

    const actions = controls.createDiv({
      cls: "project-forge-dashboard-actions",
    });
    const refreshBtn = actions.createEl("button", {
      text: "Re-scan project",
      attr: { type: "button" },
    });
    refreshBtn.addEventListener("click", () => {
      void this.render();
    });
  }

  private renderOptInGate(container: HTMLElement): void {
    const card = container.createDiv({
      cls: "project-forge-card project-forge-automation-gate",
    });
    card.createEl("h3", {
      text: "Knowledge Automation is optional and disabled by default",
      cls: "project-forge-section-title",
    });
    card.createEl("p", {
      text: "All core Project Forge features work 100% offline with zero automation. Enabling Knowledge Automation activates deterministic, local-only heuristics inside your vault — no cloud APIs, no telemetry, and no automatic file edits without your approval.",
      cls: "project-forge-body",
    });

    const list = card.createEl("ul", { cls: "project-forge-related-list" });
    list.createEl("li", {
      text: "Meeting action-item extraction into tracked tasks (1-click import)",
    });
    list.createEl("li", {
      text: "Rule-based task suggestions from milestones, high risks, open issues, and lab tests",
    });
    list.createEl("li", {
      text: "Automated Markdown status summaries ready to copy or save to documentation/",
    });
    list.createEl("li", {
      text: "Relationship suggestions for unlinked vault notes based on shared tags, links, and keywords",
    });

    const actionRow = card.createDiv({ cls: "project-forge-action-row" });
    const enableBtn = actionRow.createEl("button", {
      text: "Enable Knowledge Automation",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    enableBtn.addEventListener("click", () => {
      this.plugin.settings.knowledgeAutomationEnabled = true;
      void this.plugin.saveSettings().then(() => {
        new Notice("Knowledge Automation enabled (100% local & offline).");
        void this.render();
      });
    });
  }

  private renderTabs(
    container: HTMLElement,
    newActionsCount: number,
    taskSuggestionsCount: number,
    relationshipsCount: number,
  ): void {
    const tabsRow = container.createDiv({
      cls: "project-forge-segmented",
      attr: { role: "tablist" },
    });

    const tabs: Array<{ id: AutomationTab; label: string }> = [
      { id: "actions", label: `Meeting Actions (${newActionsCount})` },
      { id: "tasks", label: `Task Suggestions (${taskSuggestionsCount})` },
      { id: "summary", label: "Status Summary" },
      { id: "relationships", label: `Relationships (${relationshipsCount})` },
    ];

    for (const tab of tabs) {
      const btn = tabsRow.createEl("button", {
        text: tab.label,
        cls: this.activeTab === tab.id ? "is-active" : "",
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": String(this.activeTab === tab.id),
        },
      });
      btn.addEventListener("click", () => {
        this.activeTab = tab.id;
        void this.render();
      });
    }
  }

  private renderMeetingActionsTab(
    container: HTMLElement,
    project: ProjectRecord,
    items: readonly MeetingActionItemSuggestion[],
  ): void {
    if (
      !this.plugin.knowledgeAutomationService.isFeatureEnabled(
        "meetingActionExtraction",
      )
    ) {
      this.renderFeatureDisabledNotice(container, "Meeting action extraction");
      return;
    }

    if (items.length === 0) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text: "No unchecked action items found in linked meeting notes for this project.",
      });
      return;
    }

    const list = container.createDiv({ cls: "project-forge-item-list" });
    for (const item of items) {
      const card = list.createDiv({ cls: "project-forge-card" });
      const top = card.createDiv({ cls: "project-forge-progress-header" });
      top.createEl("h3", {
        text: item.title,
        cls: "project-forge-section-title",
      });

      const actions = top.createDiv({ cls: "project-forge-item-actions" });
      if (item.alreadyTracked) {
        actions.createSpan({
          text: "Already tracked",
          cls: "project-forge-badge",
        });
      } else {
        const importBtn = actions.createEl("button", {
          text: "+ Import as task",
          cls: "mod-cta",
          attr: { type: "button" },
        });
        importBtn.addEventListener("click", () => {
          void this.plugin.knowledgeAutomationService
            .importMeetingActionAsTask(item)
            .then((created) => {
              new Notice(`Imported task "${created.title}".`);
              void this.render();
            });
        });
      }

      const meta = card.createDiv({ cls: "project-forge-badge-row" });
      meta.createSpan({
        text: item.suggestedCategory,
        cls: `project-forge-pill project-forge-task-cat-${item.suggestedCategory}`,
      });
      if (item.suggestedOwner) {
        meta.createSpan({
          text: `Owner: ${item.suggestedOwner}`,
          cls: "project-forge-badge",
        });
      }
      if (item.suggestedDueDate) {
        meta.createSpan({
          text: `Due: ${item.suggestedDueDate}`,
          cls: "project-forge-badge",
        });
      }
      const noteBtn = meta.createEl("button", {
        text: `Meeting: ${item.sourceBasename}`,
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      noteBtn.addEventListener("click", () => {
        void this.plugin.knowledgeService.openNote(
          item.sourceFilePath,
          project.id,
        );
      });
    }
  }

  private renderTaskSuggestionsTab(
    container: HTMLElement,
    suggestions: readonly TaskSuggestion[],
  ): void {
    if (
      !this.plugin.knowledgeAutomationService.isFeatureEnabled(
        "taskSuggestions",
      )
    ) {
      this.renderFeatureDisabledNotice(container, "Task suggestions");
      return;
    }

    if (suggestions.length === 0) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text: "Everything looks well covered! No additional task suggestions for this project right now.",
      });
      return;
    }

    const list = container.createDiv({ cls: "project-forge-item-list" });
    for (const sug of suggestions) {
      const card = list.createDiv({ cls: "project-forge-card" });
      const top = card.createDiv({ cls: "project-forge-progress-header" });
      top.createEl("h3", {
        text: sug.title,
        cls: "project-forge-section-title",
      });

      const actions = top.createDiv({ cls: "project-forge-item-actions" });
      actions.createSpan({
        text: `${sug.confidence} confidence`,
        cls: `project-forge-pill project-forge-confidence-${sug.confidence}`,
      });
      const createBtn = actions.createEl("button", {
        text: "+ Create task",
        cls: "mod-cta",
        attr: { type: "button" },
      });
      createBtn.addEventListener("click", () => {
        void this.plugin.knowledgeAutomationService
          .acceptTaskSuggestion(sug)
          .then((created) => {
            new Notice(`Created task "${created.title}".`);
            void this.render();
          });
      });

      card.createEl("p", { text: sug.reason, cls: "project-forge-body" });

      const meta = card.createDiv({ cls: "project-forge-badge-row" });
      meta.createSpan({
        text: sug.suggestedCategory,
        cls: `project-forge-pill project-forge-task-cat-${sug.suggestedCategory}`,
      });
      meta.createSpan({
        text: `Priority: ${sug.suggestedPriority}`,
        cls: `project-forge-pill project-forge-priority-${sug.suggestedPriority}`,
      });
      meta.createSpan({
        text: `Source: ${sug.sourceLabel}`,
        cls: "project-forge-badge",
      });
      if (sug.suggestedDueDate) {
        meta.createSpan({
          text: `Target: ${sug.suggestedDueDate}`,
          cls: "project-forge-badge",
        });
      }
    }
  }

  private renderStatusSummaryTab(
    container: HTMLElement,
    summary: AutomatedStatusSummary | null,
  ): void {
    if (
      !this.plugin.knowledgeAutomationService.isFeatureEnabled(
        "statusSummaries",
      )
    ) {
      this.renderFeatureDisabledNotice(container, "Automated status summaries");
      return;
    }

    if (!summary) return;

    const topCard = container.createDiv({ cls: "project-forge-card" });
    topCard.createEl("h3", {
      text: summary.headline,
      cls: "project-forge-section-title",
    });

    const stats = topCard.createDiv({ cls: "project-forge-stat-row" });
    const statItems = [
      { label: "Progress", value: `${summary.metrics.completionPercent}%` },
      {
        label: `Done (${summary.windowDays}d)`,
        value: String(summary.metrics.completedRecentCount),
      },
      { label: "Open tasks", value: String(summary.metrics.openTasksCount) },
      { label: "Overdue", value: String(summary.metrics.overdueTasksCount) },
      { label: "Blocked", value: String(summary.metrics.blockedTasksCount) },
      {
        label: "Active lab tests",
        value: String(summary.metrics.activeLabTestsCount),
      },
    ];
    for (const st of statItems) {
      const box = stats.createDiv({ cls: "project-forge-stat" });
      box.createDiv({ text: st.value, cls: "project-forge-stat-value" });
      box.createDiv({ text: st.label, cls: "project-forge-stat-label" });
    }

    const actions = topCard.createDiv({ cls: "project-forge-action-row" });
    const copyBtn = actions.createEl("button", {
      text: "Copy Markdown",
      attr: { type: "button" },
    });
    copyBtn.addEventListener("click", () => {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard.writeText(summary.markdown).then(() => {
          new Notice("Status summary copied to clipboard.");
        });
      }
    });

    const saveBtn = actions.createEl("button", {
      text: "Save to documentation/",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    saveBtn.addEventListener("click", () => {
      void this.plugin.knowledgeAutomationService
        .saveStatusSummaryNote(summary)
        .then((file) => {
          new Notice(`Saved summary note "${file.path}".`);
          void this.plugin.knowledgeService.openNote(
            file.path,
            summary.projectId,
          );
        });
    });

    const previewCard = container.createDiv({ cls: "project-forge-card" });
    previewCard.createEl("h3", {
      text: "Generated Markdown preview",
      cls: "project-forge-section-title",
    });
    previewCard.createEl("pre", {
      text: summary.markdown,
      cls: "project-forge-summary-pre",
    });
  }

  private renderRelationshipsTab(
    container: HTMLElement,
    project: ProjectRecord,
    suggestions: readonly RelationshipSuggestion[],
  ): void {
    if (
      !this.plugin.knowledgeAutomationService.isFeatureEnabled(
        "relationshipSuggestions",
      )
    ) {
      this.renderFeatureDisabledNotice(container, "Relationship suggestions");
      return;
    }

    if (suggestions.length === 0) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text: "No unlinked vault notes matched this project's tags, links, or keywords.",
      });
      return;
    }

    const list = container.createDiv({ cls: "project-forge-item-list" });
    for (const rel of suggestions) {
      const card = list.createDiv({ cls: "project-forge-card" });
      const top = card.createDiv({ cls: "project-forge-progress-header" });
      top.createEl("h3", {
        text: rel.basename,
        cls: "project-forge-section-title",
      });

      const actions = top.createDiv({ cls: "project-forge-item-actions" });
      actions.createSpan({
        text: `${rel.confidence} (score ${rel.score})`,
        cls: `project-forge-pill project-forge-confidence-${rel.confidence}`,
      });
      const openBtn = actions.createEl("button", {
        text: "Open",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      openBtn.addEventListener("click", () => {
        void this.plugin.knowledgeService.openNote(rel.filePath, project.id);
      });
      const linkBtn = actions.createEl("button", {
        text: "+ Link to project",
        cls: "mod-cta",
        attr: { type: "button" },
      });
      linkBtn.addEventListener("click", () => {
        void this.plugin.knowledgeAutomationService
          .acceptRelationshipSuggestion(project.id, rel)
          .then(() => {
            new Notice(`Linked "${rel.basename}" to "${project.name}".`);
            void this.render();
          });
      });

      card.createEl("p", {
        text: `${rel.filePath} · ${rel.reasons.join(" · ")}`,
        cls: "project-forge-subtitle",
      });
    }
  }

  private renderFeatureDisabledNotice(
    container: HTMLElement,
    featureLabel: string,
  ): void {
    const card = container.createDiv({
      cls: "project-forge-card project-forge-empty",
    });
    card.createEl("p", {
      text: `${featureLabel} is disabled in Settings → Knowledge Automation.`,
    });
  }
}
