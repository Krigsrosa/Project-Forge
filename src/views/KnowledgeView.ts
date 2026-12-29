import {
  ItemView,
  Notice,
  setIcon,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import type ProjectForgePlugin from "../main";
import {
  KNOWLEDGE_CATEGORIES,
  LAB_TEST_STATUSES,
  type DecisionRecord,
  type KnowledgeCategory,
  type KnowledgeTimelineEvent,
  type KnowledgeTimelineEventKind,
  type LabTestRecord,
  type LabTestStatus,
  type ProjectRecord,
  type RelatedNoteRecord,
} from "../models/types";
import { formatLocalDateToIso } from "../utils/dates";

export const PROJECT_KNOWLEDGE_VIEW_TYPE = "project-forge-knowledge";
export const PROJECT_KNOWLEDGE_ICON = "book-open";

export type KnowledgeTab =
  "notes" | "meetings" | "decisions" | "lab-tests" | "timeline";

export interface KnowledgeViewState extends Record<string, unknown> {
  projectId?: string;
  tab?: KnowledgeTab;
}

const ALL_TIMELINE_KINDS: readonly KnowledgeTimelineEventKind[] = [
  "meeting",
  "research",
  "analysis",
  "documentation",
  "decision",
  "lab-test",
  "milestone",
  "task",
];

/**
 * Project Knowledge Hub connecting project management with Obsidian notes:
 * Related Notes & Docs (with previews & sources), Meeting Notes, Decision Log
 * (with evidence attachments), Laboratory Test Traceability, and chronological
 * Knowledge Timeline.
 */
export class KnowledgeView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  private selectedProjectId: string | null = null;
  private activeTab: KnowledgeTab = "notes";
  private categoryFilter: KnowledgeCategory | "all" = "all";
  private noteSearch = "";
  private labTestStatusFilter: LabTestStatus | "all" = "all";
  private labTestSearch = "";
  private enabledTimelineKinds = new Set<KnowledgeTimelineEventKind>(
    ALL_TIMELINE_KINDS,
  );
  private renderSequence = 0;

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_KNOWLEDGE_VIEW_TYPE;
  }

  getDisplayText(): string {
    const project = this.getActiveProject();
    return project ? `Knowledge: ${project.name}` : "Project Knowledge Hub";
  }

  getIcon(): string {
    return PROJECT_KNOWLEDGE_ICON;
  }

  getState(): KnowledgeViewState {
    return {
      projectId: this.selectedProjectId ?? undefined,
      tab: this.activeTab,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (typeof state === "object" && state !== null) {
      const s = state as KnowledgeViewState;
      if (typeof s.projectId === "string") {
        this.selectedProjectId = s.projectId;
      }
      if (
        s.tab === "notes" ||
        s.tab === "meetings" ||
        s.tab === "decisions" ||
        s.tab === "lab-tests" ||
        s.tab === "timeline"
      ) {
        this.activeTab = s.tab;
      }
    }
    await super.setState(state, result);
    void this.render();
  }

  setProjectId(projectId: string | null): void {
    this.selectedProjectId = projectId;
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
      const match = this.plugin.projectService.getProjectById(
        this.selectedProjectId,
      );
      if (match) return match;
    }
    return this.plugin.projectService.getProjects()[0] ?? null;
  }

  private async render(): Promise<void> {
    const seq = ++this.renderSequence;
    const container = this.contentEl;
    const allProjects = this.plugin.projectService.getProjects();
    const project = this.getActiveProject();

    let relatedNotes: RelatedNoteRecord[] = [];
    let decisions: DecisionRecord[] = [];
    let labTests: LabTestRecord[] = [];
    let timeline: KnowledgeTimelineEvent[] = [];

    if (project) {
      this.selectedProjectId = project.id;
      try {
        relatedNotes = await this.plugin.knowledgeService.getRelatedNotes(
          project.id,
        );
        decisions = this.plugin.knowledgeService.getDecisions(project.id);
        labTests = this.plugin.knowledgeService.getLabTests(project.id);
        timeline = await this.plugin.knowledgeService.getKnowledgeTimeline(
          project.id,
          this.enabledTimelineKinds,
        );
      } catch (err) {
        if (seq !== this.renderSequence) return;
        new Notice(
          err instanceof Error
            ? err.message
            : "Failed to load project knowledge data.",
        );
      }
    }

    // Drop stale async render if a newer render started
    if (seq !== this.renderSequence) return;

    container.empty();
    container.addClass("project-forge-view");
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", "Project Knowledge Hub");

    this.renderHeader(container, allProjects, project);

    if (!project) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text: "Create a project first to connect notes, meeting minutes, decisions, lab tests, and a knowledge timeline.",
      });
      return;
    }

    this.renderTabs(container, relatedNotes, decisions, labTests, timeline);

    if (this.activeTab === "notes") {
      this.renderRelatedNotesTab(container, project, relatedNotes);
    } else if (this.activeTab === "meetings") {
      this.renderMeetingsTab(container, project, relatedNotes);
    } else if (this.activeTab === "decisions") {
      this.renderDecisionsTab(container, project, decisions);
    } else if (this.activeTab === "lab-tests") {
      this.renderLabTestsTab(container, project, labTests);
    } else {
      this.renderTimelineTab(container, project, timeline);
    }
  }

  private renderHeader(
    container: HTMLElement,
    allProjects: readonly ProjectRecord[],
    activeProject: ProjectRecord | null,
  ): void {
    const header = container.createDiv({ cls: "project-forge-header" });
    const titleGroup = header.createDiv({ cls: "project-forge-title-group" });
    const iconEl = titleGroup.createSpan({
      cls: "project-forge-header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconEl, PROJECT_KNOWLEDGE_ICON);

    const headingWrap = titleGroup.createDiv();
    headingWrap.createEl("h2", {
      text: "Knowledge Hub",
      cls: "project-forge-title",
    });
    headingWrap.createEl("p", {
      text: "Connect existing Obsidian notes, meeting minutes, decisions, lab tests, and events non-destructively.",
      cls: "project-forge-subtitle",
    });

    const controls = container.createDiv({
      cls: "project-forge-dashboard-bar",
    });
    const switcher = controls.createDiv({ cls: "project-forge-switcher" });
    switcher.createEl("label", {
      text: "Project",
      cls: "project-forge-meta-label",
      attr: { for: "pf-knowledge-project-select" },
    });

    const select = switcher.createEl("select", {
      cls: "dropdown",
      attr: { id: "pf-knowledge-project-select" },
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

    if (activeProject) {
      const actions = controls.createDiv({
        cls: "project-forge-dashboard-actions",
      });
      const linkBtn = actions.createEl("button", {
        text: "+ Link note",
        cls: "mod-cta",
        attr: { type: "button" },
      });
      linkBtn.addEventListener("click", () => {
        this.plugin.openLinkNoteModal(activeProject.id, {
          onLinked: () => void this.render(),
        });
      });

      const decBtn = actions.createEl("button", {
        text: "+ Record decision",
        attr: { type: "button" },
      });
      decBtn.addEventListener("click", () => {
        this.plugin.openNewDecisionModal(activeProject.id);
      });

      const labBtn = actions.createEl("button", {
        text: "+ Add lab test",
        attr: { type: "button" },
      });
      labBtn.addEventListener("click", () => {
        this.plugin.openNewLabTestModal(activeProject.id);
      });
    }
  }

  private renderTabs(
    container: HTMLElement,
    relatedNotes: readonly RelatedNoteRecord[],
    decisions: readonly DecisionRecord[],
    labTests: readonly LabTestRecord[],
    timeline: readonly KnowledgeTimelineEvent[],
  ): void {
    const meetingCount = relatedNotes.filter(
      (n) => n.category === "meeting",
    ).length;

    const tabsRow = container.createDiv({
      cls: "project-forge-segmented",
      attr: { role: "tablist" },
    });

    const tabs: Array<{ id: KnowledgeTab; label: string }> = [
      { id: "notes", label: `Related notes (${relatedNotes.length})` },
      { id: "meetings", label: `Meetings (${meetingCount})` },
      { id: "decisions", label: `Decisions (${decisions.length})` },
      { id: "lab-tests", label: `Lab Tests (${labTests.length})` },
      { id: "timeline", label: `Timeline (${timeline.length})` },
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
        if (this.activeTab !== tab.id) {
          this.activeTab = tab.id;
          void this.render();
        }
      });
    }
  }

  private renderRelatedNotesTab(
    container: HTMLElement,
    project: ProjectRecord,
    relatedNotes: readonly RelatedNoteRecord[],
  ): void {
    const filterCard = container.createDiv({
      cls: "project-forge-card project-forge-controls-panel",
    });

    const searchInput = filterCard.createEl("input", {
      cls: "project-forge-search-input",
      attr: {
        type: "search",
        placeholder: "Filter related notes by title, path, or preview...",
        "aria-label": "Filter related notes",
      },
    });
    searchInput.value = this.noteSearch;
    searchInput.addEventListener("input", () => {
      this.noteSearch = searchInput.value;
      void this.render();
    });

    const catRow = filterCard.createDiv({ cls: "project-forge-badge-row" });
    const cats: Array<KnowledgeCategory | "all"> = [
      "all",
      ...KNOWLEDGE_CATEGORIES,
    ];
    for (const cat of cats) {
      const btn = catRow.createEl("button", {
        text: cat === "all" ? "All categories" : cat,
        cls:
          this.categoryFilter === cat
            ? "project-forge-pill is-active"
            : "project-forge-pill",
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        this.categoryFilter = cat;
        void this.render();
      });
    }

    const q = this.noteSearch.trim().toLowerCase();
    const visible = relatedNotes.filter((note) => {
      if (
        this.categoryFilter !== "all" &&
        note.category !== this.categoryFilter
      ) {
        return false;
      }
      if (q) {
        const hay =
          `${note.basename} ${note.filePath} ${note.preview}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (visible.length === 0) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text: "No related notes match yet. Link an existing note, add a [[wikilink]], or reference this project via `project_id` metadata.",
      });
      return;
    }

    const list = container.createDiv({ cls: "project-forge-item-list" });
    for (const note of visible) {
      const card = list.createDiv({ cls: "project-forge-card" });
      const top = card.createDiv({ cls: "project-forge-progress-header" });

      const titleBtn = top.createEl("button", {
        text: note.basename,
        cls: "project-forge-list-card-title",
        attr: { type: "button", title: `Open ${note.filePath}` },
      });
      titleBtn.addEventListener("click", () => {
        void this.plugin.knowledgeService.openNote(note.filePath, project.id);
      });

      const actions = top.createDiv({ cls: "project-forge-item-actions" });
      const openBtn = actions.createEl("button", {
        text: "Open",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      openBtn.addEventListener("click", () => {
        void this.plugin.knowledgeService.openNote(note.filePath, project.id);
      });

      if (note.sources.includes("manual")) {
        const unlinkBtn = actions.createEl("button", {
          text: "Unlink",
          cls: "project-forge-link-btn project-forge-danger-link",
          attr: { type: "button" },
        });
        unlinkBtn.addEventListener("click", () => {
          void this.plugin.knowledgeService
            .unlinkNoteFromProject(project.id, note.filePath)
            .then(() => {
              new Notice(`Unlinked "${note.basename}" from project.`);
              void this.render();
            });
        });
      }

      const badges = card.createDiv({ cls: "project-forge-badge-row" });
      badges.createSpan({
        text: note.category,
        cls: "project-forge-pill project-forge-status-active",
      });
      for (const src of note.sources) {
        badges.createSpan({ text: src, cls: "project-forge-badge" });
      }
      if (note.noteDate) {
        badges.createSpan({ text: note.noteDate, cls: "project-forge-badge" });
      }
      badges.createSpan({ text: note.filePath, cls: "project-forge-badge" });

      if (note.preview) {
        card.createEl("p", {
          text: note.preview,
          cls: "project-forge-note-preview",
        });
      }
    }
  }

  private renderMeetingsTab(
    container: HTMLElement,
    project: ProjectRecord,
    relatedNotes: readonly RelatedNoteRecord[],
  ): void {
    const meetings = relatedNotes.filter((n) => n.category === "meeting");

    if (meetings.length === 0) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text: "No meeting notes linked yet. Link any existing meeting note (any format/template works) to inspect participants, decisions, and action items here.",
      });
      const btn = empty.createEl("button", {
        text: "+ Link meeting note",
        cls: "mod-cta",
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        this.plugin.openLinkNoteModal(project.id, {
          defaultCategory: "meeting",
          onLinked: () => void this.render(),
        });
      });
      return;
    }

    const list = container.createDiv({ cls: "project-forge-item-list" });
    for (const meeting of meetings) {
      const summary = meeting.meetingSummary;
      const card = list.createDiv({ cls: "project-forge-card" });
      const top = card.createDiv({ cls: "project-forge-progress-header" });

      const titleBtn = top.createEl("button", {
        text: meeting.basename,
        cls: "project-forge-list-card-title",
        attr: { type: "button" },
      });
      titleBtn.addEventListener("click", () => {
        void this.plugin.knowledgeService.openNote(
          meeting.filePath,
          project.id,
        );
      });

      if (summary?.meetingDate) {
        top.createSpan({
          text: summary.meetingDate,
          cls: "project-forge-badge",
        });
      }

      const badges = card.createDiv({ cls: "project-forge-badge-row" });
      if (summary && summary.participants.length > 0) {
        badges.createSpan({
          text: `Participants: ${summary.participants.join(", ")}`,
          cls: "project-forge-badge",
        });
      }
      if (summary && summary.actionItemsTotal > 0) {
        badges.createSpan({
          text: `Action items: ${summary.actionItemsCompleted}/${summary.actionItemsTotal}`,
          cls: "project-forge-pill project-forge-status-in-progress",
        });
      }
      if (summary && summary.relatedTaskIds.length > 0) {
        badges.createSpan({
          text: `Tasks: ${summary.relatedTaskIds.join(", ")}`,
          cls: "project-forge-badge",
        });
      }

      if (summary && summary.decisions.length > 0) {
        const decList = card.createEl("ul", {
          cls: "project-forge-related-list",
        });
        for (const dec of summary.decisions) {
          decList.createEl("li", { text: dec });
        }
      } else if (meeting.preview) {
        card.createEl("p", {
          text: meeting.preview,
          cls: "project-forge-note-preview",
        });
      }
    }
  }

  private renderDecisionsTab(
    container: HTMLElement,
    project: ProjectRecord,
    decisions: readonly DecisionRecord[],
  ): void {
    if (decisions.length === 0) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text: "No decisions recorded yet. Decisions are stored directly in your project Markdown note under ## Decisions.",
      });
      const btn = empty.createEl("button", {
        text: "+ Record first decision",
        cls: "mod-cta",
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        this.plugin.openNewDecisionModal(project.id);
      });
      return;
    }

    const list = container.createDiv({ cls: "project-forge-item-list" });
    for (const dec of decisions) {
      const card = list.createDiv({ cls: "project-forge-card" });
      const top = card.createDiv({ cls: "project-forge-progress-header" });
      top.createEl("h3", {
        text: dec.title,
        cls: "project-forge-section-title",
      });

      const actions = top.createDiv({ cls: "project-forge-item-actions" });
      if (dec.date) {
        actions.createSpan({ text: dec.date, cls: "project-forge-badge" });
      }
      const editBtn = actions.createEl("button", {
        text: "Edit",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        this.plugin.openEditDecisionModal(dec);
      });
      const delBtn = actions.createEl("button", {
        text: "Delete",
        cls: "project-forge-link-btn project-forge-danger-link",
        attr: { type: "button" },
      });
      delBtn.addEventListener("click", () => {
        void this.plugin.knowledgeService
          .deleteDecision(project.id, dec.id)
          .then((deleted) => {
            if (deleted) {
              new Notice(`Deleted decision "${dec.title}".`);
            }
          });
      });

      if (dec.context) {
        card.createEl("p", {
          text: dec.context,
          cls: "project-forge-body",
        });
      }

      const meta = card.createDiv({ cls: "project-forge-badge-row" });
      meta.createSpan({ text: dec.id, cls: "project-forge-badge" });
      for (const taskId of dec.relatedTasks) {
        meta.createSpan({
          text: `Task: ${taskId}`,
          cls: "project-forge-badge",
        });
      }
      for (const note of dec.relatedNotes) {
        const noteBtn = meta.createEl("button", {
          text: `[[${note}]]`,
          cls: "project-forge-link-btn",
          attr: { type: "button" },
        });
        noteBtn.addEventListener("click", () => {
          void this.plugin.knowledgeService.openNote(note, project.id);
        });
      }
      for (const att of dec.attachments ?? []) {
        const label = att.split("/").pop() ?? att;
        const attBtn = meta.createEl("button", {
          text: `📎 ${label}`,
          cls: "project-forge-link-btn",
          attr: { type: "button", title: `Open evidence: ${att}` },
        });
        attBtn.addEventListener("click", () => {
          void this.plugin.knowledgeService.openNote(att, project.id);
        });
      }
    }
  }

  private renderLabTestsTab(
    container: HTMLElement,
    project: ProjectRecord,
    labTests: readonly LabTestRecord[],
  ): void {
    const toolbar = container.createDiv({
      cls: "project-forge-filter-bar",
    });

    const searchInput = toolbar.createEl("input", {
      cls: "project-forge-search-input",
      attr: {
        type: "search",
        placeholder: "Search lab test codes, titles, or notes...",
        "aria-label": "Search laboratory tests",
      },
    });
    searchInput.value = this.labTestSearch;
    searchInput.addEventListener("input", () => {
      this.labTestSearch = searchInput.value;
      void this.render();
    });

    const statusSelect = toolbar.createEl("select", {
      cls: "dropdown",
      attr: { "aria-label": "Filter lab tests by status" },
    });
    statusSelect.createEl("option", { value: "all", text: "All statuses" });
    for (const st of LAB_TEST_STATUSES) {
      const opt = statusSelect.createEl("option", { value: st, text: st });
      if (this.labTestStatusFilter === st) opt.selected = true;
    }
    statusSelect.addEventListener("change", () => {
      this.labTestStatusFilter = statusSelect.value as LabTestStatus | "all";
      void this.render();
    });

    const q = this.labTestSearch.trim().toLowerCase();
    const filtered = labTests.filter((item) => {
      if (
        this.labTestStatusFilter !== "all" &&
        item.status !== this.labTestStatusFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.code.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.notes.toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text:
          labTests.length === 0
            ? "No laboratory test codes recorded yet. Add a test code to track start/expected end dates and link report files or notes."
            : "No laboratory tests match the current filter.",
      });
      if (labTests.length === 0) {
        const btn = empty.createEl("button", {
          text: "+ Add first lab test",
          cls: "mod-cta",
          attr: { type: "button" },
        });
        btn.addEventListener("click", () => {
          this.plugin.openNewLabTestModal(project.id);
        });
      }
      return;
    }

    const todayIso = formatLocalDateToIso(new Date());
    const list = container.createDiv({ cls: "project-forge-item-list" });
    for (const test of filtered) {
      const isOverdue =
        test.status !== "completed" &&
        test.status !== "cancelled" &&
        test.expectedEndDate !== null &&
        test.expectedEndDate < todayIso;

      const card = list.createDiv({ cls: "project-forge-card" });
      const top = card.createDiv({ cls: "project-forge-progress-header" });
      const heading = test.title ? `${test.code} — ${test.title}` : test.code;
      top.createEl("h3", {
        text: heading,
        cls: "project-forge-section-title",
      });

      const actions = top.createDiv({ cls: "project-forge-item-actions" });
      actions.createSpan({
        text: test.status,
        cls: `project-forge-badge project-forge-status-${test.status}`,
      });
      if (isOverdue) {
        actions.createSpan({
          text: "Overdue",
          cls: "project-forge-badge project-forge-badge-overdue",
        });
      }
      const editBtn = actions.createEl("button", {
        text: "Edit",
        cls: "project-forge-link-btn",
        attr: { type: "button" },
      });
      editBtn.addEventListener("click", () => {
        this.plugin.openEditLabTestModal(test);
      });
      const delBtn = actions.createEl("button", {
        text: "Delete",
        cls: "project-forge-link-btn project-forge-danger-link",
        attr: { type: "button" },
      });
      delBtn.addEventListener("click", () => {
        void this.plugin.knowledgeService
          .deleteLabTest(project.id, test.id)
          .then((deleted) => {
            if (deleted) {
              new Notice(`Deleted lab test "${test.code}".`);
            }
          });
      });

      const meta = card.createDiv({ cls: "project-forge-badge-row" });
      meta.createSpan({
        text: `Code: ${test.code}`,
        cls: "project-forge-badge",
      });
      if (test.startDate) {
        meta.createSpan({
          text: `Start: ${test.startDate}`,
          cls: "project-forge-badge",
        });
      }
      if (test.expectedEndDate) {
        meta.createSpan({
          text: `Forecast: ${test.expectedEndDate}`,
          cls: "project-forge-badge",
        });
      }
      if (test.actualEndDate) {
        meta.createSpan({
          text: `Completed: ${test.actualEndDate}`,
          cls: "project-forge-badge",
        });
      }

      if (test.notes) {
        card.createEl("p", {
          text: test.notes,
          cls: "project-forge-body",
        });
      }

      if (test.reportNote || test.reportAttachments.length > 0) {
        const reportsRow = card.createDiv({ cls: "project-forge-badge-row" });
        if (test.reportNote) {
          const noteBtn = reportsRow.createEl("button", {
            text: `📄 [[${test.reportNote}]]`,
            cls: "project-forge-link-btn",
            attr: { type: "button", title: "Open report note" },
          });
          noteBtn.addEventListener("click", () => {
            void this.plugin.knowledgeService.openNote(
              test.reportNote,
              project.id,
            );
          });
        }
        for (const att of test.reportAttachments) {
          const label = att.split("/").pop() ?? att;
          const attBtn = reportsRow.createEl("button", {
            text: `📎 ${label}`,
            cls: "project-forge-link-btn",
            attr: { type: "button", title: `Open report attachment: ${att}` },
          });
          attBtn.addEventListener("click", () => {
            void this.plugin.knowledgeService.openNote(att, project.id);
          });
        }
      }
    }
  }

  private renderTimelineTab(
    container: HTMLElement,
    project: ProjectRecord,
    timeline: readonly KnowledgeTimelineEvent[],
  ): void {
    const filterCard = container.createDiv({ cls: "project-forge-card" });
    const row = filterCard.createDiv({ cls: "project-forge-badge-row" });

    for (const kind of ALL_TIMELINE_KINDS) {
      const active = this.enabledTimelineKinds.has(kind);
      const btn = row.createEl("button", {
        text: active ? `✓ ${kind}` : kind,
        cls: active ? "project-forge-pill is-active" : "project-forge-pill",
        attr: { type: "button", "aria-pressed": String(active) },
      });
      btn.addEventListener("click", () => {
        if (this.enabledTimelineKinds.has(kind)) {
          this.enabledTimelineKinds.delete(kind);
        } else {
          this.enabledTimelineKinds.add(kind);
        }
        void this.render();
      });
    }

    if (timeline.length === 0) {
      const empty = container.createDiv({
        cls: "project-forge-card project-forge-empty",
      });
      empty.createEl("p", {
        text: "No timeline events recorded for the selected filters yet.",
      });
      return;
    }

    const list = container.createDiv({
      cls: "project-forge-timeline",
      attr: { role: "list" },
    });
    for (const event of timeline) {
      const item = list.createDiv({
        cls: "project-forge-timeline-item",
        attr: { role: "listitem" },
      });
      item.createSpan({
        text: event.date,
        cls: "project-forge-badge project-forge-timeline-date",
      });

      const body = item.createDiv({ cls: "project-forge-timeline-body" });
      const top = body.createDiv({ cls: "project-forge-badge-row" });
      top.createSpan({
        text: event.kind,
        cls: `project-forge-pill project-forge-timeline-kind-${event.kind}`,
      });

      const titleBtn = top.createEl("button", {
        text: event.title,
        cls: "project-forge-list-card-title",
        attr: { type: "button" },
      });
      titleBtn.addEventListener("click", () => {
        if (event.filePath) {
          void this.plugin.knowledgeService.openNote(
            event.filePath,
            project.id,
          );
          return;
        }
        if (event.decisionId) {
          const dec = this.plugin.knowledgeService
            .getDecisions(project.id)
            .find((d) => d.id === event.decisionId);
          if (dec) this.plugin.openEditDecisionModal(dec);
          return;
        }
        if (event.milestoneId) {
          const ms = this.plugin.milestoneService
            .getMilestonesForProject(project.id)
            .find((m) => m.id === event.milestoneId);
          if (ms) this.plugin.openEditMilestoneModal(ms);
          return;
        }
        if (event.taskId) {
          const task = this.plugin.taskService
            .getTasksForProject(project.id)
            .find((t) => t.id === event.taskId);
          if (task) this.plugin.openEditTaskModal(task);
        }
      });

      if (event.summary) {
        body.createDiv({
          text: event.summary,
          cls: "project-forge-note-preview",
        });
      }
    }
  }
}
