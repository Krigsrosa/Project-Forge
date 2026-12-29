import { describe, expect, it } from "vitest";
import {
  buildIgnoredLineMask,
  extractBalancedInlineFields,
  findSafeLineByExplicitId,
  normalizeNotePathList,
  sanitizeMarkdownInlineTitle,
} from "../src/core/MarkdownSectionUtils";
import { coerceFrontmatterDate } from "../src/core/ProjectParser";
import {
  deleteTaskFromMarkdown,
  parseTasksFromMarkdown,
  serializeTaskLine,
} from "../src/core/TaskMilestoneParser";
import {
  buildPortfolioProjectMetrics,
  buildPortfolioTimelineLayout,
  resolvePortfolioProjectSpan,
} from "../src/core/PortfolioEngine";
import { getActiveLocale, setActiveLocale, t } from "../src/i18n";
import { serializeExternalLinkLine } from "../src/integrations/ExternalLinkParser";
import { assertHostAllowed } from "../src/integrations/IntegrationAdapter";
import { GoogleDriveIntegrationAdapter } from "../src/integrations/adapters";
import type { ProjectRecord } from "../src/models/types";

describe("Wave 0 & Wave 1: Critical fixes, safety, and i18n", () => {
  it("coerces UTC midnight YAML Date objects without shifting backward in UTC-negative timezones", () => {
    const yamlUtcDate = new Date("2027-03-15T00:00:00.000Z");
    expect(coerceFrontmatterDate(yamlUtcDate)).toBe("2027-03-15");
  });

  it("handles nested wikilinks inside balanced inline fields and preserves wikilink-only task titles", () => {
    const fields = extractBalancedInlineFields(
      "- [ ] Review [report_note:: [[Lab Report 1]]] [owner:: Alice]",
    );
    expect(fields.find((f) => f.key === "report_note")?.value).toBe(
      "[[Lab Report 1]]",
    );

    const md = "## Tasks\n- [ ] [[Write Technical Spec]] [due:: 2027-04-01]\n";
    const tasks = parseTasksFromMarkdown("pf-11111111", md, "medium");
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.title).toBe("Write Technical Spec");
    expect(tasks[0]!.relatedNotes).toContain("Write Technical Spec");
  });

  it("preserves subtask indentation, cleans dangling parent refs, and skips code blocks on delete", () => {
    const md = [
      "---",
      "type: project",
      "---",
      "## Tasks",
      "- [ ] Parent task [id:: pft-aaaa1111]",
      "  - [ ] Child task [id:: pft-bbbb2222] [parent:: pft-aaaa1111] [depends:: pft-aaaa1111]",
      "```markdown",
      "- [ ] Example [id:: pft-aaaa1111] [depends:: pft-aaaa1111]",
      "```",
    ].join("\n");

    const res = deleteTaskFromMarkdown(md, "pft-aaaa1111");
    expect(res.deleted).toBe(true);
    // Child keeps leading 2-space indent and loses parent & depends refs
    expect(res.content).toContain("  - [ ] Child task [id:: pft-bbbb2222]");
    expect(res.content).not.toContain("[parent:: pft-aaaa1111]");
    // Code block example remains untouched
    expect(res.content).toContain(
      "- [ ] Example [id:: pft-aaaa1111] [depends:: pft-aaaa1111]",
    );
  });

  it("escapes regex metacharacters in findSafeLineByExplicitId and ignores tilde fences", () => {
    const lines = [
      "~~~",
      "- [ ] Inside fence [id:: pft-12345678]",
      "~~~",
      "- [ ] Real task [id:: pft-12345678]",
    ];
    const mask = buildIgnoredLineMask(lines);
    expect(mask[0]).toBe(true);
    expect(mask[1]).toBe(true);
    expect(mask[2]).toBe(true);
    expect(mask[3]).toBe(false);
    expect(findSafeLineByExplicitId(lines, ".*")).toBe(-1);
    expect(findSafeLineByExplicitId(lines, "pft-12345678")).toBe(3);
  });

  it("sanitizes multiline/token-injected titles and preserves commas in note paths", () => {
    expect(
      sanitizeMarkdownInlineTitle("Line1\nLine2 [due:: 2020-01-01]"),
    ).not.toContain("\n");
    expect(
      normalizeNotePathList(["Report 2026, Q1", "[[Specs, Final|Final]]"]),
    ).toEqual(["Report 2026, Q1", "Specs, Final"]);

    const serialized = serializeTaskLine({
      id: "pft-12345678",
      projectId: "pf-12345678",
      title: "Clean\nTitle",
      description: "",
      status: "todo",
      priority: "medium",
      startDate: null,
      dueDate: null,
      completedDate: null,
      progress: 0,
      owner: "",
      dependencies: [],
      relatedNotes: [],
    });
    expect(serialized).not.toContain("\n");
  });

  it("encodes parentheses in external link URLs and blocks Google Drive query injection & private hosts", async () => {
    const line = serializeExternalLinkLine({
      id: "pfl-12345678",
      projectId: "pf-12345678",
      label: "Alloy Wiki",
      url: "https://en.wikipedia.org/wiki/Steel_(alloy)",
      kind: "url",
      provider: "generic",
      externalRef: "",
      notes: "",
    });
    expect(line).toContain("https://en.wikipedia.org/wiki/Steel_%28alloy%29");

    // SSRF / loopback protection
    expect(() =>
      assertHostAllowed("https://127.0.0.1/api", [], "https://127.0.0.1"),
    ).toThrow();
    expect(() =>
      assertHostAllowed("https://localhost/api", [], "https://localhost"),
    ).toThrow();

    // Google Drive query injection rejected
    const drive = new GoogleDriveIntegrationAdapter();
    await expect(
      drive.fetchExternalItems(
        {
          config: {
            enabled: true,
            consentGranted: true,
            consentGrantedAt: "2027-01-01T00:00:00.000Z",
            permissions: ["read:items"],
            options: {},
          },
          token: "session-token",
          http: async () => ({ status: 200, text: "", json: { files: [] } }),
        },
        "' or '1'='1",
      ),
    ).rejects.toThrow(/invalid characters/i);
  });

  it("does not fabricate endDate = startDate for startDate-only projects and clamps extreme timeline outliers", () => {
    const proj: ProjectRecord = {
      id: "pf-11111111",
      filePath: "Projects/Ongoing.md",
      basename: "Ongoing",
      folderPath: "Projects",
      name: "Ongoing R&D",
      description: "",
      category: "R&D",
      status: "active",
      priority: "medium",
      startDate: "2027-01-01",
      endDate: null,
      progress: null,
      progressMode: "auto",
      owner: "Alex",
      tags: [],
      customProperties: {},
      modifiedAt: 0,
      hasExplicitId: true,
      taskSummary: { total: 0, completed: 0, open: 0 },
      milestoneSummary: { total: 0, achieved: 0, upcoming: 0 },
      relatedNotePaths: [],
    };
    const span = resolvePortfolioProjectSpan(proj, [], []);
    expect(span.startDate).toBe("2027-01-01");
    expect(span.endDate).toBeNull();

    const outlierProj: ProjectRecord = { ...proj, endDate: "2099-01-01" };
    const metrics = buildPortfolioProjectMetrics(
      [outlierProj],
      new Map(),
      new Map(),
      [],
      "2027-01-15",
    );
    const outlierLayout = buildPortfolioTimelineLayout(metrics, new Map(), {
      scale: "month",
      zoom: 1,
      groupBy: "none",
      statusOrder: [],
      priorityOrder: [],
      todayIso: "2027-01-15",
    });
    expect(outlierLayout.totalDays).toBeLessThanOrEqual(1825);
  });

  it("translates messages in en, pt-BR, and es with parameter interpolation", () => {
    setActiveLocale("pt-BR");
    expect(getActiveLocale()).toBe("pt-BR");
    expect(t("bulk.selected", { count: 3 })).toBe("3 selecionada(s)");
    expect(t("myDay.title", undefined, "es")).toBe("Mi Día y Enfoque Semanal");
    setActiveLocale("en");
    expect(t("myDay.title")).toBe("My Day & Weekly Focus");
  });
});
