import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { App as ObsidianApp } from "obsidian";
import { generateAutomatedStatusSummary } from "../src/automation/KnowledgeAutomationEngine";
import { EventBus } from "../src/core/EventBus";
import { computeGanttLayout } from "../src/core/GanttEngine";
import { buildKanbanBoard } from "../src/core/KanbanCalendarEngine";
import {
  buildPortfolioProjectMetrics,
  buildPortfolioSummary,
} from "../src/core/PortfolioEngine";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { createDefaultSettings } from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import type { App as MockApp } from "./__mocks__/obsidian";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (entry.isFile() && full.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("Phase 10: Release Readiness — Performance Benchmarks & Security/Compliance Audit", () => {
  it("indexes and queries a large vault (200 projects, 2,000 tasks, 400 milestones) within strict latency budgets", async () => {
    const obsidianApp = new ObsidianApp();
    const app = obsidianApp as unknown as MockApp;
    const settings = createDefaultSettings();
    const eventBus = new EventBus();
    const fmRepo = new FrontmatterRepository(obsidianApp);
    const indexer = new ProjectIndexer(fmRepo, eventBus, () => settings);

    const projectCount = 200;
    const tasksPerProject = 10;

    for (let p = 0; p < projectCount; p++) {
      const id = `pf-bench${String(p).padStart(3, "0")}`;
      const name = `Benchmark Project ${p}`;
      const filePath = `Projects/${name}/${name}.md`;
      const taskLines: string[] = [];
      for (let t = 0; t < tasksPerProject; t++) {
        const tid = `pft-${String(p).padStart(3, "0")}t${String(t).padStart(3, "0")}`;
        const status =
          t < 4 ? "done" : t < 7 ? "in-progress" : t === 7 ? "blocked" : "todo";
        const mark = status === "done" ? "x" : " ";
        const cat = t % 3 === 0 ? "lab" : t % 3 === 1 ? "analysis" : "task";
        const dep =
          t > 0
            ? ` [depends:: pft-${String(p).padStart(3, "0")}t${String(t - 1).padStart(3, "0")}]`
            : "";
        taskLines.push(
          `- [${mark}] Deliverable ${t} for ${name} [id:: ${tid}] [status:: ${status}] [category:: ${cat}] [priority:: high] [start:: 2027-01-${String((t % 20) + 1).padStart(2, "0")}] [due:: 2027-02-${String((t % 20) + 5).padStart(2, "0")}] [progress:: ${status === "done" ? 100 : 40}]${dep}`,
        );
      }

      const md = [
        "---",
        "type: project",
        `id: ${id}`,
        `name: ${name}`,
        "status: active",
        "priority: high",
        "start_date: 2027-01-01",
        "end_date: 2027-06-30",
        "---",
        `# ${name}`,
        "",
        "## Tasks",
        "",
        ...taskLines,
        "",
        "## Milestones",
        "",
        `- [x] Kickoff ${p} [id:: pfm-${String(p).padStart(4, "0")}a] [status:: achieved] [planned:: 2027-01-15] [actual:: 2027-01-14]`,
        `- [ ] Launch ${p} [id:: pfm-${String(p).padStart(4, "0")}b] [status:: planned] [planned:: 2027-05-15]`,
      ].join("\n");

      await app.vault.create(filePath, md);
      app.metadataCache.setFrontmatter(filePath, {
        type: "project",
        id,
        name,
        status: "active",
        priority: "high",
        start_date: "2027-01-01",
        end_date: "2027-06-30",
      });
    }

    const t0 = performance.now();
    const indexed = await indexer.rebuildIndex();
    const indexMs = performance.now() - t0;

    expect(indexed).toHaveLength(projectCount);
    expect(indexer.getAllTasks()).toHaveLength(projectCount * tasksPerProject);
    expect(indexer.getAllMilestones()).toHaveLength(projectCount * 2);
    expect(indexMs).toBeLessThan(3000);

    const tasksByProject = new Map(
      indexed.map((proj) => [proj.id, indexer.getTasksByProjectId(proj.id)]),
    );
    const milestonesByProject = new Map(
      indexed.map((proj) => [
        proj.id,
        indexer.getMilestonesByProjectId(proj.id),
      ]),
    );

    const t1 = performance.now();
    const portfolioMetrics = buildPortfolioProjectMetrics(
      indexed,
      tasksByProject,
      milestonesByProject,
      settings.statusWorkflow,
      "2027-02-01",
      settings.portfolioUpcomingWindowDays,
    );
    const portfolioSummary = buildPortfolioSummary(
      portfolioMetrics,
      settings.statusWorkflow,
    );
    const portfolioMs = performance.now() - t1;
    expect(portfolioSummary.totalProjects).toBe(projectCount);
    expect(portfolioMs).toBeLessThan(1000);

    const firstProj = indexed[0]!;
    const firstTasks = tasksByProject.get(firstProj.id)!;
    const firstMilestones = milestonesByProject.get(firstProj.id)!;

    const t2 = performance.now();
    const gantt = computeGanttLayout(firstProj, firstTasks, firstMilestones, {
      scale: "week",
      groupBy: "none",
      todayIso: "2027-02-01",
    });
    const kanban = buildKanbanBoard(
      indexer.getAllTasks(),
      settings.kanbanColumns,
      {},
      settings.availablePriorities,
    );
    const summary = generateAutomatedStatusSummary({
      project: firstProj,
      tasks: firstTasks,
      milestones: firstMilestones,
      decisions: [],
      risks: [],
      issues: [],
      labTests: [],
      todayIso: "2027-02-01",
    });
    const viewsMs = performance.now() - t2;

    expect(gantt.rows.length).toBeGreaterThan(0);
    expect(kanban.totalVisibleTasks).toBe(projectCount * tasksPerProject);
    expect(summary.markdown).toContain(firstProj.name);
    expect(viewsMs).toBeLessThan(1000);
  });

  it("passes Obsidian manifest, zero-dependency, mobile-compatibility, and security static audit", () => {
    const rootDir = process.cwd();
    const manifest = JSON.parse(
      fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"),
    ) as Record<string, unknown>;
    const pkg = JSON.parse(
      fs.readFileSync(path.join(rootDir, "package.json"), "utf8"),
    ) as Record<string, unknown>;

    expect(manifest.id).toBe("project-forge");
    expect(manifest.name).toBe("Project Forge");
    expect(manifest.isDesktopOnly).toBe(false);
    expect(typeof manifest.version).toBe("string");
    expect(typeof manifest.minAppVersion).toBe("string");
    expect(pkg.dependencies).toBeUndefined();

    const forbiddenPatterns: Array<{ name: string; regex: RegExp }> = [
      { name: "innerHTML", regex: /\.innerHTML\s*=/ },
      { name: "outerHTML", regex: /\.outerHTML\s*=/ },
      { name: "eval", regex: /\beval\s*\(/ },
      { name: "new Function", regex: /\bnew\s+Function\s*\(/ },
      { name: "window.prompt", regex: /\bwindow\.prompt\s*\(/ },
      { name: "document.write", regex: /\bdocument\.write\s*\(/ },
      {
        name: "Node-only import",
        regex: /from\s+["'](?:node:)?(?:fs|path|os|child_process)["']/,
      },
      { name: "direct fetch()", regex: /\bfetch\s*\(/ },
    ];

    const srcFiles = collectSourceFiles(path.join(rootDir, "src"));
    expect(srcFiles.length).toBeGreaterThan(20);

    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf8");
      for (const check of forbiddenPatterns) {
        expect(
          check.regex.test(content),
          `Forbidden pattern "${check.name}" found in ${path.relative(rootDir, file)}`,
        ).toBe(false);
      }
    }
  });
});
