import { describe, expect, it } from "vitest";
import { App as ObsidianApp } from "obsidian";
import { EventBus } from "../src/core/EventBus";
import {
  appendRelatedNoteToMarkdown,
  classifyKnowledgeCategory,
  extractMeetingMetadata,
  extractNotePreview,
  parseDecisionsFromMarkdown,
  removeRelatedNoteFromMarkdown,
} from "../src/core/KnowledgeParser";
import { KnowledgeService } from "../src/core/KnowledgeService";
import { MilestoneService } from "../src/core/MilestoneService";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { ProjectService } from "../src/core/ProjectService";
import { TaskService } from "../src/core/TaskService";
import { createDefaultSettings } from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import { MarkdownRepository } from "../src/storage/MarkdownRepository";
import type { App as MockApp } from "./__mocks__/obsidian";

function setupKnowledge() {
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
  const knowledgeService = new KnowledgeService(fmRepo, mdRepo, indexer);

  return {
    app,
    indexer,
    projectService,
    taskService,
    milestoneService,
    knowledgeService,
  };
}

describe("Knowledge Management (Phase 5)", () => {
  it("extracts meeting metadata flexibly without requiring a rigid template", () => {
    const meetingMarkdown = `---
date: 2027-02-12
participants:
  - "[[Alice]]"
  - Bob
---

# Architecture Sync

Attendees: Carol

## Decisions
- Use standard Markdown wikilinks for all note relationships

Decision: Defer cloud sync to Phase 8

## Notes
- [x] Share benchmark numbers
- [ ] Follow up on pft-1111aaaa with team
`;

    const summary = extractMeetingMetadata(
      "Meetings/2027-02-12 Architecture Sync.md",
      "2027-02-12 Architecture Sync",
      {
        date: "2027-02-12",
        participants: ["[[Alice]]", "Bob"],
      },
      meetingMarkdown,
    );

    expect(summary.meetingDate).toBe("2027-02-12");
    expect(summary.participants).toEqual(["Alice", "Bob", "Carol"]);
    expect(summary.decisions).toEqual([
      "Use standard Markdown wikilinks for all note relationships",
      "Defer cloud sync to Phase 8",
    ]);
    expect(summary.actionItemsTotal).toBe(2);
    expect(summary.actionItemsCompleted).toBe(1);
    expect(summary.relatedTaskIds).toEqual(["pft-1111aaaa"]);
  });

  it("classifies notes, builds clean previews, and appends/removes manual links cleanly", () => {
    expect(
      classifyKnowledgeCategory(
        null,
        { tags: ["research/ux"] },
        "Notes/User Study.md",
        "User Study",
      ),
    ).toBe("research");

    expect(
      extractNotePreview(
        "---\ntype: analysis\n---\n# Performance Audit\nMeasured **250 tasks** in `30ms` with [[Gantt]].",
      ),
    ).toBe("Performance Audit Measured 250 tasks in 30ms with Gantt.");

    const baseMd = "# Project\n\n## Related Notes\n\n## Notes\nKeep me.\n";
    const added = appendRelatedNoteToMarkdown(
      baseMd,
      "Research/UX Study.md",
      "research",
    );
    expect(added.added).toBe(true);
    expect(added.content).toContain(
      "- [[Research/UX Study]] [category:: research]",
    );

    // Duplicate link prevented
    const dup = appendRelatedNoteToMarkdown(
      added.content,
      "Research/UX Study",
      "research",
    );
    expect(dup.added).toBe(false);

    const removed = removeRelatedNoteFromMarkdown(
      added.content,
      "Research/UX Study.md",
    );
    expect(removed.removed).toBe(true);
    expect(removed.content).not.toContain("Research/UX Study");
    expect(removed.content).toContain("Keep me.");
  });

  it("associates existing notes via manual link, backlink, and metadata without modifying existing notes", async () => {
    const { app, projectService, knowledgeService } = setupKnowledge();

    const project = await projectService.createProject({
      name: "Knowledge Project",
      folderPath: "Projects",
    });

    // Existing vault notes
    const meetingFile = await app.vault.create(
      "Meetings/2027-02-10 Kickoff.md",
      "---\ntype: meeting\ndate: 2027-02-10\n---\nParticipants: Alex, Sam\n- [ ] Draft charter\n",
    );
    app.metadataCache.setFrontmatter(meetingFile.path, {
      type: "meeting",
      date: "2027-02-10",
    });

    const researchFile = await app.vault.create(
      "Research/Market Study.md",
      "---\ntype: research\ndate: 2027-02-05\nproject_id: " +
        project.id +
        "\n---\nFindings on local-first tools.\n",
    );
    app.metadataCache.setFrontmatter(researchFile.path, {
      type: "research",
      date: "2027-02-05",
      project_id: project.id,
    });

    const backlinkFile = await app.vault.create(
      "Docs/RFC-01.md",
      "---\ndate: 2027-02-08\n---\nArchitecture RFC referencing [[Knowledge Project]].\n",
    );
    app.metadataCache.setFrontmatter(backlinkFile.path, {
      date: "2027-02-08",
    });
    app.metadataCache.resolvedLinks = {
      [backlinkFile.path]: { [project.filePath]: 1 },
    };

    app.vault.modifiedFiles = [];

    // Link meeting note manually (default stampTargetMetadata = false)
    const candidates = await knowledgeService.searchLinkableNotes(
      project.id,
      "kickoff",
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.filePath).toBe("Meetings/2027-02-10 Kickoff.md");

    await knowledgeService.linkNoteToProject(
      project.id,
      meetingFile.path,
      "meeting",
    );

    // Crucial acceptance criterion: existing target notes were NEVER modified!
    expect(app.vault.modifiedFiles).toEqual([project.filePath]);

    const related = await knowledgeService.getRelatedNotes(project.id);
    expect(related).toHaveLength(3);
    expect(
      related.find((n) => n.filePath === meetingFile.path)?.sources,
    ).toContain("manual");
    expect(
      related.find((n) => n.filePath === researchFile.path)?.sources,
    ).toContain("metadata");
    expect(
      related.find((n) => n.filePath === backlinkFile.path)?.sources,
    ).toContain("backlink");

    // Renaming a metadata-linked note does NOT break its project relationship!
    await app.vault.rename(researchFile, "Research/Market Study Renamed.md");
    app.metadataCache.setFrontmatter("Research/Market Study Renamed.md", {
      type: "research",
      date: "2027-02-05",
      project_id: project.id,
    });
    const afterRename = await knowledgeService.getRelatedNotes(project.id);
    expect(
      afterRename.some(
        (n) => n.filePath === "Research/Market Study Renamed.md",
      ),
    ).toBe(true);
  });

  it("persists Decision Log CRUD and builds an accurate chronological Knowledge Timeline", async () => {
    const {
      app,
      projectService,
      taskService,
      milestoneService,
      knowledgeService,
    } = setupKnowledge();

    const project = await projectService.createProject({
      name: "Timeline Project",
    });

    const task = await taskService.createTask(project.id, {
      title: "Publish analysis",
      status: "done",
      completedDate: "2027-02-18",
      owner: "Alex",
    });

    await milestoneService.createMilestone(project.id, {
      title: "Architecture Approved",
      status: "achieved",
      plannedDate: "2027-02-20",
      actualDate: "2027-02-20",
      deliverables: ["ADR Doc"],
    });

    const analysisFile = await app.vault.create(
      "Analysis/Benchmarks.md",
      "---\ntype: analysis\ndate: 2027-02-15\nproject_id: " +
        project.id +
        "\n---\nLatency stayed under 30ms.\n",
    );
    app.metadataCache.setFrontmatter(analysisFile.path, {
      type: "analysis",
      date: "2027-02-15",
      project_id: project.id,
    });

    const dec = await knowledgeService.createDecision(project.id, {
      title: "Adopt native SVG renderer",
      date: "2027-02-16",
      context: "MIT purity and Obsidian theme compatibility",
      relatedTasks: [task.id],
      relatedNotes: ["Benchmarks"],
    });
    expect(dec.id).toMatch(/^pfd-[a-z0-9]{8}$/);

    const updatedDec = await knowledgeService.updateDecision(
      project.id,
      dec.id,
      { context: "MIT purity, speed, and zero dependencies" },
    );
    expect(updatedDec.context).toBe("MIT purity, speed, and zero dependencies");

    // Verify Markdown storage
    const projectFile = app.vault.getAbstractFileByPath(project.filePath)!;
    const rawMd = await app.vault.read(projectFile as never);
    expect(parseDecisionsFromMarkdown(project.id, rawMd)).toHaveLength(1);

    // Verify chronological Knowledge Timeline (most recent first)
    const timeline = await knowledgeService.getKnowledgeTimeline(project.id);
    expect(timeline.map((e) => [e.date, e.kind])).toEqual([
      ["2027-02-20", "milestone"],
      ["2027-02-18", "task"],
      ["2027-02-16", "decision"],
      ["2027-02-15", "analysis"],
    ]);

    // Filter timeline to decisions only
    const decisionsOnly = await knowledgeService.getKnowledgeTimeline(
      project.id,
      new Set(["decision"]),
    );
    expect(decisionsOnly).toHaveLength(1);
    expect(decisionsOnly[0]?.decisionId).toBe(dec.id);

    // Delete decision cleanly
    expect(await knowledgeService.deleteDecision(project.id, dec.id)).toBe(
      true,
    );
    expect(knowledgeService.getDecisions(project.id)).toHaveLength(0);
  });
});
