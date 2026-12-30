import { describe, expect, it } from "vitest";
import {
  App as ObsidianApp,
  type PluginManifest,
  WorkspaceLeaf as ObsidianWorkspaceLeaf,
} from "obsidian";
import ProjectForgePlugin from "../src/main";
import {
  PROJECT_ADVANCED_PM_VIEW_TYPE,
  type AdvancedPmView,
} from "../src/views/AdvancedPmView";
import {
  PROJECT_CALENDAR_VIEW_TYPE,
  type CalendarView,
} from "../src/views/CalendarView";
import {
  PROJECT_GANTT_VIEW_TYPE,
  type GanttView,
} from "../src/views/GanttView";
import {
  PROJECT_INTEGRATIONS_VIEW_TYPE,
  type IntegrationsView,
} from "../src/views/IntegrationsView";
import {
  PROJECT_KANBAN_VIEW_TYPE,
  type KanbanView,
} from "../src/views/KanbanView";
import {
  PROJECT_KNOWLEDGE_VIEW_TYPE,
  type KnowledgeView,
} from "../src/views/KnowledgeView";
import {
  PROJECT_MILESTONES_VIEW_TYPE,
  type MilestoneListView,
} from "../src/views/MilestoneListView";
import {
  PROJECT_PORTFOLIO_VIEW_TYPE,
  type PortfolioView,
} from "../src/views/PortfolioView";
import {
  PROJECT_DASHBOARD_VIEW_TYPE,
  type ProjectDashboardView,
} from "../src/views/ProjectDashboardView";
import {
  PROJECT_EXPLORER_ICON,
  PROJECT_EXPLORER_VIEW_TYPE,
  type ProjectExplorerView,
} from "../src/views/ProjectExplorerView";
import {
  PROJECT_FORGE_VIEW_TYPE,
  type ProjectForgeView,
} from "../src/views/ProjectForgeView";
import {
  PROJECT_TASKS_VIEW_TYPE,
  type TaskListView,
} from "../src/views/TaskListView";
import type {
  App as MockApp,
  Command as MockCommand,
  EventRef as MockEventRef,
  ItemView as MockItemView,
  PluginSettingTab as MockSettingTab,
  WorkspaceLeaf as MockWorkspaceLeaf,
} from "./__mocks__/obsidian";

interface MockPluginInternals {
  registeredViews: Map<string, (leaf: MockWorkspaceLeaf) => MockItemView>;
  registeredCommands: MockCommand[];
  registeredRibbonIcons: Array<{
    icon: string;
    title: string;
    callback: () => void;
  }>;
  registeredSettingTabs: MockSettingTab[];
  registeredEvents: MockEventRef[];
}

function createTestPlugin(): {
  app: MockApp;
  plugin: ProjectForgePlugin;
  internals: MockPluginInternals;
} {
  const app = new ObsidianApp();
  const manifest: PluginManifest = {
    id: "project-forge",
    name: "Project Forge",
    version: "0.1.0",
    minAppVersion: "1.5.0",
    description: "Test manifest",
    author: "Test",
  };
  const plugin = new ProjectForgePlugin(app, manifest);
  return {
    app: app as unknown as MockApp,
    plugin,
    internals: plugin as unknown as MockPluginInternals,
  };
}

describe("ProjectForgePlugin lifecycle (Phases 0–8)", () => {
  it("registers all views, ribbon icon, commands, vault watchers, and settings tab without modifying vault files", async () => {
    const { app, plugin, internals } = createTestPlugin();

    await plugin.onload();

    expect(internals.registeredViews.has(PROJECT_FORGE_VIEW_TYPE)).toBe(true);
    expect(internals.registeredViews.has(PROJECT_EXPLORER_VIEW_TYPE)).toBe(
      true,
    );
    expect(internals.registeredViews.has(PROJECT_PORTFOLIO_VIEW_TYPE)).toBe(
      true,
    );
    expect(internals.registeredViews.has(PROJECT_DASHBOARD_VIEW_TYPE)).toBe(
      true,
    );
    expect(internals.registeredViews.has(PROJECT_TASKS_VIEW_TYPE)).toBe(true);
    expect(internals.registeredViews.has(PROJECT_MILESTONES_VIEW_TYPE)).toBe(
      true,
    );
    expect(internals.registeredViews.has(PROJECT_GANTT_VIEW_TYPE)).toBe(true);
    expect(internals.registeredViews.has(PROJECT_KANBAN_VIEW_TYPE)).toBe(true);
    expect(internals.registeredViews.has(PROJECT_CALENDAR_VIEW_TYPE)).toBe(
      true,
    );
    expect(internals.registeredViews.has(PROJECT_KNOWLEDGE_VIEW_TYPE)).toBe(
      true,
    );
    expect(internals.registeredViews.has(PROJECT_ADVANCED_PM_VIEW_TYPE)).toBe(
      true,
    );
    expect(internals.registeredViews.has(PROJECT_INTEGRATIONS_VIEW_TYPE)).toBe(
      true,
    );
    expect(internals.registeredRibbonIcons).toHaveLength(1);
    expect(internals.registeredRibbonIcons[0]?.icon).toBe(
      PROJECT_EXPLORER_ICON,
    );
    expect(internals.registeredCommands.map((c) => c.id)).toEqual([
      "open-project-explorer",
      "open-portfolio-view",
      "open-portfolio-timeline",
      "open-advanced-pm-view",
      "open-reports-view",
      "open-project-dashboard",
      "open-gantt-view",
      "open-kanban-view",
      "open-calendar-view",
      "open-knowledge-view",
      "open-task-list",
      "open-milestone-list",
      "create-new-project",
      "create-new-task",
      "create-new-milestone",
      "link-note-to-project",
      "record-decision",
      "add-project-risk",
      "log-project-issue",
      "open-integrations-view",
      "add-external-link",
      "create-meeting-note",
      "create-analysis-note",
      "add-lab-test",
      "organize-related-notes",
      "open-automation-view",
      "generate-status-summary",
      "open-my-day-view",
      "quick-capture-task",
      "export-project-canvas",
      "generate-obsidian-base",
      "run-vault-doctor",
      "export-portfolio-ics",
      "export-portfolio-csv",
      "copy-mermaid-gantt",
      "stop-active-timer",
      "add-gallery-item",
      "open-project-forge",
      "rebuild-project-index",
    ]);
    expect(internals.registeredSettingTabs).toHaveLength(1);
    expect(internals.registeredEvents).toHaveLength(5);
    expect(plugin.integrationRegistry.getAllAdapters()).toHaveLength(10);
    expect(app.vault.modifiedFiles).toEqual([]);
  });

  it("persists settings across reloads", async () => {
    const { plugin } = createTestPlugin();
    await plugin.onload();

    plugin.settings.managedFolders = ["Projects", "Work/Programs"];
    plugin.settings.defaultProjectFolder = "Projects";
    plugin.settings.defaultStatus = "active";
    plugin.settings.availableCategories = ["Product", "Research"];
    plugin.settings.portfolioUpcomingWindowDays = 45;
    plugin.settings.calendarWeekStart = "sunday";
    plugin.settings.propertyMapping.status = "pf_status";
    await plugin.saveSettings();

    plugin.settings.managedFolders = [];
    plugin.settings.defaultStatus = "planned";
    plugin.settings.availableCategories = [];
    plugin.settings.portfolioUpcomingWindowDays = 30;
    plugin.settings.calendarWeekStart = "monday";
    await plugin.loadSettings();

    expect(plugin.settings.managedFolders).toEqual([
      "Projects",
      "Work/Programs",
    ]);
    expect(plugin.settings.defaultProjectFolder).toBe("Projects");
    expect(plugin.settings.defaultStatus).toBe("active");
    expect(plugin.settings.availableCategories).toEqual([
      "Product",
      "Research",
    ]);
    expect(plugin.settings.portfolioUpcomingWindowDays).toBe(45);
    expect(plugin.settings.calendarWeekStart).toBe("sunday");
    expect(plugin.settings.propertyMapping.status).toBe("pf_status");
  });

  it("opens all workspace views without duplicating leaves", async () => {
    const { app, plugin } = createTestPlugin();
    await plugin.onload();

    const exp1 = await plugin.openProjectExplorer();
    expect(await plugin.openProjectExplorer()).toBe(exp1);
    expect(
      app.workspace.getLeavesOfType(PROJECT_PORTFOLIO_VIEW_TYPE),
    ).toHaveLength(1);
    expect(app.workspace.lastPlacement).toBe("tab");

    const portfolio1 = await plugin.openPortfolioView("overview");
    expect(portfolio1).toBe(exp1);
    expect(await plugin.openPortfolioView("timeline")).toBe(portfolio1);
    expect(
      app.workspace.getLeavesOfType(PROJECT_PORTFOLIO_VIEW_TYPE),
    ).toHaveLength(1);

    const adv1 = await plugin.openAdvancedPmView();
    expect(await plugin.openAdvancedPmView(undefined, "reports")).toBe(adv1);
    expect(
      app.workspace.getLeavesOfType(PROJECT_ADVANCED_PM_VIEW_TYPE),
    ).toHaveLength(1);

    const dash1 = await plugin.openProjectDashboard();
    expect(await plugin.openProjectDashboard()).toBe(dash1);
    expect(
      app.workspace.getLeavesOfType(PROJECT_DASHBOARD_VIEW_TYPE),
    ).toHaveLength(1);

    const gantt1 = await plugin.openGanttView();
    expect(await plugin.openGanttView()).toBe(gantt1);
    expect(app.workspace.getLeavesOfType(PROJECT_GANTT_VIEW_TYPE)).toHaveLength(
      1,
    );

    const kanban1 = await plugin.openKanbanView();
    expect(await plugin.openKanbanView()).toBe(kanban1);
    expect(
      app.workspace.getLeavesOfType(PROJECT_KANBAN_VIEW_TYPE),
    ).toHaveLength(1);

    const cal1 = await plugin.openCalendarView();
    expect(await plugin.openCalendarView()).toBe(cal1);
    expect(
      app.workspace.getLeavesOfType(PROJECT_CALENDAR_VIEW_TYPE),
    ).toHaveLength(1);

    const tasks1 = await plugin.openTaskListView();
    expect(await plugin.openTaskListView()).toBe(tasks1);
    expect(app.workspace.getLeavesOfType(PROJECT_TASKS_VIEW_TYPE)).toHaveLength(
      1,
    );

    const ms1 = await plugin.openMilestoneListView();
    expect(await plugin.openMilestoneListView()).toBe(ms1);
    expect(
      app.workspace.getLeavesOfType(PROJECT_MILESTONES_VIEW_TYPE),
    ).toHaveLength(1);

    const int1 = await plugin.openIntegrationsView();
    expect(await plugin.openIntegrationsView(undefined, "adapters")).toBe(int1);
    expect(
      app.workspace.getLeavesOfType(PROJECT_INTEGRATIONS_VIEW_TYPE),
    ).toHaveLength(1);
  });

  it("renders all Phase 0–8 views with indexed project, task, milestone, control, and external link data", async () => {
    const { plugin, internals } = createTestPlugin();
    await plugin.onload();

    const created = await plugin.projectService.createProject({
      name: "Phase 8 Project",
      description: "Verify rendering",
      category: "Product",
      status: "active",
      priority: "high",
      startDate: "2027-02-01",
      endDate: "2027-05-01",
    });

    await plugin.taskService.createTask(created.id, {
      title: "Deliver feature",
      priority: "high",
      startDate: "2027-02-05",
      dueDate: "2027-04-01",
      estimatedHours: 8,
    });
    await plugin.milestoneService.createMilestone(created.id, {
      title: "Launch",
      plannedDate: "2027-05-01",
    });
    await plugin.advancedPmService.createRisk(created.id, {
      description: "Scope creep",
      probability: "medium",
      impact: "high",
    });
    await plugin.advancedPmService.createIssue(created.id, {
      title: "Blocked build",
      severity: "high",
    });
    await plugin.externalLinkService.createLink(created.id, {
      label: "GitHub Repository",
      url: "https://github.com/Krigsrosa/Project-Forge",
    });

    const expView = internals.registeredViews.get(PROJECT_EXPLORER_VIEW_TYPE)!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as ProjectExplorerView;
    await expView.onOpen();
    expect(expView.contentEl.children.length).toBeGreaterThan(0);

    const portfolioView = internals.registeredViews.get(
      PROJECT_PORTFOLIO_VIEW_TYPE,
    )!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as PortfolioView;
    await portfolioView.onOpen();
    expect(portfolioView.getDisplayText()).toBe("Portfolio");
    expect(portfolioView.contentEl.children.length).toBeGreaterThan(0);
    portfolioView.setActiveTab("timeline");
    expect(portfolioView.contentEl.children.length).toBeGreaterThan(0);
    portfolioView.setActiveTab("comparison");
    expect(portfolioView.contentEl.children.length).toBeGreaterThan(0);
    portfolioView.setActiveTab("alerts");
    expect(portfolioView.contentEl.children.length).toBeGreaterThan(0);

    const advView = internals.registeredViews.get(
      PROJECT_ADVANCED_PM_VIEW_TYPE,
    )!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as AdvancedPmView;
    advView.setProjectId(created.id);
    await advView.onOpen();
    expect(advView.getDisplayText()).toBe("Control: Phase 8 Project");
    for (const tab of [
      "health",
      "wbs",
      "risks",
      "issues",
      "changelog",
      "reports",
    ] as const) {
      advView.setActiveTab(tab);
      expect(advView.contentEl.children.length).toBeGreaterThan(0);
    }

    const intView = internals.registeredViews.get(
      PROJECT_INTEGRATIONS_VIEW_TYPE,
    )!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as IntegrationsView;
    await intView.onOpen();
    expect(intView.getDisplayText()).toBe("External Links & Integrations");
    expect(intView.contentEl.children.length).toBeGreaterThan(0);
    intView.setFilterState(created.id, "adapters");
    expect(intView.contentEl.children.length).toBeGreaterThan(0);

    const dashView = internals.registeredViews.get(
      PROJECT_DASHBOARD_VIEW_TYPE,
    )!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as ProjectDashboardView;
    dashView.setProjectId(created.id);
    await dashView.onOpen();
    expect(dashView.getDisplayText()).toBe("Dashboard: Phase 8 Project");

    const ganttView = internals.registeredViews.get(PROJECT_GANTT_VIEW_TYPE)!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as GanttView;
    ganttView.setProjectId(created.id);
    await ganttView.onOpen();
    expect(ganttView.getDisplayText()).toBe("Gantt: Phase 8 Project");

    const kanbanView = internals.registeredViews.get(PROJECT_KANBAN_VIEW_TYPE)!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as KanbanView;
    await kanbanView.onOpen();
    expect(kanbanView.getDisplayText()).toBe("Project Forge Kanban");
    expect(kanbanView.contentEl.children.length).toBeGreaterThan(0);

    const calView = internals.registeredViews.get(PROJECT_CALENDAR_VIEW_TYPE)!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as CalendarView;
    await calView.onOpen();
    expect(calView.getDisplayText()).toBe("Project Forge Calendar");
    expect(calView.contentEl.children.length).toBeGreaterThan(0);

    const knowledgeView = internals.registeredViews.get(
      PROJECT_KNOWLEDGE_VIEW_TYPE,
    )!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as KnowledgeView;
    knowledgeView.setProjectId(created.id);
    await knowledgeView.onOpen();
    expect(knowledgeView.getDisplayText()).toBe("Knowledge: Phase 8 Project");

    const tasksView = internals.registeredViews.get(PROJECT_TASKS_VIEW_TYPE)!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as TaskListView;
    await tasksView.onOpen();

    const msView = internals.registeredViews.get(PROJECT_MILESTONES_VIEW_TYPE)!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as MilestoneListView;
    await msView.onOpen();

    const hubView = internals.registeredViews.get(PROJECT_FORGE_VIEW_TYPE)!(
      new ObsidianWorkspaceLeaf() as unknown as MockWorkspaceLeaf,
    ) as unknown as ProjectForgeView;
    await hubView.onOpen();

    await expView.onClose();
    await portfolioView.onClose();
    await advView.onClose();
    await intView.onClose();
    await dashView.onClose();
    await ganttView.onClose();
    await kanbanView.onClose();
    await calView.onClose();
    await knowledgeView.onClose();
    await tasksView.onClose();
    await msView.onClose();
    await hubView.onClose();

    plugin.credentialStore.setToken("github", "ephemeral-token");
    expect(plugin.credentialStore.hasToken("github")).toBe(true);
    plugin.onunload();
    expect(plugin.credentialStore.hasToken("github")).toBe(false);
  });

  it("opens Project Explorer on layout ready when openViewOnStartup is enabled", async () => {
    const { app, plugin } = createTestPlugin();
    await plugin.saveData({ openViewOnStartup: true });

    await plugin.onload();
    expect(
      app.workspace.getLeavesOfType(PROJECT_EXPLORER_VIEW_TYPE),
    ).toHaveLength(0);

    app.workspace.triggerLayoutReady();
    await Promise.resolve();
    await Promise.resolve();

    expect(
      app.workspace.getLeavesOfType(PROJECT_PORTFOLIO_VIEW_TYPE),
    ).toHaveLength(1);
  });
});
