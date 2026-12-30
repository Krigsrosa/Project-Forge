import { describe, expect, it } from "vitest";
import { App as ObsidianApp } from "obsidian";
import { EventBus } from "../src/core/EventBus";
import {
  buildUnifiedProjectGallery,
  deleteGalleryItemFromMarkdown,
  detectGalleryItemKind,
  getFileExtensionLabel,
  parseGalleryFromMarkdown,
  serializeGalleryLine,
  upsertGalleryItemInMarkdown,
} from "../src/core/GalleryParser";
import { KnowledgeService } from "../src/core/KnowledgeService";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { ProjectService } from "../src/core/ProjectService";
import { createDefaultSettings } from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import { MarkdownRepository } from "../src/storage/MarkdownRepository";
import type { DecisionRecord, LabTestRecord } from "../src/models/types";

describe("Project Dashboard Gallery", () => {
  it("detects image vs document kinds and formats extension labels", () => {
    expect(detectGalleryItemKind("references/micrograph.png")).toBe("image");
    expect(detectGalleryItemKind("references/diagram.SVG")).toBe("image");
    expect(detectGalleryItemKind("documentation/report.pdf")).toBe("document");
    expect(detectGalleryItemKind("documentation/data.xlsx")).toBe("document");
    expect(getFileExtensionLabel("documentation/report.pdf")).toBe("PDF");
    expect(getFileExtensionLabel("README")).toBe("FILE");
  });

  it("parses, serializes, upserts, and deletes ## Gallery entries cleanly", () => {
    const line = serializeGalleryLine({
      id: "pfg-11111111",
      projectId: "pf-proj0001",
      filePath: "Projects/Alloy/references/curve.svg",
      kind: "image",
      caption: "Batch B Curve",
    });
    expect(line).toBe(
      "- ![[Projects/Alloy/references/curve.svg]] [id:: pfg-11111111] [kind:: image] [caption:: Batch B Curve]",
    );

    const md = upsertGalleryItemInMarkdown("# Alloy\n\n## Overview\nText\n", {
      id: "pfg-11111111",
      projectId: "pf-proj0001",
      filePath: "Projects/Alloy/references/curve.svg",
      kind: "image",
      caption: "Batch B Curve",
    });
    expect(md).toContain("## Gallery");

    const parsed = parseGalleryFromMarkdown("pf-proj0001", md);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.filePath).toBe("Projects/Alloy/references/curve.svg");
    expect(parsed[0]!.caption).toBe("Batch B Curve");

    const removed = deleteGalleryItemFromMarkdown(md, "pfg-11111111");
    expect(removed.deleted).toBe(true);
    expect(parseGalleryFromMarkdown("pf-proj0001", removed.content)).toHaveLength(
      0,
    );
  });

  it("aggregates and deduplicates Gallery, Decision, and Lab Test attachments", () => {
    const galleryItems = parseGalleryFromMarkdown(
      "pf-proj0001",
      [
        "## Gallery",
        "- ![[Projects/Alloy/references/curve.svg]] [id:: pfg-aaaa1111] [kind:: image] [caption:: Tensile Curve]",
        "- [[Projects/Alloy/documentation/Spec.pdf]] [id:: pfg-bbbb2222] [kind:: document]",
      ].join("\n"),
    );

    const decisions: DecisionRecord[] = [
      {
        id: "pfd-11111111",
        projectId: "pf-proj0001",
        title: "Approve Batch B",
        date: "2027-01-10",
        context: "",
        relatedTasks: [],
        relatedNotes: [],
        attachments: [
          "Projects/Alloy/references/curve.svg",
          "Projects/Alloy/documentation/Decision-Memo.docx",
        ],
        lineIndex: 10,
        hasExplicitId: true,
      },
    ];

    const labTests: LabTestRecord[] = [
      {
        id: "pflt-11111111",
        projectId: "pf-proj0001",
        code: "LAB-2026-102",
        title: "ASTM E8 Tensile",
        status: "completed",
        startDate: "2027-01-01",
        expectedEndDate: "2027-01-10",
        actualEndDate: "2027-01-09",
        reportNote: "",
        reportAttachments: [
          "Projects/Alloy/references/curve.svg",
          "Projects/Alloy/documentation/Lab-Report.pdf",
        ],
        notes: "",
        lineIndex: 20,
        hasExplicitId: true,
      },
    ];

    const unified = buildUnifiedProjectGallery(
      galleryItems,
      decisions,
      labTests,
    );

    // 4 unique files total (curve.svg deduplicated across all 3 sources)
    expect(unified).toHaveLength(4);
    const curve = unified.find((i) => i.fileName === "curve.svg")!;
    expect(curve.kind).toBe("image");
    expect(curve.galleryId).toBe("pfg-aaaa1111");
    expect(curve.sources.map((s) => s.kind)).toEqual([
      "gallery",
      "decision",
      "lab",
    ]);

    const labPdf = unified.find((i) => i.fileName === "Lab-Report.pdf")!;
    expect(labPdf.kind).toBe("document");
    expect(labPdf.galleryId).toBeNull();
    expect(labPdf.sources[0]!.label).toBe("Lab: LAB-2026-102");
  });

  it("supports KnowledgeService addGalleryItem, getUnifiedGallery, and removeGalleryItem", async () => {
    const app = new ObsidianApp();
    const settings = createDefaultSettings();
    const eventBus = new EventBus();
    const fmRepo = new FrontmatterRepository(app);
    const mdRepo = new MarkdownRepository(app);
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

    const project = await projectService.createProject({
      name: "Gallery Demo",
      templateId: "minimal",
    });

    const added = await knowledgeService.addGalleryItem(project.id, {
      filePath: "Projects/Gallery Demo/references/chart.png",
      caption: "Main chart",
    });
    expect(added.id).toMatch(/^pfg-/);
    expect(knowledgeService.getUnifiedGallery(project.id)).toHaveLength(1);

    const removed = await knowledgeService.removeGalleryItem(
      project.id,
      added.id,
    );
    expect(removed).toBe(true);
    expect(knowledgeService.getUnifiedGallery(project.id)).toHaveLength(0);
  });
});
