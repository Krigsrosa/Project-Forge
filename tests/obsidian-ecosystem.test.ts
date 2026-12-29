import { describe, expect, it } from "vitest";
import { generateProjectCanvas } from "../src/core/CanvasExporter";
import {
  buildMyDaySnapshot,
  formatMyDayDailyNoteSection,
} from "../src/core/MyDayEngine";
import {
  formatObsidianTasksEmojiSuffix,
  generateObsidianBaseYaml,
  parseObsidianTasksEmoji,
} from "../src/core/ObsidianInterop";
import { parseQuickCaptureInput } from "../src/core/QuickCaptureParser";
import {
  buildTaskNoteMarkdown,
  parseTaskFromNoteFrontmatter,
} from "../src/core/TaskNoteParser";
import { createDefaultSettings } from "../src/settings/defaults";
import { parseProjectForgeCodeBlock } from "../src/views/CodeBlockRenderer";
import type {
  DecisionRecord,
  MilestoneRecord,
  ProjectRecord,
  RiskRecord,
  TaskRecord,
} from "../src/models/types";

const SAMPLE_PROJECT: ProjectRecord = {
  id: "pf-web00001",
  filePath: "Projects/Website Redesign/Website Redesign.md",
  basename: "Website Redesign",
  folderPath: "Projects/Website Redesign",
  name: "Website Redesign",
  description: "Overhaul public website",
  category: "Product",
  status: "active",
  priority: "high",
  startDate: "2027-01-01",
  endDate: "2027-06-30",
  progress: null,
  progressMode: "auto",
  owner: "Alex",
  tags: ["web"],
  customProperties: {},
  modifiedAt: 0,
  hasExplicitId: true,
  taskSummary: { total: 2, completed: 0, open: 2 },
  milestoneSummary: { total: 1, achieved: 0, upcoming: 1 },
  relatedNotePaths: ["Notes/Architecture.md"],
};

const SAMPLE_TASKS: TaskRecord[] = [
  {
    id: "pft-11111111",
    projectId: "pf-web00001",
    title: "Finalize wireframes",
    description: "",
    status: "in-progress",
    category: "task",
    priority: "high",
    startDate: "2027-02-01",
    dueDate: "2027-02-08",
    completedDate: null,
    progress: 50,
    owner: "Alex",
    dependencies: [],
    relatedNotes: [],
    lineIndex: 10,
    hasExplicitId: true,
  },
  {
    id: "pft-22222222",
    projectId: "pf-web00001",
    title: "Fix API blocker",
    description: "",
    status: "blocked",
    category: "task",
    priority: "critical",
    startDate: "2027-02-05",
    dueDate: "2027-02-10",
    completedDate: null,
    progress: 10,
    owner: "Sam",
    dependencies: ["pft-11111111"],
    relatedNotes: [],
    lineIndex: 11,
    hasExplicitId: true,
  },
];

describe("Wave 2: Obsidian Ecosystem & Quick Capture", () => {
  it("parses ```project-forge code block directives (A.1)", () => {
    const query = parseProjectForgeCodeBlock(`
      view: mini-gantt
      project: Website
      status: in-progress
      priority: high
      owner: Alex
      overdue: true
      limit: 10
    `);
    expect(query).toEqual({
      view: "mini-gantt",
      project: "Website",
      status: "in-progress",
      priority: "high",
      owner: "Alex",
      overdue: true,
      limit: 10,
    });
  });

  it("builds My Day snapshot and wikilink-only Daily Note section (A.2)", () => {
    const milestones: MilestoneRecord[] = [
      {
        id: "pfm-11111111",
        projectId: "pf-web00001",
        title: "Design Freeze",
        status: "planned",
        plannedDate: "2027-02-12",
        actualDate: null,
        deliverables: [],
        relatedNotes: [],
        lineIndex: 20,
        hasExplicitId: true,
      },
    ];
    const snapshot = buildMyDaySnapshot(
      [SAMPLE_PROJECT],
      new Map([[SAMPLE_PROJECT.id, SAMPLE_TASKS]]),
      new Map([[SAMPLE_PROJECT.id, milestones]]),
      "2027-02-10",
    );
    expect(snapshot.overdue).toHaveLength(1);
    expect(snapshot.dueToday).toHaveLength(1);
    expect(snapshot.blocked).toHaveLength(1);
    expect(snapshot.weeklyMilestones).toHaveLength(1);

    const dailySection = formatMyDayDailyNoteSection(snapshot);
    expect(dailySection).toContain("## Project Forge Focus (2027-02-10)");
    expect(dailySection).toContain("[[Projects/Website Redesign/Website Redesign|Website Redesign]]");
  });

  it("serializes and parses Task-per-Note files (A.3)", () => {
    const md = buildTaskNoteMarkdown(
      SAMPLE_TASKS[0]!,
      SAMPLE_PROJECT.name,
      SAMPLE_PROJECT.filePath,
    );
    expect(md).toContain("type: task");
    expect(md).toContain('project_forge_id: "pft-11111111"');
    expect(md).toContain('project_id: "pf-web00001"');

    const parsed = parseTaskFromNoteFrontmatter(
      "Projects/Website Redesign/tasks/Finalize wireframes.md",
      "Finalize wireframes",
      {
        type: "task",
        project_forge_id: "pft-11111111",
        project_id: "pf-web00001",
        title: "Finalize wireframes",
        status: "in-progress",
        priority: "high",
        due_date: "2027-02-08",
        progress: 50,
      },
      "medium",
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.storageMode).toBe("note");
    expect(parsed!.id).toBe("pft-11111111");
    expect(parsed!.dueDate).toBe("2027-02-08");
  });

  it("generates an Obsidian Canvas document connecting project entities (A.4)", () => {
    const decisions: DecisionRecord[] = [
      {
        id: "pfd-11111111",
        projectId: SAMPLE_PROJECT.id,
        title: "Use static site generator",
        date: "2027-01-15",
        context: "Fast offline builds",
        relatedTasks: [],
        relatedNotes: [],
        attachments: [],
        lineIndex: 30,
        hasExplicitId: true,
      },
    ];
    const risks: RiskRecord[] = [
      {
        id: "pfr-11111111",
        projectId: SAMPLE_PROJECT.id,
        description: "Third-party CDN outage",
        probability: "medium",
        impact: "high",
        mitigation: "Fallback mirror",
        owner: "Alex",
        status: "open",
        lineIndex: 35,
        hasExplicitId: true,
      },
    ];
    const canvas = generateProjectCanvas({
      project: SAMPLE_PROJECT,
      tasks: SAMPLE_TASKS,
      milestones: [],
      decisions,
      risks,
      relatedNotePaths: SAMPLE_PROJECT.relatedNotePaths,
    });
    expect(canvas.nodes.some((n) => n.type === "file" && n.file === SAMPLE_PROJECT.filePath)).toBe(true);
    expect(canvas.edges.length).toBeGreaterThanOrEqual(3);
  });

  it("parses Obsidian Tasks emojis and generates Obsidian Bases YAML (A.5)", () => {
    const meta = parseObsidianTasksEmoji(
      "Deploy staging ⏫ 🛫 2027-02-01 📅 2027-02-15 🔁 every 2 weeks",
    );
    expect(meta.priority).toBe("high");
    expect(meta.startDate).toBe("2027-02-01");
    expect(meta.dueDate).toBe("2027-02-15");
    expect(meta.recurrence).toBe("every 2 weeks");
    expect(meta.cleanedText).toBe("Deploy staging");

    const suffix = formatObsidianTasksEmojiSuffix(SAMPLE_TASKS[0]!);
    expect(suffix).toContain("⏫");
    expect(suffix).toContain("📅 2027-02-08");

    const settings = createDefaultSettings();
    const baseYaml = generateObsidianBaseYaml(settings);
    expect(baseYaml).toContain('note["type"] == "project"');
    expect(baseYaml).toContain("note.start_date");
  });

  it("parses natural-syntax Quick Capture input (D.1)", () => {
    const parsed = parseQuickCaptureInput(
      "Validate prototype #website @Alex !high due:+5d est:4.5h repeat:weekly [[Spec]]",
      [SAMPLE_PROJECT],
      "2027-02-10",
    );
    expect(parsed.title).toBe("Validate prototype");
    expect(parsed.matchedProjectId).toBe("pf-web00001");
    expect(parsed.owner).toBe("Alex");
    expect(parsed.priority).toBe("high");
    expect(parsed.dueDate).toBe("2027-02-15");
    expect(parsed.estimatedHours).toBe(4.5);
    expect(parsed.recurrence).toBe("weekly");
    expect(parsed.relatedNotes).toEqual(["Spec"]);
  });
});
