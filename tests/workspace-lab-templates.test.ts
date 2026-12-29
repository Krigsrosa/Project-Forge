import { describe, expect, it } from "vitest";
import { App as ObsidianApp } from "obsidian";
import { EventBus } from "../src/core/EventBus";
import { KnowledgeService } from "../src/core/KnowledgeService";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { ProjectService } from "../src/core/ProjectService";
import { createDefaultSettings } from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import { MarkdownRepository } from "../src/storage/MarkdownRepository";
import type { App as MockApp } from "./__mocks__/obsidian";

function setup() {
  const obsidianApp = new ObsidianApp();
  const app = obsidianApp as unknown as MockApp;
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
  const knowledgeService = new KnowledgeService(
    fmRepo,
    mdRepo,
    indexer,
    () => settings,
  );

  return {
    app,
    settings,
    eventBus,
    fmRepo,
    mdRepo,
    indexer,
    projectService,
    knowledgeService,
  };
}

describe("Project folder structure, related note mover, lab tests, decision attachments, and quick templates", () => {
  it("creates projects under Projects/<Name>/ with auxiliary subfolders by default", async () => {
    const { app, projectService } = setup();

    const project = await projectService.createProject({
      name: "Alloy X5",
      templateId: "technical",
    });

    expect(project.filePath).toBe("Projects/Alloy X5/Alloy X5.md");
    expect(project.folderPath).toBe("Projects/Alloy X5");

    for (const sub of ["meetings", "analysis", "references", "documentation"]) {
      expect(
        app.vault.getAbstractFileByPath(`Projects/Alloy X5/${sub}`),
      ).not.toBeNull();
    }
  });

  it("detects unfiled notes matching a project by name and moves them into subfolders", async () => {
    const { app, projectService } = setup();

    await app.vault.create(
      "Inbox/Alloy X5 Kickoff Meeting.md",
      "# Kickoff Meeting\n",
    );
    await app.vault.create(
      "Scratch/Alloy X5 Tensile Analysis.md",
      "# Analysis\n",
    );
    await app.vault.create("Notes/Unrelated Note.md", "# Other\n");

    const project = await projectService.createProject({
      name: "Alloy X5",
      templateId: "minimal",
    });

    const candidates = projectService.findRelatedUnfiledNotes(project);
    expect(candidates.map((c) => c.filePath)).toEqual([
      "Inbox/Alloy X5 Kickoff Meeting.md",
      "Scratch/Alloy X5 Tensile Analysis.md",
    ]);
    expect(candidates[0]?.suggestedSubfolder).toBe("meetings");
    expect(candidates[1]?.suggestedSubfolder).toBe("analysis");

    const result = await projectService.moveNotesToProjectFolder(
      project.id,
      candidates.map((c) => ({
        sourcePath: c.filePath,
        subfolder: c.suggestedSubfolder,
      })),
    );
    expect(result.moved).toEqual([
      "Projects/Alloy X5/meetings/Alloy X5 Kickoff Meeting.md",
      "Projects/Alloy X5/analysis/Alloy X5 Tensile Analysis.md",
    ]);
    expect(
      app.vault.getAbstractFileByPath(
        "Projects/Alloy X5/meetings/Alloy X5 Kickoff Meeting.md",
      ),
    ).not.toBeNull();
    expect(
      app.vault.getAbstractFileByPath(
        "Projects/Alloy X5/analysis/Alloy X5 Tensile Analysis.md",
      ),
    ).not.toBeNull();
  });

  it("persists laboratory test codes with dates, report note, and attachments without counting them as tasks", async () => {
    const { indexer, projectService, knowledgeService } = setup();

    const project = await projectService.createProject({
      name: "Alloy Lab",
      templateId: "minimal",
    });

    const attachmentPath = await knowledgeService.saveAttachmentToProjectFolder(
      project.id,
      "LAB-2026-001-report.pdf",
      new ArrayBuffer(128),
      "documentation",
    );
    expect(attachmentPath).toBe(
      "Projects/Alloy Lab/documentation/LAB-2026-001-report.pdf",
    );

    const created = await knowledgeService.createLabTest(project.id, {
      code: "LAB-2026-001",
      title: "Tensile Strength Evaluation",
      status: "in-progress",
      startDate: "2026-12-01",
      expectedEndDate: "2026-12-20",
      reportNote: "Projects/Alloy Lab/analysis/Tensile Results",
      reportAttachments: [attachmentPath],
      notes: "Batch B coupons",
    });

    expect(created.id).toMatch(/^pflt-[a-z0-9]{8}$/);
    expect(created.code).toBe("LAB-2026-001");
    expect(created.startDate).toBe("2026-12-01");
    expect(created.expectedEndDate).toBe("2026-12-20");
    expect(created.reportNote).toBe(
      "Projects/Alloy Lab/analysis/Tensile Results",
    );
    expect(created.reportAttachments).toEqual([attachmentPath]);

    // Lab test checkboxes under ## Lab Tests must not inflate project tasks
    expect(indexer.getTasksByProjectId(project.id)).toHaveLength(0);

    const updated = await knowledgeService.updateLabTest(
      project.id,
      created.id,
      { status: "completed", actualEndDate: "2026-12-19" },
    );
    expect(updated.status).toBe("completed");
    expect(updated.actualEndDate).toBe("2026-12-19");

    const deleted = await knowledgeService.deleteLabTest(
      project.id,
      created.id,
    );
    expect(deleted).toBe(true);
    expect(knowledgeService.getLabTests(project.id)).toHaveLength(0);
  });

  it("persists decision evidence attachments in documentation/ and related notes", async () => {
    const { projectService, knowledgeService } = setup();

    const project = await projectService.createProject({
      name: "Evidence Test",
      templateId: "minimal",
    });

    const proof1 = await knowledgeService.saveAttachmentToProjectFolder(
      project.id,
      "approval-signoff.pdf",
      new ArrayBuffer(64),
    );
    // Uploading same filename again must not overwrite
    const proof2 = await knowledgeService.saveAttachmentToProjectFolder(
      project.id,
      "approval-signoff.pdf",
      new ArrayBuffer(64),
    );
    expect(proof1).toBe(
      "Projects/Evidence Test/documentation/approval-signoff.pdf",
    );
    expect(proof2).toBe(
      "Projects/Evidence Test/documentation/approval-signoff-1.pdf",
    );

    const decision = await knowledgeService.createDecision(project.id, {
      title: "Approve Alloy B",
      date: "2026-12-28",
      context: "Verified by tensile report",
      relatedNotes: ["Projects/Evidence Test/analysis/Summary"],
      attachments: [proof1],
    });

    expect(decision.attachments).toEqual([proof1]);
    expect(decision.relatedNotes).toEqual([
      "Projects/Evidence Test/analysis/Summary",
    ]);

    const reloaded = knowledgeService.getDecisions(project.id);
    expect(reloaded[0]?.attachments).toEqual([proof1]);
  });

  it("creates Meeting and Analysis notes from templates inside project subfolders and links them", async () => {
    const { app, projectService, knowledgeService } = setup();

    const project = await projectService.createProject({
      name: "Quick Notes",
      templateId: "minimal",
    });

    const meetingFile = await knowledgeService.createMeetingNote(project.id, {
      title: "Weekly Sync",
      date: "2026-12-28",
      meetingType: "Technical",
      attendees: ["Ana", "Carlos"],
    });
    expect(meetingFile.path).toBe(
      "Projects/Quick Notes/meetings/2026-12-28 - Weekly Sync.md",
    );
    const meetingContent = await app.vault.read(meetingFile);
    expect(meetingContent).toContain("# 📢 Meeting: Weekly Sync");
    expect(meetingContent).toContain("meeting_type: Technical");
    expect(meetingContent).toContain(`project_id: ${project.id}`);

    const analysisFile = await knowledgeService.createAnalysisNote(project.id, {
      title: "Corrosion Evaluation",
      startDate: "2026-12-28",
      status: "active",
    });
    expect(analysisFile.path).toBe(
      "Projects/Quick Notes/analysis/Corrosion Evaluation.md",
    );
    const analysisContent = await app.vault.read(analysisFile);
    expect(analysisContent).toContain("# 📋 Analysis: Corrosion Evaluation");
    expect(analysisContent).toContain("type: analysis");
    expect(analysisContent).toContain(`project_id: ${project.id}`);

    const related = await knowledgeService.getRelatedNotes(project.id);
    expect(related.map((r) => r.filePath).sort()).toEqual([
      "Projects/Quick Notes/analysis/Corrosion Evaluation.md",
      "Projects/Quick Notes/meetings/2026-12-28 - Weekly Sync.md",
    ]);
  });

  it("persists and filters task categories (task, lab, analysis) in Markdown", async () => {
    const { mdRepo, indexer, settings, projectService } = setup();
    const { TaskService } = await import("../src/core/TaskService");
    const taskService = new TaskService(mdRepo, indexer, () => settings);

    const project = await projectService.createProject({
      name: "Category Check",
      templateId: "minimal",
    });

    const t1 = await taskService.createTask(project.id, {
      title: "Standard deliverable",
      category: "task",
    });
    const t2 = await taskService.createTask(project.id, {
      title: "Salt-spray coupon run",
      category: "lab",
    });
    const t3 = await taskService.createTask(project.id, {
      title: "Failure mode analysis",
      category: "analysis",
    });

    expect(t1.category).toBe("task");
    expect(t2.category).toBe("lab");
    expect(t3.category).toBe("analysis");

    expect(
      taskService.getAllTasks({ projectId: project.id, category: "lab" }),
    ).toHaveLength(1);
    expect(
      taskService.getAllTasks({ projectId: project.id, category: "analysis" }),
    ).toHaveLength(1);
  });
});
