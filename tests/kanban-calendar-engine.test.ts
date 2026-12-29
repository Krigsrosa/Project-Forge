import { describe, expect, it } from "vitest";
import { App as ObsidianApp } from "obsidian";
import { EventBus } from "../src/core/EventBus";
import {
  buildCalendarGrid,
  buildKanbanBoard,
  collectCalendarEvents,
  getKanbanTransitionUpdate,
  navigateCalendarAnchor,
} from "../src/core/KanbanCalendarEngine";
import { MilestoneService } from "../src/core/MilestoneService";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { ProjectService } from "../src/core/ProjectService";
import { TaskService } from "../src/core/TaskService";
import type {
  MilestoneRecord,
  ProjectRecord,
  TaskRecord,
} from "../src/models/types";
import {
  createDefaultSettings,
  DEFAULT_KANBAN_COLUMNS,
  formatKanbanColumnSpec,
  parseKanbanColumnSpec,
} from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import { MarkdownRepository } from "../src/storage/MarkdownRepository";

function makeProject(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id: "pf-1111aaaa",
    filePath: "Projects/Alpha.md",
    basename: "Alpha",
    folderPath: "Projects",
    name: "Alpha",
    description: "",
    category: "",
    status: "active",
    priority: "high",
    startDate: "2027-02-01",
    endDate: "2027-02-28",
    progress: null,
    progressMode: "auto",
    owner: "Alex",
    tags: ["project"],
    customProperties: {},
    modifiedAt: 0,
    hasExplicitId: true,
    taskSummary: { total: 0, completed: 0, open: 0 },
    milestoneSummary: { total: 0, achieved: 0, upcoming: 0 },
    relatedNotePaths: [],
    ...overrides,
  };
}

function makeTask(overrides: Partial<TaskRecord> & { id: string }): TaskRecord {
  return {
    projectId: "pf-1111aaaa",
    title: overrides.id,
    description: "",
    status: "todo",
    priority: "medium",
    startDate: null,
    dueDate: null,
    completedDate: null,
    progress: 0,
    owner: "",
    dependencies: [],
    relatedNotes: [],
    lineIndex: 0,
    hasExplicitId: true,
    ...overrides,
  };
}

function makeMilestone(
  overrides: Partial<MilestoneRecord> & { id: string },
): MilestoneRecord {
  return {
    projectId: "pf-1111aaaa",
    title: overrides.id,
    status: "planned",
    plannedDate: null,
    actualDate: null,
    deliverables: [],
    relatedNotes: [],
    lineIndex: 0,
    hasExplicitId: true,
    ...overrides,
  };
}

describe("Kanban & Calendar Engine (Phase 4)", () => {
  it("parses and formats configurable Kanban columns while preventing duplicate status mappings", () => {
    const parsed = parseKanbanColumnSpec(
      "Backlog | todo\nDoing | in-progress | 2\nDuplicate Doing | in-progress\nInvalid | bogus\nShipped | done",
    );

    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({
      title: "Backlog",
      status: "todo",
      wipLimit: null,
    });
    expect(parsed[1]).toMatchObject({
      title: "Doing",
      status: "in-progress",
      wipLimit: 2,
    });
    expect(parsed[2]).toMatchObject({
      title: "Shipped",
      status: "done",
      wipLimit: null,
    });
    expect(formatKanbanColumnSpec(parsed)).toBe(
      "Backlog | todo\nDoing | in-progress | 2\nShipped | done",
    );
  });

  it("places each task in at most one Kanban column, flags WIP limits, and filters consistently", () => {
    const columns = parseKanbanColumnSpec(
      "To Do | todo\nIn Progress | in-progress | 1\nDone | done",
    );
    const tasks = [
      makeTask({
        id: "pft-1111aaaa",
        title: "T1",
        status: "in-progress",
        priority: "high",
      }),
      makeTask({
        id: "pft-2222bbbb",
        title: "T2",
        status: "in-progress",
        priority: "low",
      }),
      makeTask({
        id: "pft-3333cccc",
        title: "T3",
        status: "cancelled",
        priority: "medium",
      }),
      makeTask({
        id: "pft-4444dddd",
        title: "T4",
        status: "done",
        priority: "medium",
      }),
    ];

    const board = buildKanbanBoard(tasks, columns);
    const inProgCol = board.columns.find(
      (c) => c.config.status === "in-progress",
    )!;
    expect(inProgCol.tasks.map((t) => t.id)).toEqual([
      "pft-1111aaaa",
      "pft-2222bbbb",
    ]);
    expect(inProgCol.isOverWipLimit).toBe(true);
    expect(board.unmappedTasks.map((t) => t.id)).toEqual(["pft-3333cccc"]);

    // Verify priority filter behaves consistently
    const highOnly = buildKanbanBoard(tasks, columns, { priority: "high" });
    expect(highOnly.totalVisibleTasks).toBe(1);
    expect(
      highOnly.columns
        .find((c) => c.config.status === "in-progress")
        ?.tasks.map((t) => t.id),
    ).toEqual(["pft-1111aaaa"]);
  });

  it("produces consistent status transition payloads when moving Kanban cards", () => {
    expect(
      getKanbanTransitionUpdate(
        { status: "in-progress", progress: 40 },
        "done",
        "2027-02-15",
      ),
    ).toEqual({
      status: "done",
      progress: 100,
      completedDate: "2027-02-15",
    });

    expect(
      getKanbanTransitionUpdate(
        { status: "done", progress: 100 },
        "in-progress",
        "2027-02-15",
      ),
    ).toEqual({
      status: "in-progress",
      progress: 50,
      completedDate: null,
    });
  });

  it("collects Calendar events matching task deadlines, milestones, and project dates", () => {
    const project = makeProject();
    const tasks = [
      makeTask({
        id: "pft-1111aaaa",
        title: "API Ready",
        dueDate: "2027-02-10",
        status: "in-progress",
        priority: "high",
      }),
      makeTask({
        id: "pft-2222bbbb",
        title: "No Due Date",
        dueDate: null,
      }),
    ];
    const milestones = [
      makeMilestone({
        id: "pfm-1111aaaa",
        title: "Beta Cut",
        plannedDate: "2027-02-20",
      }),
    ];

    const events = collectCalendarEvents(
      [project],
      tasks,
      milestones,
      {},
      undefined,
      "2027-02-12",
    );

    expect(events.map((e) => [e.kind, e.date, e.title])).toEqual([
      ["project-start", "2027-02-01", "Alpha (Start)"],
      ["task-due", "2027-02-10", "API Ready"],
      ["milestone", "2027-02-20", "Beta Cut"],
      ["project-end", "2027-02-28", "Alpha (End)"],
    ]);
    expect(events[1]?.isOverdue).toBe(true);
  });

  it("builds Monthly and Weekly calendar grids accurately and clamps month navigation", () => {
    const events = [
      {
        id: "task:pf-1:pft-1",
        kind: "task-due" as const,
        date: "2027-02-10",
        title: "Deadline",
        projectId: "pf-1",
        projectName: "Alpha",
        status: "todo",
      },
    ];

    const monthGrid = buildCalendarGrid(
      "month",
      "2027-02-10",
      events,
      "monday",
      "2027-02-10",
    );
    expect(monthGrid.title).toBe("February 2027");
    expect(monthGrid.days.length % 7).toBe(0);
    expect(monthGrid.weekdayHeaders[0]).toBe("Mon");
    expect(monthGrid.totalEvents).toBe(1);
    const feb10 = monthGrid.days.find((d) => d.date === "2027-02-10")!;
    expect(feb10.isToday).toBe(true);
    expect(feb10.events).toHaveLength(1);

    const weekGrid = buildCalendarGrid(
      "week",
      "2027-02-10",
      events,
      "sunday",
      "2027-02-10",
    );
    expect(weekGrid.days).toHaveLength(7);
    expect(weekGrid.weekdayHeaders[0]).toBe("Sun");
    expect(weekGrid.totalEvents).toBe(1);

    // Month-end clamping (Jan 31 -> Feb 28 in non-leap year 2027)
    expect(navigateCalendarAnchor("month", "2027-01-31", 1)).toBe("2027-02-28");
    expect(navigateCalendarAnchor("week", "2027-02-10", -1)).toBe("2027-02-03");
  });

  it("shares a single source of truth: Kanban drag updates persist and immediately reflect in Calendar without duplicates", async () => {
    const obsidianApp = new ObsidianApp();
    const settings = createDefaultSettings();
    const eventBus = new EventBus();
    const fmRepo = new FrontmatterRepository(obsidianApp);
    const mdRepo = new MarkdownRepository(obsidianApp);
    const indexer = new ProjectIndexer(fmRepo, eventBus, () => settings);
    const projectService = new ProjectService(
      fmRepo,
      indexer,
      eventBus,
      () => settings,
    );
    const taskService = new TaskService(mdRepo, indexer, () => settings);
    const milestoneService = new MilestoneService(mdRepo, indexer);

    const project = await projectService.createProject({ name: "Unified Ops" });
    const created = await taskService.createTask(project.id, {
      title: "Ship Board",
      dueDate: "2027-03-15",
      status: "todo",
    });

    // Move task to "done" as Kanban drag-and-drop does
    await taskService.updateTask(
      project.id,
      created.id,
      getKanbanTransitionUpdate(created, "done", "2027-03-10"),
    );

    const allTasks = taskService.getAllTasks();
    const matching = allTasks.filter((t) => t.id === created.id);
    expect(matching).toHaveLength(1); // No duplicate records!

    const board = buildKanbanBoard(allTasks, DEFAULT_KANBAN_COLUMNS);
    expect(
      board.columns
        .find((c) => c.config.status === "done")
        ?.tasks.map((t) => t.id),
    ).toContain(created.id);

    const calEvents = collectCalendarEvents(
      projectService.getProjects(),
      allTasks,
      milestoneService.getAllMilestones(),
    );
    const calTask = calEvents.find((e) => e.taskId === created.id);
    expect(calTask?.date).toBe("2027-03-15");
    expect(calTask?.status).toBe("done");
  });
});
