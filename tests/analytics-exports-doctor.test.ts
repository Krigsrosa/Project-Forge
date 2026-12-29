import { describe, expect, it } from "vitest";
import {
  exportGanttToMermaid,
  exportProjectsToCsv,
  exportRisksToCsv,
  exportTasksToCsv,
  exportToIcs,
} from "../src/core/ExportEngine";
import { computeKanbanFlowMetrics } from "../src/core/KanbanFlowMetrics";
import { runVaultDoctorAudit } from "../src/core/VaultDoctorEngine";
import { createExtendedIntegrationAdapters } from "../src/integrations/ExtendedAdapters";
import type {
  MilestoneRecord,
  ProjectRecord,
  RiskRecord,
  TaskRecord,
} from "../src/models/types";

const PROJECT: ProjectRecord = {
  id: "pf-doc00001",
  filePath: "Projects/Alpha/Alpha.md",
  basename: "Alpha",
  folderPath: "Projects/Alpha",
  name: "Alpha Launch",
  description: "",
  category: "Product",
  status: "active",
  priority: "high",
  startDate: "2027-03-01",
  endDate: "2027-04-30",
  progress: null,
  progressMode: "auto",
  owner: "Alex",
  tags: ["launch"],
  budget: 15000,
  currency: "USD",
  customProperties: {},
  modifiedAt: 0,
  hasExplicitId: true,
  taskSummary: { total: 2, completed: 1, open: 1 },
  milestoneSummary: { total: 1, achieved: 0, upcoming: 1 },
  relatedNotePaths: [],
};

const TASKS: TaskRecord[] = [
  {
    id: "pft-11111111",
    projectId: PROJECT.id,
    title: "Build prototype",
    description: "Initial build",
    status: "done",
    priority: "high",
    startDate: "2027-03-01",
    startedDate: "2027-03-03",
    dueDate: "2027-03-10",
    completedDate: "2027-03-08",
    progress: 100,
    owner: "Alex",
    dependencies: [],
    relatedNotes: [],
    lineIndex: 5,
    hasExplicitId: true,
  },
  {
    id: "pft-22222222",
    projectId: PROJECT.id,
    title: "Field validation",
    description: "",
    status: "in-progress",
    priority: "medium",
    startDate: "2027-03-10",
    startedDate: "2027-03-10",
    dueDate: "2027-03-25",
    completedDate: null,
    progress: 40,
    owner: "Sam",
    dependencies: ["pft-99999999"],
    relatedNotes: ["Missing Note"],
    lineIndex: 6,
    hasExplicitId: true,
  },
];

describe("Wave 4: Flow Metrics, Exports, Vault Doctor & Extended Adapters", () => {
  it("computes Kanban Lead Time, Cycle Time, and Aging Cards (C.12)", () => {
    const metrics = computeKanbanFlowMetrics(TASKS, "2027-03-20", 7);
    expect(metrics.avgLeadTimeDays).toBe(7); // Mar 1 -> Mar 8
    expect(metrics.avgCycleTimeDays).toBe(5); // Mar 3 -> Mar 8
    expect(metrics.agingCards).toHaveLength(1);
    expect(metrics.agingCards[0]!.daysInProgress).toBe(10);
  });

  it("exports valid iCalendar (.ics), Mermaid Gantt, and CSV datasets (C.13)", () => {
    const milestones: MilestoneRecord[] = [
      {
        id: "pfm-11111111",
        projectId: PROJECT.id,
        title: "Go-Live",
        status: "planned",
        plannedDate: "2027-04-30",
        actualDate: null,
        deliverables: [],
        relatedNotes: [],
        lineIndex: 15,
        hasExplicitId: true,
      },
    ];
    const risks: RiskRecord[] = [
      {
        id: "pfr-11111111",
        projectId: PROJECT.id,
        description: "Supplier delay, critical",
        probability: "high",
        impact: "critical",
        mitigation: "Dual sourcing",
        owner: "Alex",
        status: "open",
        lineIndex: 20,
        hasExplicitId: true,
      },
    ];

    const ics = exportToIcs(
      "Project Forge",
      new Map([[PROJECT.id, PROJECT]]),
      TASKS,
      milestones,
    );
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("UID:pft-11111111@project-forge");
    expect(ics).toContain("UID:pfm-11111111@project-forge");

    const mermaid = exportGanttToMermaid(PROJECT, TASKS, milestones);
    expect(mermaid).toContain("```mermaid");
    expect(mermaid).toContain("gantt");
    expect(mermaid).toContain("Go-Live :milestone");

    const projCsv = exportProjectsToCsv([PROJECT]);
    expect(projCsv).toContain("Alpha Launch");
    expect(projCsv).toContain("15000");

    const taskCsv = exportTasksToCsv(TASKS);
    expect(taskCsv).toContain("Build prototype");

    const riskCsv = exportRisksToCsv(risks);
    expect(riskCsv).toContain('"Supplier delay, critical"');
  });

  it("audits duplicate project IDs, broken dependencies, and unresolved wikilinks (D.3)", () => {
    const issues = runVaultDoctorAudit({
      projects: [PROJECT],
      duplicateProjectIds: new Map([
        ["pf-dup00001", ["Projects/A.md", "Projects/B.md"]],
      ]),
      tasksByProjectId: new Map([[PROJECT.id, TASKS]]),
      milestonesByProjectId: new Map(),
      decisionsByProjectId: new Map(),
      resolveLinkExists: () => false,
    });

    expect(issues.some((i) => i.kind === "duplicate-project-id")).toBe(true);
    expect(
      issues.some((i) => i.kind === "broken-dependency" && i.autoFixable),
    ).toBe(true);
    expect(issues.some((i) => i.kind === "broken-wikilink")).toBe(true);
  });

  it("registers Jira, Linear, Trello, and CalDAV adapters with URL matching (D.5)", () => {
    const adapters = createExtendedIntegrationAdapters();
    expect(adapters.map((a) => a.id)).toEqual([
      "jira",
      "linear",
      "trello",
      "caldav",
    ]);
    const jira = adapters.find((a) => a.id === "jira")!;
    expect(jira.matchesUrl("https://team.atlassian.net/browse/ENG-42")).toBe(
      true,
    );
    expect(jira.parseReference("https://team.atlassian.net/browse/ENG-42")).toBe(
      "ENG-42",
    );
    const linear = adapters.find((a) => a.id === "linear")!;
    expect(
      linear.parseReference("https://linear.app/acme/issue/LIN-109/fix"),
    ).toBe("LIN-109");
  });
});
