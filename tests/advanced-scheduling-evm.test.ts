import { describe, expect, it } from "vitest";
import {
  computeBudgetAndEvmSummary,
  computeResourceCapacityHeatmap,
} from "../src/core/AdvancedPmEngine";
import {
  computeNextOccurrence,
  parseRecurrenceRule,
} from "../src/core/RecurrenceEngine";
import {
  computeCascadeSchedule,
  formatDependencySpec,
  parseDependencySpec,
} from "../src/core/SchedulingEngine";
import { renderTemplateBody } from "../src/core/templates";
import { formatTimerClock } from "../src/core/TimerService";
import {
  addWorkingDays,
  diffWorkingDays,
  isWorkingDay,
  snapToWorkingDay,
} from "../src/utils/dates";
import type { ProjectRecord, TaskRecord } from "../src/models/types";

describe("Wave 3: Templates, Working Days, Cascade, Recurrence, Heatmap & EVM", () => {
  it("renders relative dates and symbolic IDs in project templates (B.6)", () => {
    const body = [
      "- [ ] Kickoff [id:: {{id:kickoff}}] [start:: {{start+0d}}] [due:: {{start+7d}}]",
      "- [ ] Build [id:: {{id:build}}] [depends:: {{id:kickoff}}] [due:: {{end-3d}}]",
    ].join("\n");

    const rendered = renderTemplateBody(body, {
      project_name: "Release 2.0",
      description: "",
      status: "planned",
      priority: "high",
      start_date: "2027-03-01",
      end_date: "2027-03-31",
      owner: "Alex",
    });

    expect(rendered).toContain("[start:: 2027-03-01]");
    expect(rendered).toContain("[due:: 2027-03-08]");
    expect(rendered).toContain("[due:: 2027-03-28]");
    // Both kickoff references resolved to the same generated pft-* ID
    const idMatch = /\[id:: (pft-[a-z0-9]+)\]/.exec(rendered);
    expect(idMatch?.[1]).toBeDefined();
    expect(rendered).toContain(`[depends:: ${idMatch![1]}]`);
  });

  it("handles working-day calendar math, FS/SS/FF dependency specs, and cascade scheduling (B.7)", () => {
    const cal = { workingDays: [1, 2, 3, 4, 5], holidays: ["2027-03-08"] };
    // 2027-03-06 is Saturday, 2027-03-07 Sunday, 2027-03-08 Holiday -> snaps to Tuesday 2027-03-09
    expect(isWorkingDay("2027-03-06", cal)).toBe(false);
    expect(isWorkingDay("2027-03-08", cal)).toBe(false);
    expect(snapToWorkingDay("2027-03-06", cal)).toBe("2027-03-09");
    expect(addWorkingDays("2027-03-05", 1, cal)).toBe("2027-03-09");
    expect(diffWorkingDays("2027-03-05", "2027-03-09", cal)).toBe(1);

    const spec = parseDependencySpec("pft-aaaa1111:SS+2d");
    expect(spec).toEqual({ taskId: "pft-aaaa1111", type: "SS", lagDays: 2 });
    expect(formatDependencySpec(spec!)).toBe("pft-aaaa1111:SS+2d");

    const tasks: TaskRecord[] = [
      {
        id: "pft-aaaa1111",
        projectId: "pf-1",
        title: "Design",
        description: "",
        status: "in-progress",
        priority: "high",
        startDate: "2027-03-01",
        dueDate: "2027-03-05",
        completedDate: null,
        progress: 20,
        owner: "Alex",
        dependencies: [],
        relatedNotes: [],
        lineIndex: 1,
        hasExplicitId: true,
      },
      {
        id: "pft-bbbb2222",
        projectId: "pf-1",
        title: "Implement",
        description: "",
        status: "todo",
        priority: "high",
        startDate: "2027-03-08",
        dueDate: "2027-03-10",
        completedDate: null,
        progress: 0,
        owner: "Alex",
        dependencies: ["pft-aaaa1111"],
        relatedNotes: [],
        lineIndex: 2,
        hasExplicitId: true,
      },
    ];

    // Delay Design to 2027-03-10 -> Implement must cascade forward
    const shifts = computeCascadeSchedule(
      tasks,
      "pft-aaaa1111",
      "2027-03-05",
      "2027-03-10",
      { workingDays: [1, 2, 3, 4, 5], holidays: [] },
      true,
    );
    expect(shifts).toHaveLength(1);
    expect(shifts[0]!.taskId).toBe("pft-bbbb2222");
    expect(shifts[0]!.newStartDate).toBe("2027-03-11");
  });

  it("parses recurrence rules and computes next occurrences (B.8)", () => {
    const rule = parseRecurrenceRule("every 2 weeks");
    expect(rule).toEqual({ interval: 2, unit: "week", raw: "every 2 weeks" });
    expect(computeNextOccurrence("2027-03-01", rule!)).toBe("2027-03-15");

    const monthly = parseRecurrenceRule("monthly");
    expect(computeNextOccurrence("2027-01-31", monthly!)).toBe("2027-02-28");

    expect(formatTimerClock(125)).toBe("02:05");
  });

  it("computes cross-project Resource Capacity Heatmap (B.10) and Budget/EVM metrics (B.11)", () => {
    const project = {
      id: "pf-evm00001",
      name: "Plant Upgrade",
      budget: 10000,
      currency: "USD",
    } as unknown as ProjectRecord;

    const tasks: TaskRecord[] = [
      {
        id: "pft-11111111",
        projectId: project.id,
        title: "Engineering",
        description: "",
        status: "in-progress",
        priority: "high",
        startDate: "2027-03-01",
        dueDate: "2027-03-05",
        completedDate: null,
        progress: 50,
        owner: "Alex",
        estimatedHours: 48,
        actualHours: 24,
        cost: 4000,
        actualCost: 2500,
        dependencies: [],
        relatedNotes: [],
        lineIndex: 1,
        hasExplicitId: true,
      },
    ];

    const heatmap = computeResourceCapacityHeatmap(
      [project],
      new Map([[project.id, tasks]]),
      "2027-03-01",
      4,
      40,
    );
    expect(heatmap.rows).toHaveLength(1);
    expect(heatmap.rows[0]!.overloadedWeeks).toBe(1);
    expect(heatmap.rows[0]!.cells[0]!.level).toBe("overload");

    const evm = computeBudgetAndEvmSummary(project, tasks, "2027-03-05");
    expect(evm.plannedBudget).toBe(10000);
    expect(evm.earnedValue).toBe(2000);
    expect(evm.actualCost).toBe(2500);
    expect(evm.cpi).toBe(0.8);
    expect(evm.spi).toBe(0.5);
  });
});
