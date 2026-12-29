import { describe, expect, it } from "vitest";
import {
  buildTimelineTicks,
  clampZoom,
  computeCriticalPath,
  computeDraggedDates,
  computeGanttLayout,
  computeResizedDates,
  resolveMilestoneDate,
  resolveTaskDateSpan,
} from "../src/core/GanttEngine";
import type {
  MilestoneRecord,
  ProjectRecord,
  TaskRecord,
} from "../src/models/types";
import { addIsoDays, diffIsoDays, getIsoWeekNumber } from "../src/utils/dates";

function makeProject(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id: "pf-1111aaaa",
    filePath: "Projects/Gantt.md",
    basename: "Gantt",
    folderPath: "Projects",
    name: "Gantt Project",
    description: "",
    category: "",
    status: "active",
    priority: "high",
    startDate: "2027-02-01",
    endDate: "2027-03-15",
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

describe("GanttEngine & date calendar math (Phase 3)", () => {
  it("performs exact UTC calendar arithmetic across leap years and month boundaries", () => {
    expect(diffIsoDays("2024-02-28", "2024-03-01")).toBe(2); // leap year
    expect(diffIsoDays("2027-02-28", "2027-03-01")).toBe(1); // non-leap year
    expect(addIsoDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addIsoDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(getIsoWeekNumber("2027-01-04")).toBe(1);
  });

  it("resolves task spans and milestone dates accurately", () => {
    expect(
      resolveTaskDateSpan({ startDate: "2027-02-01", dueDate: "2027-02-05" }),
    ).toEqual({
      startDate: "2027-02-01",
      endDate: "2027-02-05",
      durationDays: 5,
    });
    expect(
      resolveTaskDateSpan({ startDate: null, dueDate: "2027-02-10" }),
    ).toEqual({
      startDate: "2027-02-10",
      endDate: "2027-02-10",
      durationDays: 1,
    });
    expect(resolveTaskDateSpan({ startDate: null, dueDate: null })).toBeNull();

    expect(
      resolveMilestoneDate({
        plannedDate: "2027-03-01",
        actualDate: "2027-03-03",
      }),
    ).toBe("2027-03-01");
    expect(
      resolveMilestoneDate({ plannedDate: null, actualDate: "2027-03-03" }),
    ).toBe("2027-03-03");
    expect(
      resolveMilestoneDate({ plannedDate: null, actualDate: null }),
    ).toBeNull();
  });

  it("shifts dates cleanly on drag and clamps resize to preserve valid start <= due", () => {
    expect(computeDraggedDates("2027-02-01", "2027-02-05", 3)).toEqual({
      startDate: "2027-02-04",
      dueDate: "2027-02-08",
    });
    expect(computeDraggedDates("2027-02-01", "2027-02-05", -2)).toEqual({
      startDate: "2027-01-30",
      dueDate: "2027-02-03",
    });

    // Resize end forward and clamp when dragged past start
    expect(computeResizedDates("2027-02-05", "2027-02-10", "end", 4)).toEqual({
      startDate: "2027-02-05",
      dueDate: "2027-02-14",
    });
    expect(computeResizedDates("2027-02-05", "2027-02-10", "end", -20)).toEqual(
      {
        startDate: "2027-02-05",
        dueDate: "2027-02-05",
      },
    );

    // Resize start earlier and clamp when dragged past end
    expect(
      computeResizedDates("2027-02-05", "2027-02-10", "start", -3),
    ).toEqual({
      startDate: "2027-02-02",
      dueDate: "2027-02-10",
    });
    expect(
      computeResizedDates("2027-02-05", "2027-02-10", "start", 30),
    ).toEqual({
      startDate: "2027-02-10",
      dueDate: "2027-02-10",
    });

    // Rejects invalid dates
    expect(() => computeDraggedDates("2027-02-30", "2027-03-01", 1)).toThrow();
    expect(() =>
      computeResizedDates("invalid", "2027-03-01", "end", 1),
    ).toThrow();
  });

  it("computes layout for daily, weekly, and monthly scales with grouping, milestones, dependencies, and conflict detection", () => {
    const project = makeProject();
    const tasks = [
      makeTask({
        id: "pft-1111aaaa",
        title: "Design",
        status: "done",
        startDate: "2027-02-01",
        dueDate: "2027-02-10",
        progress: 100,
      }),
      makeTask({
        id: "pft-2222bbbb",
        title: "Implement",
        status: "in-progress",
        startDate: "2027-02-08", // overlaps Design -> schedule conflict!
        dueDate: "2027-02-20",
        progress: 40,
        dependencies: ["pft-1111aaaa"],
      }),
      makeTask({
        id: "pft-3333cccc",
        title: "Unscheduled backlog item",
        status: "todo",
      }),
    ];
    const milestones = [
      makeMilestone({
        id: "pfm-1111aaaa",
        title: "Beta Freeze",
        plannedDate: "2027-02-25",
      }),
      makeMilestone({
        id: "pfm-2222bbbb",
        title: "TBD Milestone",
      }),
    ];

    const layout = computeGanttLayout(project, tasks, milestones, {
      scale: "day",
      zoom: 1,
      groupBy: "status",
      todayIso: "2027-02-12",
    });

    expect(layout.projectSpan).not.toBeNull();
    expect(layout.todayX).not.toBeNull();
    expect(layout.unscheduledTasks.map((t) => t.id)).toEqual(["pft-3333cccc"]);
    expect(layout.unscheduledMilestones.map((m) => m.id)).toEqual([
      "pfm-2222bbbb",
    ]);

    const taskRows = layout.rows.filter((r) => r.kind === "task");
    const groupRows = layout.rows.filter((r) => r.kind === "group");
    const milestoneRows = layout.rows.filter((r) => r.kind === "milestone");

    expect(taskRows).toHaveLength(2);
    expect(groupRows.length).toBeGreaterThanOrEqual(3); // 2 status groups + Milestones
    expect(milestoneRows).toHaveLength(1);

    expect(layout.dependencies).toHaveLength(1);
    expect(layout.dependencies[0]?.isConflict).toBe(true);
    expect(layout.dependencies[0]?.svgPath).toContain("M ");

    // Weekly and Monthly ticks cover full span without gaps
    const weekTicks = buildTimelineTicks("2027-02-01", 40, "week", 16);
    const monthTicks = buildTimelineTicks("2027-01-15", 90, "month", 6);
    expect(weekTicks.reduce((s, t) => s + t.width, 0)).toBe(40 * 16);
    expect(monthTicks.reduce((s, t) => s + t.width, 0)).toBe(90 * 6);
    expect(clampZoom(10)).toBe(2.5);
    expect(clampZoom(0.1)).toBe(0.5);
  });

  it("identifies zero-slack Critical Path tasks and guards against cycles", () => {
    // Long chain: A (5d) -> B (10d) = 15d (critical)
    // Parallel short branch: C (3d) (non-critical, slack = 12d)
    const tasks = [
      makeTask({
        id: "pft-a1111111",
        startDate: "2027-02-01",
        dueDate: "2027-02-05",
      }),
      makeTask({
        id: "pft-b2222222",
        startDate: "2027-02-06",
        dueDate: "2027-02-15",
        dependencies: ["pft-a1111111"],
      }),
      makeTask({
        id: "pft-c3333333",
        startDate: "2027-02-01",
        dueDate: "2027-02-03",
      }),
    ];

    const cp = computeCriticalPath(tasks);
    expect(cp.hasCycle).toBe(false);
    expect(cp.projectDurationDays).toBe(15);
    expect(cp.criticalTaskIds.has("pft-a1111111")).toBe(true);
    expect(cp.criticalTaskIds.has("pft-b2222222")).toBe(true);
    expect(cp.criticalTaskIds.has("pft-c3333333")).toBe(false);

    // Cyclic graph handled defensively
    const cyclic = [
      makeTask({
        id: "pft-x1111111",
        startDate: "2027-02-01",
        dueDate: "2027-02-05",
        dependencies: ["pft-y2222222"],
      }),
      makeTask({
        id: "pft-y2222222",
        startDate: "2027-02-06",
        dueDate: "2027-02-10",
        dependencies: ["pft-x1111111"],
      }),
    ];
    expect(computeCriticalPath(cyclic).hasCycle).toBe(true);
  });

  it("maintains fast layout performance on larger project plans (250 tasks)", () => {
    const project = makeProject({
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
    const tasks: TaskRecord[] = [];
    for (let i = 0; i < 250; i++) {
      const start = addIsoDays("2027-01-01", i);
      const due = addIsoDays(start, 4);
      tasks.push(
        makeTask({
          id: `pft-t${String(i).padStart(7, "0")}`,
          title: `Task ${i}`,
          startDate: start,
          dueDate: due,
          dependencies: i > 0 ? [`pft-t${String(i - 1).padStart(7, "0")}`] : [],
        }),
      );
    }

    const startTime = performance.now();
    const layout = computeGanttLayout(project, tasks, [], {
      scale: "week",
      zoom: 1,
      todayIso: "2027-06-01",
    });
    const elapsedMs = performance.now() - startTime;

    expect(layout.rows.filter((r) => r.kind === "task")).toHaveLength(250);
    expect(layout.dependencies).toHaveLength(249);
    expect(elapsedMs).toBeLessThan(250);
  });
});
