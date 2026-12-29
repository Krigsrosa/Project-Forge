import { describe, expect, it } from "vitest";
import { App as ObsidianApp } from "obsidian";
import { EventBus } from "../src/core/EventBus";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { ProjectService } from "../src/core/ProjectService";
import { createDefaultSettings } from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import type { App as MockApp } from "./__mocks__/obsidian";

function setupCore() {
  const obsidianApp = new ObsidianApp();
  const app = obsidianApp as unknown as MockApp;
  const settings = createDefaultSettings();
  const eventBus = new EventBus();
  const repository = new FrontmatterRepository(obsidianApp);
  const indexer = new ProjectIndexer(repository, eventBus, () => settings);
  const service = new ProjectService(
    repository,
    indexer,
    eventBus,
    () => settings,
  );
  return { app, settings, eventBus, repository, indexer, service };
}

describe("ProjectService & ProjectIndexer (Phase 1)", () => {
  it("creates a project in a user-chosen folder and indexes it immediately", async () => {
    const { app, service } = setupCore();

    const created = await service.createProject({
      name: "Platform Migration",
      description: "Move services cleanly",
      status: "active",
      priority: "high",
      startDate: "2027-02-01",
      endDate: "2027-05-01",
      owner: "Alex",
      tags: ["project", "infra"],
      folderPath: "Work/2027",
      templateId: "standard",
    });

    expect(created.id).toMatch(/^pf-[a-z0-9]{8}$/);
    expect(created.filePath).toBe(
      "Work/2027/Platform Migration/Platform Migration.md",
    );
    expect(created.status).toBe("active");
    expect(created.priority).toBe("high");
    expect(service.getProjectById(created.id)?.name).toBe("Platform Migration");

    const file = app.vault.getAbstractFileByPath(
      "Work/2027/Platform Migration/Platform Migration.md",
    );
    expect(file).not.toBeNull();
    expect(
      app.vault.getAbstractFileByPath("Work/2027/Platform Migration/meetings"),
    ).not.toBeNull();
    expect(
      app.vault.getAbstractFileByPath("Work/2027/Platform Migration/analysis"),
    ).not.toBeNull();
    expect(
      app.vault.getAbstractFileByPath(
        "Work/2027/Platform Migration/references",
      ),
    ).not.toBeNull();
    expect(
      app.vault.getAbstractFileByPath(
        "Work/2027/Platform Migration/documentation",
      ),
    ).not.toBeNull();
  });

  it("prevents accidental duplicate projects in the same folder", async () => {
    const { service } = setupCore();

    await service.createProject({
      name: "Duplicate Check",
      folderPath: "Projects",
    });

    await expect(
      service.createProject({
        name: "Duplicate Check",
        folderPath: "Projects",
      }),
    ).rejects.toThrow(/already exists/i);

    // Same name in a different folder is allowed (no rigid folder structure)
    const otherFolder = await service.createProject({
      name: "Duplicate Check",
      folderPath: "Personal",
    });
    expect(otherFolder.filePath).toBe(
      "Personal/Duplicate Check/Duplicate Check.md",
    );
  });

  it("rejects invalid dates when creating or editing projects", async () => {
    const { service } = setupCore();

    await expect(
      service.createProject({
        name: "Bad Dates",
        startDate: "2027-06-30",
        endDate: "2027-01-01",
      }),
    ).rejects.toThrow(/earlier than start date/i);
  });

  it("recognizes existing project notes and preserves unrelated YAML properties on edit", async () => {
    const { app, indexer, service } = setupCore();

    const file = await app.vault.create(
      "Existing/Legacy Initiative.md",
      "# Legacy Initiative\n\n- [x] Done\n- [ ] Todo\n",
    );
    app.metadataCache.setFrontmatter(file.path, {
      type: "project",
      status: "planned",
      custom_budget: 42000,
      sponsor: "Engineering",
    });

    const indexed = await indexer.rebuildIndex();
    expect(indexed).toHaveLength(1);
    expect(indexed[0]?.hasExplicitId).toBe(false);
    expect(indexed[0]?.customProperties).toEqual({
      custom_budget: 42000,
      sponsor: "Engineering",
    });
    // Reading/indexing never touches the file on disk
    expect(app.vault.modifiedFiles).toEqual([]);

    // Edit project metadata
    const updated = await service.updateProject(indexed[0]!.id, {
      status: "active",
      priority: "high",
      description: "Modernized safely",
      progress: 50,
    });

    expect(updated.hasExplicitId).toBe(true);
    expect(updated.status).toBe("active");
    expect(updated.progress).toBe(50);
    expect(updated.customProperties).toEqual({
      custom_budget: 42000,
      sponsor: "Engineering",
    });

    const persistedFm = app.metadataCache.getFileCache(file)?.frontmatter;
    expect(persistedFm?.custom_budget).toBe(42000);
    expect(persistedFm?.sponsor).toBe("Engineering");
    expect(persistedFm?.status).toBe("active");
    expect(persistedFm?.project_forge_id).toBe(updated.id);
  });

  it("updates index reactively on rename and delete and resolves related notes", async () => {
    const { app, indexer, service } = setupCore();

    const file = await app.vault.create("Projects/Alpha.md", "# Alpha\n");
    app.metadataCache.setFrontmatter(file.path, {
      type: "project",
      project_forge_id: "pf-aaaa1111",
      project_name: "Alpha",
    });
    app.metadataCache.resolvedLinks = {
      "Projects/Alpha.md": { "Research/Market.md": 1 },
      "Meetings/2027-01-12.md": { "Projects/Alpha.md": 1 },
    };

    await indexer.rebuildIndex();
    const alpha = service.getProjectById("pf-aaaa1111");
    expect(alpha?.relatedNotePaths).toEqual([
      "Meetings/2027-01-12.md",
      "Research/Market.md",
    ]);

    // Simulate file rename
    await app.vault.rename(file, "Projects/Alpha Renamed.md");
    const renamedFile = app.vault.getAbstractFileByPath(
      "Projects/Alpha Renamed.md",
    )!;
    app.metadataCache.setFrontmatter(renamedFile.path, {
      type: "project",
      project_forge_id: "pf-aaaa1111",
      project_name: "Alpha",
    });
    await indexer.handleRename(renamedFile as never, "Projects/Alpha.md");

    expect(service.getProjectByPath("Projects/Alpha.md")).toBeNull();
    expect(service.getProjectById("pf-aaaa1111")?.filePath).toBe(
      "Projects/Alpha Renamed.md",
    );

    // Simulate file delete
    indexer.removePath("Projects/Alpha Renamed.md");
    expect(service.getProjectById("pf-aaaa1111")).toBeNull();
    expect(service.getProjects()).toHaveLength(0);
  });

  it("supports custom user template notes with placeholder interpolation", async () => {
    const { app, settings, service } = setupCore();

    await app.vault.create(
      "Templates/MyProject.md",
      "---\ntemplate: true\n---\n\n# {{project_name}}\nLead: {{owner}}\nSummary: {{description}}\n",
    );
    settings.customTemplatePath = "Templates/MyProject.md";

    const created = await service.createProject({
      name: "Custom Note Project",
      owner: "Jordan",
      description: "Uses custom vault template",
      templateId: "custom",
    });

    const createdFile = app.vault.getAbstractFileByPath(created.filePath)!;
    const content = await app.vault.read(createdFile as never);

    expect(content).toContain("# Custom Note Project");
    expect(content).toContain("Lead: Jordan");
    expect(content).toContain("Summary: Uses custom vault template");
    expect(content).not.toContain("template: true");
  });
});
