import { describe, expect, it } from "vitest";
import { App as ObsidianApp } from "obsidian";
import { EventBus } from "../src/core/EventBus";
import { MilestoneService } from "../src/core/MilestoneService";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { ProjectService } from "../src/core/ProjectService";
import { TaskService } from "../src/core/TaskService";
import { createDefaultSettings } from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import { MarkdownRepository } from "../src/storage/MarkdownRepository";
import type { App as MockApp } from "./__mocks__/obsidian";

function setupPhase2() {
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
  const taskService = new TaskService(mdRepo, indexer, () => settings);
  const milestoneService = new MilestoneService(mdRepo, indexer);

  return {
    app,
    settings,
    eventBus,
    indexer,
    projectService,
    taskService,
    milestoneService,
  };
}

describe("TaskService & MilestoneService (Phase 2)", () => {
  it("persists tasks to Markdown, survives full index rebuild, and supports completion & safe deletion", async () => {
    const { app, indexer, projectService, taskService } = setupPhase2();

    const project = await projectService.createProject({
      name: "Core Release",
      folderPath: "Projects",
    });

    const t1 = await taskService.createTask(project.id, {
      title: "Implement auth",
      description: "Token flow",
      priority: "high",
      startDate: "2027-02-01",
      dueDate: "2027-02-10",
      owner: "Alex",
      relatedNotes: ["Auth Spec"],
    });
    expect(t1.id).toMatch(/^pft-[a-z0-9]{8}$/);

    const t2 = await taskService.createTask(project.id, {
      title: "Write integration tests",
      priority: "medium",
      dependencies: [t1.id],
    });

    // Complete task 1 and check persisted completion date & progress
    const completedT1 = await taskService.toggleTaskCompletion(
      project.id,
      t1.id,
      "2027-02-08",
    );
    expect(completedT1.status).toBe("done");
    expect(completedT1.progress).toBe(100);
    expect(completedT1.completedDate).toBe("2027-02-08");

    // Simulate Obsidian restart by rebuilding the entire in-memory index from disk
    const file = app.vault.getAbstractFileByPath(project.filePath)!;
    app.metadataCache.setFrontmatter(file.path, {
      type: "project",
      project_forge_id: project.id,
      project_name: "Core Release",
    });
    await indexer.rebuildIndex();

    const reloadedTasks = taskService.getTasksForProject(project.id);
    const reloadedT1 = reloadedTasks.find((t) => t.id === t1.id);
    const reloadedT2 = reloadedTasks.find((t) => t.id === t2.id);
    expect(reloadedT1?.status).toBe("done");
    expect(reloadedT1?.completedDate).toBe("2027-02-08");
    expect(reloadedT2?.dependencies).toEqual([t1.id]);

    // Delete task 1 and verify task 2 stays intact without dangling dependency
    const deleted = await taskService.deleteTask(project.id, t1.id);
    expect(deleted).toBe(true);
    const remaining = taskService.getTasksForProject(project.id);
    expect(remaining.find((t) => t.id === t1.id)).toBeUndefined();
    expect(remaining.find((t) => t.id === t2.id)?.dependencies).toEqual([]);

    // Project note frontmatter & sections remain intact
    const rawMd = await app.vault.read(file as never);
    expect(rawMd).toContain(`project_forge_id: "${project.id}"`);
    expect(rawMd).toContain("## Overview");
  });

  it("rejects circular task dependencies and invalid date ranges", async () => {
    const { projectService, taskService } = setupPhase2();
    const project = await projectService.createProject({ name: "DAG Test" });

    const a = await taskService.createTask(project.id, { title: "Task A" });
    const b = await taskService.createTask(project.id, {
      title: "Task B",
      dependencies: [a.id],
    });

    await expect(
      taskService.updateTask(project.id, a.id, { dependencies: [b.id] }),
    ).rejects.toThrow(/cycle/i);

    await expect(
      taskService.createTask(project.id, {
        title: "Invalid Dates",
        startDate: "2027-05-10",
        dueDate: "2027-05-01",
      }),
    ).rejects.toThrow(/earlier than start date/i);
  });

  it("reflects direct Markdown edits immediately when re-indexed (Markdown -> UI sync)", async () => {
    const { app, indexer, projectService, taskService } = setupPhase2();
    const project = await projectService.createProject({ name: "Sync Test" });

    const file = app.vault.getAbstractFileByPath(project.filePath)!;
    app.metadataCache.setFrontmatter(file.path, {
      type: "project",
      project_forge_id: project.id,
      project_name: "Sync Test",
    });

    const original = await app.vault.read(file as never);
    const edited = `${original}\n- [x] Added directly in Markdown [id:: pft-99887766] [owner:: Sam]\n`;
    await app.vault.modify(file as never, edited);
    await indexer.indexFile(file as never);

    const tasks = taskService.getTasksForProject(project.id);
    const directTask = tasks.find((t) => t.id === "pft-99887766");
    expect(directTask?.title).toBe("Added directly in Markdown");
    expect(directTask?.status).toBe("done");
    expect(directTask?.owner).toBe("Sam");
  });

  it("persists milestones with planned/actual dates, deliverables, linked notes, and status transitions", async () => {
    const { app, indexer, projectService, milestoneService } = setupPhase2();
    const project = await projectService.createProject({
      name: "Milestone Project",
    });

    const ms = await milestoneService.createMilestone(project.id, {
      title: "Beta Freeze",
      plannedDate: "2027-04-01",
      deliverables: ["API freeze", "Test report"],
      relatedNotes: ["Release Checklist"],
    });

    expect(ms.id).toMatch(/^pfm-[a-z0-9]{8}$/);
    expect(ms.status).toBe("planned");
    expect(ms.actualDate).toBeNull();

    const achieved = await milestoneService.setMilestoneStatus(
      project.id,
      ms.id,
      "achieved",
      "2027-04-03",
    );
    expect(achieved.status).toBe("achieved");
    expect(achieved.actualDate).toBe("2027-04-03");
    expect(achieved.deliverables).toEqual(["API freeze", "Test report"]);

    // Verify link navigation uses native Workspace.openLinkText
    await milestoneService.openLinkedNote(project.id, "Release Checklist");
    expect(app.workspace.openedLinks).toEqual([
      { linktext: "Release Checklist", sourcePath: project.filePath },
    ]);

    // Verify persistence across full rebuild
    const file = app.vault.getAbstractFileByPath(project.filePath)!;
    app.metadataCache.setFrontmatter(file.path, {
      type: "project",
      project_forge_id: project.id,
      project_name: "Milestone Project",
    });
    await indexer.rebuildIndex();

    const reloaded = milestoneService
      .getMilestonesForProject(project.id)
      .find((m) => m.id === ms.id);
    expect(reloaded?.status).toBe("achieved");
    expect(reloaded?.actualDate).toBe("2027-04-03");

    const deleted = await milestoneService.deleteMilestone(project.id, ms.id);
    expect(deleted).toBe(true);
    expect(
      milestoneService
        .getMilestonesForProject(project.id)
        .find((m) => m.id === ms.id),
    ).toBeUndefined();
  });
});
