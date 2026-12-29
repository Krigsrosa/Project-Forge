import { describe, expect, it } from "vitest";
import {
  computeProjectProgressSummary,
  deleteMilestoneFromMarkdown,
  deleteTaskFromMarkdown,
  filterAndSortMilestones,
  filterAndSortTasks,
  groupTasks,
  isTaskOverdue,
  parseMilestonesFromMarkdown,
  parseTasksFromMarkdown,
  serializeMilestoneLine,
  serializeTaskLine,
  upsertMilestoneInMarkdown,
  upsertTaskInMarkdown,
  wouldCreateDependencyCycle,
} from "../src/core/TaskMilestoneParser";

describe("TaskMilestoneParser", () => {
  it("parses both structured Project Forge tasks and plain Markdown tasks while ignoring code blocks and milestones", () => {
    const markdown = `---
type: project
project_forge_id: "pf-1111aaaa"
---

# Example Project

## Tasks

- [ ] Build API [id:: pft-aaaa1111] [status:: in-progress] [priority:: high] [start:: 2027-02-01] [due:: 2027-02-15] [progress:: 50] [owner:: Alex] [depends:: pft-bbbb2222] [desc:: Core REST endpoints] [[API Spec]]
- [x] Setup database [id:: pft-bbbb2222] [priority:: medium] [completed:: 2027-01-25]
- [ ] Hand-written task without explicit ID [[Notes/Ideas]]

\`\`\`markdown
- [ ] Fake task inside fenced block
\`\`\`

## Milestones

- [ ] Beta Launch [id:: pfm-cccc3333] [status:: in-progress] [planned:: 2027-03-01] [deliverables:: Web app; API docs] [[Release Plan]]
- [x] Kickoff [planned:: 2027-01-10] [actual:: 2027-01-10]
`;

    const tasks = parseTasksFromMarkdown("pf-1111aaaa", markdown);
    expect(tasks).toHaveLength(3);

    expect(tasks[0]).toMatchObject({
      id: "pft-aaaa1111",
      hasExplicitId: true,
      title: "Build API",
      status: "in-progress",
      priority: "high",
      startDate: "2027-02-01",
      dueDate: "2027-02-15",
      progress: 50,
      owner: "Alex",
      dependencies: ["pft-bbbb2222"],
      description: "Core REST endpoints",
      relatedNotes: ["API Spec"],
    });

    expect(tasks[1]).toMatchObject({
      id: "pft-bbbb2222",
      status: "done",
      progress: 100,
      completedDate: "2027-01-25",
    });

    expect(tasks[2]?.hasExplicitId).toBe(false);
    expect(tasks[2]?.id).toMatch(/^pft-[a-z0-9]{8}$/);
    expect(tasks[2]?.relatedNotes).toEqual(["Notes/Ideas"]);

    const milestones = parseMilestonesFromMarkdown("pf-1111aaaa", markdown);
    expect(milestones).toHaveLength(2);
    expect(milestones[0]).toMatchObject({
      id: "pfm-cccc3333",
      hasExplicitId: true,
      title: "Beta Launch",
      status: "in-progress",
      plannedDate: "2027-03-01",
      actualDate: null,
      deliverables: ["Web app", "API docs"],
      relatedNotes: ["Release Plan"],
    });
    expect(milestones[1]).toMatchObject({
      title: "Kickoff",
      status: "achieved",
      plannedDate: "2027-01-10",
      actualDate: "2027-01-10",
    });
  });

  it("round-trips serialized tasks and milestones losslessly", () => {
    const taskLine = serializeTaskLine({
      id: "pft-1234abcd",
      projectId: "pf-1111aaaa",
      title: "Ship v1",
      description: "Final release",
      status: "in-progress",
      priority: "critical",
      startDate: "2027-04-01",
      dueDate: "2027-04-15",
      completedDate: null,
      progress: 70,
      owner: "Sam",
      dependencies: ["pft-9999zzzz"],
      relatedNotes: ["Launch Checklist"],
    });

    const parsedTasks = parseTasksFromMarkdown("pf-1111aaaa", taskLine);
    expect(parsedTasks).toHaveLength(1);
    expect(parsedTasks[0]).toMatchObject({
      id: "pft-1234abcd",
      title: "Ship v1",
      description: "Final release",
      status: "in-progress",
      priority: "critical",
      startDate: "2027-04-01",
      dueDate: "2027-04-15",
      progress: 70,
      owner: "Sam",
      dependencies: ["pft-9999zzzz"],
      relatedNotes: ["Launch Checklist"],
    });

    const msLine = serializeMilestoneLine({
      id: "pfm-5678efgh",
      projectId: "pf-1111aaaa",
      title: "GA Release",
      status: "achieved",
      plannedDate: "2027-05-01",
      actualDate: "2027-05-02",
      deliverables: ["Installer", "Docs"],
      relatedNotes: ["Postmortem"],
    });

    const parsedMs = parseMilestonesFromMarkdown(
      "pf-1111aaaa",
      `## Milestones\n\n${msLine}\n`,
    );
    expect(parsedMs).toHaveLength(1);
    expect(parsedMs[0]).toMatchObject({
      id: "pfm-5678efgh",
      title: "GA Release",
      status: "achieved",
      plannedDate: "2027-05-01",
      actualDate: "2027-05-02",
      deliverables: ["Installer", "Docs"],
      relatedNotes: ["Postmortem"],
    });
  });

  it("upserts and deletes tasks and milestones without corrupting frontmatter or other sections", () => {
    const initial = `---
type: project
custom_key: "preserve-me"
---

# Project

## Overview

Important overview text.

## Tasks

- [ ] Task A [id:: pft-aaaa1111] [priority:: medium]
- [ ] Task B [id:: pft-bbbb2222] [priority:: high] [depends:: pft-aaaa1111]

## Milestones

- [ ] Milestone 1 [id:: pfm-1111aaaa] [planned:: 2027-06-01]

## Notes

Keep my notes intact!
`;

    // Update Task A in place
    const updated = upsertTaskInMarkdown(initial, {
      id: "pft-aaaa1111",
      projectId: "pf-1",
      title: "Task A Updated",
      description: "",
      status: "done",
      priority: "medium",
      startDate: null,
      dueDate: null,
      completedDate: "2027-02-01",
      progress: 100,
      owner: "",
      dependencies: [],
      relatedNotes: [],
    });
    expect(updated).toContain('custom_key: "preserve-me"');
    expect(updated).toContain("Important overview text.");
    expect(updated).toContain("Keep my notes intact!");
    expect(updated).toContain("- [x] Task A Updated [id:: pft-aaaa1111]");

    // Delete Task A and confirm Task B loses dangling dependency cleanly
    const afterDelete = deleteTaskFromMarkdown(updated, "pft-aaaa1111");
    expect(afterDelete.deleted).toBe(true);
    expect(afterDelete.content).not.toContain("pft-aaaa1111");
    expect(afterDelete.content).toContain("Task B [id:: pft-bbbb2222]");
    expect(afterDelete.content).not.toContain("[depends::");
    expect(afterDelete.content).toContain("Keep my notes intact!");

    // Append a new milestone and delete the old one
    const withNewMs = upsertMilestoneInMarkdown(afterDelete.content, {
      id: "pfm-2222bbbb",
      projectId: "pf-1",
      title: "Milestone 2",
      status: "planned",
      plannedDate: "2027-07-01",
      actualDate: null,
      deliverables: ["Report"],
      relatedNotes: [],
    });
    expect(withNewMs).toContain("Milestone 2 [id:: pfm-2222bbbb]");

    const afterDeleteMs = deleteMilestoneFromMarkdown(
      withNewMs,
      "pfm-1111aaaa",
    );
    expect(afterDeleteMs.deleted).toBe(true);
    expect(afterDeleteMs.content).not.toContain("pfm-1111aaaa");
    expect(afterDeleteMs.content).toContain("Milestone 2 [id:: pfm-2222bbbb]");
    expect(afterDeleteMs.content).toContain('custom_key: "preserve-me"');
  });

  it("detects direct, indirect, and self dependency cycles while allowing valid DAGs", () => {
    const tasks = [
      { id: "pft-a1111111", dependencies: [] },
      { id: "pft-b2222222", dependencies: ["pft-a1111111"] },
      { id: "pft-c3333333", dependencies: ["pft-b2222222"] },
    ];

    // Self-loop
    expect(
      wouldCreateDependencyCycle(tasks, "pft-a1111111", ["pft-a1111111"]),
    ).toBe(true);
    // Indirect 3-node cycle A -> C -> B -> A
    expect(
      wouldCreateDependencyCycle(tasks, "pft-a1111111", ["pft-c3333333"]),
    ).toBe(true);
    // Valid diamond DAG: D depends on B and C
    expect(
      wouldCreateDependencyCycle(tasks, "pft-d4444444", [
        "pft-b2222222",
        "pft-c3333333",
      ]),
    ).toBe(false);
  });

  it("applies consistent progress calculation policy with manual override precedence", () => {
    const tasks = parseTasksFromMarkdown(
      "pf-1",
      `## Tasks
- [x] Done task [id:: pft-1111aaaa]
- [ ] Halfway task [id:: pft-2222bbbb] [status:: in-progress] [progress:: 50] [due:: 2027-01-01]
- [ ] Blocked task [id:: pft-3333cccc] [status:: blocked] [progress:: 0]
- [-] Cancelled task [id:: pft-4444dddd] [status:: cancelled]
`,
    );
    const milestones = parseMilestonesFromMarkdown(
      "pf-1",
      `## Milestones
- [x] M1 [id:: pfm-1111aaaa]
- [ ] M2 [id:: pfm-2222bbbb] [status:: missed]
`,
    );

    // Auto mode: (100 + 50 + 0) / 3 = 50% (cancelled excluded)
    const autoSummary = computeProjectProgressSummary(
      { progress: null },
      tasks,
      milestones,
      "2027-02-01",
    );
    expect(autoSummary).toMatchObject({
      mode: "auto",
      autoProgress: 50,
      manualProgress: null,
      effectiveProgress: 50,
      totalTasks: 4,
      activeTasks: 3,
      completedTasks: 1,
      inProgressTasks: 1,
      blockedTasks: 1,
      overdueTasks: 1,
      totalMilestones: 2,
      achievedMilestones: 1,
      missedMilestones: 1,
    });

    // Manual override takes precedence while exposing autoProgress
    const manualSummary = computeProjectProgressSummary(
      { progress: 80 },
      tasks,
      milestones,
      "2027-02-01",
    );
    expect(manualSummary.mode).toBe("manual");
    expect(manualSummary.effectiveProgress).toBe(80);
    expect(manualSummary.autoProgress).toBe(50);
  });

  it("filters, sorts, and groups tasks and milestones cleanly", () => {
    const tasks = parseTasksFromMarkdown(
      "pf-1",
      `## Tasks
- [ ] Design [id:: pft-1111aaaa] [status:: todo] [priority:: low] [due:: 2027-03-01] [owner:: Alice]
- [ ] Build [id:: pft-2222bbbb] [status:: in-progress] [priority:: high] [due:: 2027-01-10] [owner:: Bob]
- [x] Ship [id:: pft-3333cccc] [priority:: medium] [due:: 2027-01-05] [owner:: Alice]
`,
    );

    expect(isTaskOverdue(tasks[1]!, "2027-02-01")).toBe(true);
    expect(isTaskOverdue(tasks[2]!, "2027-02-01")).toBe(false);

    const overdueOnly = filterAndSortTasks(
      tasks,
      { overdueOnly: true },
      { field: "dueDate", direction: "asc" },
      undefined,
      "2027-02-01",
    );
    expect(overdueOnly.map((t) => t.title)).toEqual(["Build"]);

    const groupedByOwner = groupTasks(tasks, "owner");
    expect(groupedByOwner.map((g) => g.label)).toEqual(["Alice", "Bob"]);
    expect(groupedByOwner[0]?.tasks).toHaveLength(2);

    const milestones = parseMilestonesFromMarkdown(
      "pf-1",
      `## Milestones
- [ ] Late [id:: pfm-2222bbbb] [planned:: 2027-08-01]
- [ ] Early [id:: pfm-1111aaaa] [planned:: 2027-02-01]
`,
    );
    const sortedMs = filterAndSortMilestones(milestones);
    expect(sortedMs.map((m) => m.title)).toEqual(["Early", "Late"]);
  });
});
