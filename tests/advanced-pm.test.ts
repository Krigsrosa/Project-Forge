import { describe, expect, it } from "vitest";
import { App as ObsidianApp } from "obsidian";
import {
  buildWbsTree,
  computeBaselineSummary,
  computeProjectHealthReport,
  computeRiskScore,
  computeWorkloadSummary,
  getRiskSeverity,
} from "../src/core/AdvancedPmEngine";
import { AdvancedPmService } from "../src/core/AdvancedPmService";
import { EventBus } from "../src/core/EventBus";
import { computeGanttLayout } from "../src/core/GanttEngine";
import { MilestoneService } from "../src/core/MilestoneService";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { ProjectService } from "../src/core/ProjectService";
import { TaskService } from "../src/core/TaskService";
import { createDefaultSettings } from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import { MarkdownRepository } from "../src/storage/MarkdownRepository";

function setupEnv() {
  const app = new ObsidianApp();
  const settings = createDefaultSettings();
  const eventBus = new EventBus();
  const fmRepo = new FrontmatterRepository(app);
  const mdRepo = new MarkdownRepository(app);
  const indexer = new ProjectIndexer(fmRepo, eventBus, () => settings);
  const projectService = new ProjectService(
    fmRepo,
    indexer,
    eventBus,
    () => settings,
  );
  const taskService = new TaskService(mdRepo, indexer, () => settings);
  const milestoneService = new MilestoneService(mdRepo, indexer);
  const advancedPmService = new AdvancedPmService(
    fmRepo,
    mdRepo,
    indexer,
    () => settings,
  );

  return {
    app,
    settings,
    indexer,
    projectService,
    taskService,
    milestoneService,
    advancedPmService,
  };
}

describe("Phase 7: Advanced Project Management", () => {
  it("builds WBS hierarchy with rolled-up progress/effort and rejects parent cycles", async () => {
    const { projectService, taskService } = setupEnv();
    const project = await projectService.createProject({
      name: "WBS Project",
      startDate: "2027-01-01",
      endDate: "2027-06-01",
      templateId: "minimal",
    });

    const parent = await taskService.createTask(project.id, {
      title: "Phase 1 Design",
      startDate: "2027-01-05",
      dueDate: "2027-02-01",
      estimatedHours: 4,
      actualHours: 2,
      owner: "Alice",
    });

    const child1 = await taskService.createTask(project.id, {
      title: "Wireframes",
      parentTaskId: parent.id,
      status: "done",
      progress: 100,
      estimatedHours: 8,
      actualHours: 6,
      owner: "Bob",
    });

    const child2 = await taskService.createTask(project.id, {
      title: "Design tokens",
      parentTaskId: parent.id,
      status: "in-progress",
      progress: 50,
      estimatedHours: 10,
      actualHours: 4,
      owner: "Alice",
    });

    // Reject parent cycle (making parent a child of its own child)
    await expect(
      taskService.updateTask(project.id, parent.id, {
        parentTaskId: child1.id,
      }),
    ).rejects.toThrow(/cycle/i);

    const tasks = taskService.getTasksForProject(project.id);
    const { roots, flat } = buildWbsTree(tasks);
    expect(roots).toHaveLength(1);
    expect(flat.map((n) => n.wbsCode)).toEqual(["1", "1.1", "1.2"]);
    expect(roots[0]?.rolledUpProgress).toBe(75); // avg(100, 50)
    expect(roots[0]?.rolledUpEstimatedHours).toBe(22); // 4 + 8 + 10
    expect(roots[0]?.rolledUpActualHours).toBe(12); // 2 + 6 + 4
    expect(child2.parentTaskId).toBe(parent.id);

    const workload = computeWorkloadSummary(tasks, "2027-01-20");
    expect(workload.totalEstimatedHours).toBe(22);
    expect(workload.totalActualHours).toBe(12);
    expect(workload.byOwner.map((o) => o.owner)).toEqual(["Alice", "Bob"]);
  });

  it("captures baselines in Markdown, tracks schedule variance in Gantt, and logs change history", async () => {
    const { projectService, taskService, advancedPmService } = setupEnv();
    const project = await projectService.createProject({
      name: "Baseline Project",
      startDate: "2027-02-01",
      endDate: "2027-05-01",
    });

    const task = await taskService.createTask(project.id, {
      title: "Backend migration",
      startDate: "2027-02-10",
      dueDate: "2027-02-20",
    });

    const captured = await advancedPmService.captureProjectBaseline(
      project.id,
      "Initial Plan",
      "2027-02-01",
    );
    expect(captured).toBe(1);

    // Slip due date by 5 days
    await taskService.updateTask(project.id, task.id, {
      dueDate: "2027-02-25",
    });

    const updatedTasks = taskService.getTasksForProject(project.id);
    const baselineSummary = computeBaselineSummary(updatedTasks);
    expect(baselineSummary.baselinedTasks).toBe(1);
    expect(baselineSummary.slippedCount).toBe(1);
    expect(baselineSummary.maxSlipDays).toBe(5);

    const layout = computeGanttLayout(project, updatedTasks, [], {
      scale: "week",
      zoom: 1,
      groupBy: "none",
      todayIso: "2027-02-15",
    });
    const taskRow = layout.rows.find((r) => r.kind === "task")!;
    expect(taskRow.kind).toBe("task");
    if (taskRow.kind === "task") {
      expect(taskRow.baselineStartDate).toBe("2027-02-10");
      expect(taskRow.baselineEndDate).toBe("2027-02-20");
      expect(taskRow.baselineVarianceDays).toBe(5);
      expect(taskRow.baselineX).not.toBeNull();
      expect(taskRow.baselineWidth).not.toBeNull();
    }

    const changeLog = advancedPmService.getChangeLogForProject(project.id);
    expect(changeLog).toHaveLength(1);
    expect(changeLog[0]?.category).toBe("baseline");
  });

  it("persists Risk Register, Issues, Change Log, and Custom Fields without corrupting tasks", async () => {
    const { projectService, taskService, advancedPmService } = setupEnv();
    const project = await projectService.createProject({
      name: "Governance Project",
      startDate: "2027-01-01",
      endDate: "2027-06-01",
      templateId: "minimal",
    });

    await taskService.createTask(project.id, {
      title: "Core deliverable",
      dueDate: "2027-02-01", // overdue on 2027-03-01
    });

    const risk = await advancedPmService.createRisk(project.id, {
      description: "Vendor API deprecation",
      probability: "high",
      impact: "critical",
      mitigation: "Build adapter layer",
      owner: "Alex",
    });
    expect(risk.id).toMatch(/^pfr-/);
    expect(computeRiskScore(risk.probability, risk.impact)).toBe(12);
    expect(getRiskSeverity(12)).toBe("critical");

    const issue = await advancedPmService.createIssue(
      project.id,
      {
        title: "CI runner outage",
        severity: "critical",
        owner: "Sam",
      },
      "2027-02-20",
    );
    expect(issue.id).toMatch(/^pfi-/);

    const change = await advancedPmService.addChangeLogEntry(
      project.id,
      {
        category: "scope",
        summary: "Added audit logging",
        impact: "+8h",
        author: "Alex",
      },
      "2027-02-25",
    );
    expect(change.id).toMatch(/^pfc-/);

    // Risks & Issues checkboxes must NEVER be mistaken for project tasks!
    expect(taskService.getTasksForProject(project.id)).toHaveLength(1);

    // Custom YAML fields
    await advancedPmService.setCustomField(project.id, "budget", "50000");
    await advancedPmService.setCustomField(project.id, "sponsor", "VP Eng");
    await expect(
      advancedPmService.setCustomField(project.id, "status", "hack"),
    ).rejects.toThrow(/core/i);

    const updatedProj = projectService.getProjectById(project.id)!;
    expect(updatedProj.customProperties.budget).toBe(50000);
    expect(updatedProj.customProperties.sponsor).toBe("VP Eng");

    await advancedPmService.deleteCustomField(project.id, "sponsor");
    expect(
      projectService.getProjectById(project.id)?.customProperties.sponsor,
    ).toBeUndefined();

    // Multi-dimensional health reflects critical risk + critical issue + overdue task
    const health = computeProjectHealthReport(
      updatedProj,
      taskService.getTasksForProject(project.id),
      [],
      advancedPmService.getRisksForProject(project.id),
      advancedPmService.getIssuesForProject(project.id),
      "2027-03-01",
    );
    expect(health.level).toBe("critical");
    expect(health.dimensions.risks.level).toBe("critical");
    expect(health.dimensions.issues.level).toBe("critical");
    expect(health.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it("generates and exports all 5 Markdown reports cleanly into the vault", async () => {
    const {
      app,
      projectService,
      taskService,
      milestoneService,
      advancedPmService,
    } = setupEnv();
    const project = await projectService.createProject({
      name: "Apollo",
      startDate: "2027-01-01",
      endDate: "2027-04-01",
      owner: "Clara",
    });

    await taskService.createTask(project.id, {
      title: "Overdue item",
      dueDate: "2027-02-01",
      estimatedHours: 6,
    });
    await milestoneService.createMilestone(project.id, {
      title: "M1 Freeze",
      plannedDate: "2027-03-15",
      deliverables: ["Spec v1"],
    });
    await advancedPmService.createRisk(project.id, {
      description: "Data drift",
      probability: "medium",
      impact: "high",
      mitigation: "Schema validation",
    });

    for (const reportType of [
      "status",
      "milestones",
      "overdue",
      "risks",
      "completion",
    ] as const) {
      const { markdown } = advancedPmService.generateReportMarkdown(
        reportType,
        { projectId: project.id },
        "2027-03-01",
      );
      expect(markdown).toContain("# ");
      expect(markdown).toContain("Apollo");
    }

    const exportedPath = await advancedPmService.exportReportToVault(
      "status",
      { projectId: project.id, openAfterExport: false },
      "2027-03-01",
    );
    expect(exportedPath).toContain("Apollo - Status Report 2027-03-01.md");
    const createdFile = app.vault.getAbstractFileByPath(exportedPath);
    expect(createdFile).not.toBeNull();
  });
});
