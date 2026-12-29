import { describe, expect, it } from "vitest";
import { App as ObsidianApp } from "obsidian";
import {
  extractMeetingActionItems,
  inferTaskCategoryFromText,
} from "../src/automation/KnowledgeAutomationEngine";
import { KnowledgeAutomationService } from "../src/automation/KnowledgeAutomationService";
import { AdvancedPmService } from "../src/core/AdvancedPmService";
import { EventBus } from "../src/core/EventBus";
import { KnowledgeService } from "../src/core/KnowledgeService";
import { MilestoneService } from "../src/core/MilestoneService";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { ProjectService } from "../src/core/ProjectService";
import { TaskService } from "../src/core/TaskService";
import { createDefaultSettings } from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import { MarkdownRepository } from "../src/storage/MarkdownRepository";
import type { App as MockApp } from "./__mocks__/obsidian";

function setupHarness(enabled = true) {
  const obsidianApp = new ObsidianApp();
  const app = obsidianApp as unknown as MockApp;
  const settings = createDefaultSettings();
  settings.knowledgeAutomationEnabled = enabled;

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
  const knowledgeService = new KnowledgeService(
    fmRepo,
    mdRepo,
    indexer,
    () => settings,
  );
  const advancedPmService = new AdvancedPmService(
    fmRepo,
    mdRepo,
    indexer,
    () => settings,
  );
  const automationService = new KnowledgeAutomationService(
    fmRepo,
    indexer,
    knowledgeService,
    taskService,
    () => settings,
  );

  return {
    app,
    settings,
    indexer,
    projectService,
    taskService,
    milestoneService,
    knowledgeService,
    advancedPmService,
    automationService,
  };
}

describe("Phase 9: Optional Knowledge Automation", () => {
  it("is strictly opt-in and disabled by default with zero side effects", async () => {
    const h = setupHarness(false);
    const project = await h.projectService.createProject({
      name: "Offline Core",
      templateId: "minimal",
    });

    expect(h.automationService.isEnabled()).toBe(false);
    expect(await h.automationService.getMeetingActionItems(project.id)).toEqual(
      [],
    );
    expect(await h.automationService.getTaskSuggestions(project.id)).toEqual(
      [],
    );
    expect(h.automationService.generateStatusSummary(project.id)).toBeNull();
    expect(
      await h.automationService.getRelationshipSuggestions(project.id),
    ).toEqual([]);
  });

  it("extracts meeting action items with owners, dates, and inferred categories, and imports them as tasks", async () => {
    const h = setupHarness(true);
    const project = await h.projectService.createProject({
      name: "Alloy X9",
      templateId: "minimal",
    });

    const meetingFile = await h.knowledgeService.createMeetingNote(project.id, {
      title: "Lab Sync",
      date: "2026-12-20",
    });
    await h.app.vault.modify(
      meetingFile,
      [
        "---",
        `project_id: ${project.id}`,
        "tags: [meeting]",
        "date: 2026-12-20",
        "---",
        "# Meeting: Lab Sync",
        "- [ ] 🚀 Run salt-spray corrosion test on Batch C 2027-01-10 → **@Lab Team**",
        "- [ ] Correlate tensile analysis with simulation → **@Ana**",
        "- [x] Already finished item → **@Bob**",
      ].join("\n"),
    );

    const actions = await h.automationService.getMeetingActionItems(project.id);
    expect(actions).toHaveLength(2);

    const labAction = actions.find((a) => a.title.includes("salt-spray"))!;
    expect(labAction.suggestedOwner).toBe("Lab Team");
    expect(labAction.suggestedDueDate).toBe("2027-01-10");
    expect(labAction.suggestedCategory).toBe("lab");
    expect(labAction.alreadyTracked).toBe(false);

    const analysisAction = actions.find((a) => a.title.includes("Correlate"))!;
    expect(analysisAction.suggestedCategory).toBe("analysis");
    expect(analysisAction.suggestedOwner).toBe("Ana");

    const imported =
      await h.automationService.importMeetingActionAsTask(labAction);
    expect(imported.category).toBe("lab");
    expect(imported.owner).toBe("Lab Team");
    expect(imported.dueDate).toBe("2027-01-10");
    expect(imported.relatedNotes).toContain(
      meetingFile.path.replace(/\.md$/i, ""),
    );

    // Re-scanning marks the imported item as already tracked
    const rescanned = await h.automationService.getMeetingActionItems(
      project.id,
    );
    expect(
      rescanned.find((a) => a.title.includes("salt-spray"))?.alreadyTracked,
    ).toBe(true);
  });

  it("generates rule-based task suggestions from risks, issues, overdue lab tests, and milestones", async () => {
    const h = setupHarness(true);
    const project = await h.projectService.createProject({
      name: "Qualification",
      owner: "Ana",
      templateId: "minimal",
    });

    await h.advancedPmService.createRisk(project.id, {
      description: "Furnace outage conflict",
      probability: "high",
      impact: "high",
      mitigation: "Book backup rolling slot",
    });
    await h.advancedPmService.createIssue(project.id, {
      title: "Calibration certificate delayed",
      severity: "critical",
    });
    await h.knowledgeService.createLabTest(project.id, {
      code: "LAB-2026-999",
      title: "Fatigue run",
      status: "in-progress",
      startDate: "2026-12-01",
      expectedEndDate: "2026-12-15",
    });
    await h.milestoneService.createMilestone(project.id, {
      title: "X3 Gate",
      status: "missed",
      plannedDate: "2026-12-20",
    });

    const suggestions = await h.automationService.getTaskSuggestions(
      project.id,
      "2026-12-28",
    );
    expect(suggestions.length).toBeGreaterThanOrEqual(4);
    expect(suggestions.some((s) => s.sourceType === "issue")).toBe(true);
    expect(suggestions.some((s) => s.sourceType === "risk")).toBe(true);
    expect(suggestions.some((s) => s.sourceType === "lab-test")).toBe(true);
    expect(suggestions.some((s) => s.sourceType === "milestone")).toBe(true);

    const labSuggestion = suggestions.find((s) => s.sourceType === "lab-test")!;
    const createdTask =
      await h.automationService.acceptTaskSuggestion(labSuggestion);
    expect(createdTask.category).toBe("lab");
  });

  it("generates deterministic Markdown status summaries and saves them to documentation/", async () => {
    const h = setupHarness(true);
    const project = await h.projectService.createProject({
      name: "Thermal Retrofit",
      status: "active",
      priority: "high",
      templateId: "minimal",
    });

    await h.taskService.createTask(project.id, {
      title: "Complete thermal audit",
      status: "done",
      completedDate: "2026-12-22",
      owner: "Roberto",
    });
    await h.taskService.createTask(project.id, {
      title: "Calibrate thermocouples",
      status: "in-progress",
      dueDate: "2026-12-20",
      progress: 60,
    });

    const summary = h.automationService.generateStatusSummary(
      project.id,
      "2026-12-28",
    );
    expect(summary).not.toBeNull();
    expect(summary!.metrics.completionPercent).toBe(50);
    expect(summary!.metrics.overdueTasksCount).toBe(1);
    expect(summary!.markdown).toContain("# Status Summary — Thermal Retrofit");
    expect(summary!.markdown).toContain("Complete thermal audit");
    expect(summary!.markdown).toContain("Calibrate thermocouples");

    const savedFile = await h.automationService.saveStatusSummaryNote(summary!);
    expect(savedFile.path).toBe(
      "Projects/Thermal Retrofit/documentation/2026-12-28 - Status Summary.md",
    );
  });

  it("suggests unlinked vault notes based on shared tags and keywords and links them non-destructively", async () => {
    const h = setupHarness(true);
    const project = await h.projectService.createProject({
      name: "Polymer Coating",
      description: "Corrosion barrier evaluation for marine fasteners",
      tags: ["project", "polymer", "corrosion"],
      templateId: "minimal",
    });

    const candidate = await h.app.vault.create(
      "Research/Marine Corrosion Notes.md",
      "# Marine Corrosion Notes\nPolymer Coating barrier thickness tests.\n",
    );
    h.app.metadataCache.setFrontmatter(candidate.path, {
      tags: ["polymer", "corrosion"],
    });
    await h.app.vault.create(
      "Personal/Grocery List.md",
      "# Groceries\nApples and coffee.\n",
    );

    const suggestions = await h.automationService.getRelationshipSuggestions(
      project.id,
    );
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]?.filePath).toBe("Research/Marine Corrosion Notes.md");
    expect(suggestions[0]?.confidence).toBe("high");

    const linked = await h.automationService.acceptRelationshipSuggestion(
      project.id,
      suggestions[0]!,
    );
    expect(linked).toBe(true);

    // Once linked, it should no longer appear as an unlinked suggestion
    const afterLink = await h.automationService.getRelationshipSuggestions(
      project.id,
    );
    expect(afterLink).toHaveLength(0);
  });

  it("infers task categories accurately from keywords and ignores template placeholders", () => {
    expect(inferTaskCategoryFromText("Run tensile coupon test")).toBe("lab");
    expect(inferTaskCategoryFromText("Benchmark funnel analysis")).toBe(
      "analysis",
    );
    expect(inferTaskCategoryFromText("Send email to supplier")).toBe("task");

    const extracted = extractMeetingActionItems(
      "pf-12345678",
      [
        {
          filePath: "m.md",
          basename: "m",
          meetingDate: "2026-12-28",
          content:
            "- [ ] 🚀 Action item (Output) → **@Owner**\n- [ ] Real task",
        },
      ],
      [],
    );
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.title).toBe("Real task");
  });
});
