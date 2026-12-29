import { describe, expect, it } from "vitest";
import {
  buildPortfolioProjectMetrics,
  buildPortfolioSummary,
  buildPortfolioTimelineLayout,
  collectOverdueTasks,
  collectPortfolioFacets,
  collectUpcomingMilestones,
  filterAndSortPortfolioMetrics,
  getNextWorkflowStatuses,
  groupPortfolioMetrics,
  resolveStatusPhase,
  searchPortfolio,
} from "../src/core/PortfolioEngine";
import type {
  DecisionRecord,
  MilestoneRecord,
  ProjectRecord,
  StatusWorkflowStep,
  TaskRecord,
} from "../src/models/types";
import {
  buildDefaultStatusWorkflow,
  formatStatusWorkflowSpec,
  parseStatusWorkflowSpec,
} from "../src/settings/defaults";

function makeProject(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id: overrides.id ?? "pf-proj0001",
    filePath: overrides.filePath ?? "Projects/Alpha.md",
    basename: overrides.basename ?? "Alpha",
    folderPath: overrides.folderPath ?? "Projects",
    name: overrides.name ?? "Alpha",
    description: overrides.description ?? "Core platform upgrade",
    category: overrides.category ?? "Platform",
    status: overrides.status ?? "active",
    priority: overrides.priority ?? "high",
    startDate:
      overrides.startDate !== undefined ? overrides.startDate : "2027-01-01",
    endDate: overrides.endDate !== undefined ? overrides.endDate : "2027-06-30",
    progress: overrides.progress !== undefined ? overrides.progress : null,
    progressMode:
      overrides.progress !== undefined && overrides.progress !== null
        ? "manual"
        : "auto",
    owner: overrides.owner ?? "Alice",
    tags: overrides.tags ?? ["core", "q1"],
    customProperties: overrides.customProperties ?? {},
    modifiedAt: overrides.modifiedAt ?? 1000,
    hasExplicitId: true,
    taskSummary: { total: 0, completed: 0, open: 0 },
    milestoneSummary: { total: 0, achieved: 0, upcoming: 0 },
    relatedNotePaths: [],
  };
}

function makeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: overrides.id ?? "pft-task0001",
    projectId: overrides.projectId ?? "pf-proj0001",
    title: overrides.title ?? "Implement API",
    description: overrides.description ?? "",
    status: overrides.status ?? "in-progress",
    priority: overrides.priority ?? "medium",
    startDate:
      overrides.startDate !== undefined ? overrides.startDate : "2027-02-01",
    dueDate: overrides.dueDate !== undefined ? overrides.dueDate : "2027-03-15",
    completedDate: overrides.completedDate ?? null,
    progress: overrides.progress ?? 50,
    owner: overrides.owner ?? "Alice",
    dependencies: overrides.dependencies ?? [],
    relatedNotes: overrides.relatedNotes ?? [],
    lineIndex: overrides.lineIndex ?? 10,
    hasExplicitId: true,
  };
}

function makeMilestone(
  overrides: Partial<MilestoneRecord> = {},
): MilestoneRecord {
  return {
    id: overrides.id ?? "pfm-ms0001",
    projectId: overrides.projectId ?? "pf-proj0001",
    title: overrides.title ?? "Beta Launch",
    status: overrides.status ?? "planned",
    plannedDate:
      overrides.plannedDate !== undefined
        ? overrides.plannedDate
        : "2027-03-20",
    actualDate: overrides.actualDate ?? null,
    deliverables: overrides.deliverables ?? ["Release notes"],
    relatedNotes: overrides.relatedNotes ?? [],
    lineIndex: overrides.lineIndex ?? 20,
    hasExplicitId: true,
  };
}

const DEFAULT_WORKFLOW: StatusWorkflowStep[] = buildDefaultStatusWorkflow([
  "planned",
  "active",
  "on-hold",
  "completed",
  "archived",
]);

describe("PortfolioEngine", () => {
  it("resolves custom status workflows and transitions cleanly", () => {
    const customStatuses = ["Discovery", "Build", "Paused", "Shipped"];
    const workflow = parseStatusWorkflowSpec(
      [
        "Discovery | planned | Build",
        "Build | active | Paused, Shipped",
        "Paused | paused | Build",
        "Shipped | completed",
      ].join("\n"),
      customStatuses,
    );

    expect(resolveStatusPhase("Discovery", workflow)).toBe("planned");
    expect(resolveStatusPhase("Build", workflow)).toBe("active");
    expect(resolveStatusPhase("Paused", workflow)).toBe("paused");
    expect(resolveStatusPhase("Shipped", workflow)).toBe("completed");
    expect(getNextWorkflowStatuses("Build", workflow)).toEqual([
      "Paused",
      "Shipped",
    ]);
    expect(formatStatusWorkflowSpec(workflow)).toContain(
      "Build | active | Paused, Shipped",
    );
  });

  it("calculates derived portfolio KPIs, health, progress comparison, and breakdowns accurately", () => {
    const todayIso = "2027-03-10";
    const alpha = makeProject({
      id: "pf-alpha001",
      name: "Alpha",
      category: "Platform",
      status: "active",
      priority: "high",
      startDate: "2027-01-01",
      endDate: "2027-06-30",
      owner: "Alice",
      tags: ["core", "q1"],
    });
    const beta = makeProject({
      id: "pf-beta0002",
      name: "Beta",
      category: "Research",
      status: "planned",
      priority: "medium",
      startDate: "2027-04-01",
      endDate: "2027-08-01",
      progress: 40, // Manual override
      owner: "Bob",
      tags: ["ai"],
    });
    const gamma = makeProject({
      id: "pf-gamma003",
      name: "Gamma",
      category: "",
      status: "completed",
      priority: "low",
      startDate: "2026-10-01",
      endDate: "2027-02-01",
      progress: 100,
      owner: "Alice",
      tags: ["q1"],
    });

    const tasksByProject = new Map<string, TaskRecord[]>([
      [
        alpha.id,
        [
          makeTask({
            id: "pft-a100001",
            projectId: alpha.id,
            title: "Done task",
            status: "done",
            progress: 100,
            dueDate: "2027-02-15",
          }),
          makeTask({
            id: "pft-a200002",
            projectId: alpha.id,
            title: "Overdue task",
            status: "in-progress",
            priority: "critical",
            progress: 20,
            dueDate: "2027-03-01", // 9 days overdue
          }),
        ],
      ],
      [beta.id, []],
      [gamma.id, []],
    ]);

    const milestonesByProject = new Map<string, MilestoneRecord[]>([
      [
        alpha.id,
        [
          makeMilestone({
            id: "pfm-a100001",
            projectId: alpha.id,
            title: "M1 Soon",
            status: "planned",
            plannedDate: "2027-03-25", // 15 days out
          }),
          makeMilestone({
            id: "pfm-a200002",
            projectId: alpha.id,
            title: "M0 Late",
            status: "in-progress",
            plannedDate: "2027-03-05", // 5 days past due
          }),
        ],
      ],
      [
        beta.id,
        [
          makeMilestone({
            id: "pfm-b100001",
            projectId: beta.id,
            title: "Far milestone",
            status: "planned",
            plannedDate: "2027-07-15", // outside 30d window
          }),
        ],
      ],
    ]);

    const metrics = buildPortfolioProjectMetrics(
      [alpha, beta, gamma],
      tasksByProject,
      milestonesByProject,
      DEFAULT_WORKFLOW,
      todayIso,
      30,
    );

    const alphaMetrics = metrics.find((m) => m.project.id === alpha.id)!;
    const betaMetrics = metrics.find((m) => m.project.id === beta.id)!;
    const gammaMetrics = metrics.find((m) => m.project.id === gamma.id)!;

    // Alpha auto progress: avg(100, 20) = 60, has overdue task -> at-risk
    expect(alphaMetrics.effectiveProgress).toBe(60);
    expect(alphaMetrics.health).toBe("at-risk");
    expect(alphaMetrics.isAtRisk).toBe(true);
    expect(alphaMetrics.upcomingMilestoneCount).toBe(1);
    expect(alphaMetrics.pastDueMilestoneCount).toBe(1);

    // Beta uses manual override 40%, starts in future -> on-track
    expect(betaMetrics.effectiveProgress).toBe(40);
    expect(betaMetrics.health).toBe("on-track");
    expect(betaMetrics.scheduleElapsedPercent).toBe(0);

    // Gamma is completed
    expect(gammaMetrics.health).toBe("completed");
    expect(gammaMetrics.isAtRisk).toBe(false);

    // Portfolio summary
    const summary = buildPortfolioSummary(metrics, DEFAULT_WORKFLOW);
    expect(summary.totalProjects).toBe(3);
    expect(summary.byPhase.active).toBe(1);
    expect(summary.byPhase.planned).toBe(1);
    expect(summary.byPhase.completed).toBe(1);
    expect(summary.averageProgress).toBe(Math.round((60 + 40 + 100) / 3));
    expect(summary.overdueTasks).toBe(1);
    expect(summary.upcomingMilestones).toBe(1);
    expect(summary.pastDueMilestones).toBe(1);
    expect(summary.atRiskProjects).toBe(1);

    // Overdue tasks & upcoming milestones collectors
    const overdue = collectOverdueTasks(metrics, tasksByProject, todayIso);
    expect(overdue).toHaveLength(1);
    expect(overdue[0]?.daysOverdue).toBe(9);
    expect(overdue[0]?.projectName).toBe("Alpha");

    const upcoming = collectUpcomingMilestones(
      metrics,
      milestonesByProject,
      todayIso,
      30,
      true,
    );
    expect(upcoming).toHaveLength(2);
    expect(upcoming[0]?.milestone.title).toBe("M0 Late");
    expect(upcoming[0]?.isPastDue).toBe(true);
    expect(upcoming[1]?.milestone.title).toBe("M1 Soon");
    expect(upcoming[1]?.daysUntil).toBe(15);
  });

  it("filters consistently, groups cleanly, and supports portfolio-wide search", () => {
    const todayIso = "2027-03-10";
    const p1 = makeProject({
      id: "pf-p100001",
      name: "Phoenix",
      category: "Product",
      status: "active",
      priority: "critical",
      owner: "Clara",
      tags: ["web", "q1"],
    });
    const p2 = makeProject({
      id: "pf-p200002",
      name: "Orion",
      category: "Operations",
      status: "planned",
      priority: "low",
      owner: "Diego",
      tags: ["infra"],
    });

    const tasks = [
      makeTask({
        id: "pft-1000001",
        projectId: p1.id,
        title: "Migrate OAuth gateway",
      }),
    ];
    const milestones = [
      makeMilestone({
        id: "pfm-1000001",
        projectId: p2.id,
        title: "OAuth readiness review",
      }),
    ];
    const decisions: DecisionRecord[] = [
      {
        id: "pfd-1000001",
        projectId: p1.id,
        title: "Adopt OAuth PKCE",
        date: "2027-03-01",
        context: "Security hardening",
        relatedNotes: [],
        relatedTasks: ["pft-1000001"],
        attachments: [],
        lineIndex: 5,
        hasExplicitId: true,
      },
    ];

    const tasksByProject = new Map([[p1.id, tasks]]);
    const milestonesByProject = new Map([[p2.id, milestones]]);

    const metrics = buildPortfolioProjectMetrics(
      [p1, p2],
      tasksByProject,
      milestonesByProject,
      DEFAULT_WORKFLOW,
      todayIso,
    );

    const byCategory = filterAndSortPortfolioMetrics(
      metrics,
      { category: "Product" },
      { field: "name", direction: "asc" },
    );
    expect(byCategory.map((m) => m.project.id)).toEqual([p1.id]);

    const byTag = filterAndSortPortfolioMetrics(
      metrics,
      { tag: "infra" },
      { field: "name", direction: "asc" },
    );
    expect(byTag.map((m) => m.project.id)).toEqual([p2.id]);

    const grouped = groupPortfolioMetrics(metrics, "category");
    expect(grouped.map((g) => g.label)).toEqual(["Operations", "Product"]);

    const facets = collectPortfolioFacets([p1, p2], {
      availableStatuses: ["planned", "active"],
      availablePriorities: ["low", "critical"],
      availableCategories: ["Research"],
    });
    expect(facets.categories).toEqual(["Research", "Product", "Operations"]);
    expect(facets.tags).toEqual(["infra", "q1", "web"]);

    const searchRes = searchPortfolio(
      "OAuth",
      [p1, p2],
      tasks,
      milestones,
      decisions,
    );
    expect(searchRes.tasks).toHaveLength(1);
    expect(searchRes.milestones).toHaveLength(1);
    expect(searchRes.decisions).toHaveLength(1);
  });

  it("builds Portfolio Timeline / Gantt layout with explicit, inferred, and unscheduled projects", () => {
    const todayIso = "2027-03-10";
    const explicitProj = makeProject({
      id: "pf-exp0001",
      name: "Explicit Dates",
      category: "Product",
      startDate: "2027-02-01",
      endDate: "2027-05-01",
    });
    const inferredProj = makeProject({
      id: "pf-inf0002",
      name: "Inferred From Tasks",
      category: "Product",
      startDate: null,
      endDate: null,
    });
    const unscheduledProj = makeProject({
      id: "pf-uns0003",
      name: "No Dates Yet",
      category: "Research",
      startDate: null,
      endDate: null,
    });

    const tasksByProject = new Map<string, TaskRecord[]>([
      [
        inferredProj.id,
        [
          makeTask({
            id: "pft-inf0001",
            projectId: inferredProj.id,
            startDate: "2027-03-01",
            dueDate: "2027-04-15",
          }),
        ],
      ],
    ]);
    const milestonesByProject = new Map<string, MilestoneRecord[]>([
      [
        explicitProj.id,
        [
          makeMilestone({
            id: "pfm-exp0001",
            projectId: explicitProj.id,
            title: "Release",
            plannedDate: "2027-04-20",
          }),
        ],
      ],
    ]);

    const metrics = buildPortfolioProjectMetrics(
      [explicitProj, inferredProj, unscheduledProj],
      tasksByProject,
      milestonesByProject,
      DEFAULT_WORKFLOW,
      todayIso,
    );

    const layout = buildPortfolioTimelineLayout(metrics, milestonesByProject, {
      scale: "quarter",
      zoom: 1,
      groupBy: "category",
      todayIso,
    });

    expect(layout.ticks.length).toBeGreaterThan(0);
    expect(layout.ticks[0]?.label).toMatch(/^Q[1-4] \d{4}$/);
    expect(layout.todayX).not.toBeNull();
    expect(layout.unscheduledProjects.map((u) => u.project.id)).toEqual([
      unscheduledProj.id,
    ]);

    const projectRows = layout.rows.filter((r) => r.kind === "project");
    expect(projectRows).toHaveLength(2);
    const expRow = projectRows.find(
      (r) => r.metrics.project.id === explicitProj.id,
    )!;
    const infRow = projectRows.find(
      (r) => r.metrics.project.id === inferredProj.id,
    )!;
    expect(expRow.milestonePins).toHaveLength(1);
    expect(infRow.metrics.dateSource).toBe("inferred");
    expect(infRow.startDate).toBe("2027-03-01");
    expect(infRow.endDate).toBe("2027-04-15");
  });
});
