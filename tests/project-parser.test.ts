import { describe, expect, it } from "vitest";
import {
  buildProjectNoteMarkdown,
  extractMilestoneSummaryFromContent,
  extractTaskSummaryFromContent,
  filterAndSortProjects,
  getEffectiveProgress,
  isPathInScope,
  isProjectFrontmatter,
  parseProjectFromFrontmatter,
  sanitizeFileName,
} from "../src/core/ProjectParser";
import {
  createDefaultSettings,
  DEFAULT_PROPERTY_MAPPING,
} from "../src/settings/defaults";

describe("ProjectParser", () => {
  it("evaluates managed and excluded folder scopes accurately", () => {
    expect(isPathInScope("Projects/Alpha.md", [], [])).toBe(true);
    expect(isPathInScope("Templates/Proj.md", [], ["Templates"])).toBe(false);
    expect(isPathInScope("Projects/Alpha.md", ["Projects"], [])).toBe(true);
    expect(isPathInScope("Notes/Other.md", ["Projects"], [])).toBe(false);
    expect(
      isPathInScope(
        "Projects/Archive/Old.md",
        ["Projects"],
        ["Projects/Archive"],
      ),
    ).toBe(false);
  });

  it("recognizes projects by configured type or valid pf-* ID", () => {
    const settings = createDefaultSettings();

    expect(isProjectFrontmatter({ type: "project" }, settings)).toBe(true);
    expect(isProjectFrontmatter({ type: "PROJECT" }, settings)).toBe(true);
    expect(
      isProjectFrontmatter({ project_forge_id: "pf-abc12345" }, settings),
    ).toBe(true);
    expect(isProjectFrontmatter({ type: "meeting" }, settings)).toBe(false);
    expect(isProjectFrontmatter(null, settings)).toBe(false);
  });

  it("parses frontmatter with custom property mapping and preserves custom properties", () => {
    const settings = createDefaultSettings();
    settings.propertyMapping.status = "proj_status";
    settings.propertyMapping.owner = "lead";

    const record = parseProjectFromFrontmatter(
      "Work/Apollo.md",
      "Apollo",
      {
        type: "project",
        project_forge_id: "pf-1234abcd",
        project_name: "Project Apollo",
        description: "Core rewrite",
        proj_status: "active",
        priority: "high",
        start_date: "2027-01-10",
        end_date: "2027-06-30",
        progress: 40,
        lead: "Maria",
        tags: ["#project", "web", "web"],
        budget: 25000,
        client_code: "ACME",
      },
      settings,
    );

    expect(record).not.toBeNull();
    expect(record?.id).toBe("pf-1234abcd");
    expect(record?.hasExplicitId).toBe(true);
    expect(record?.name).toBe("Project Apollo");
    expect(record?.status).toBe("active");
    expect(record?.owner).toBe("Maria");
    expect(record?.tags).toEqual(["project", "web"]);
    expect(record?.customProperties).toEqual({
      budget: 25000,
      client_code: "ACME",
    });
  });

  it("derives non-destructive fallback ID for legacy project notes without project_forge_id", () => {
    const settings = createDefaultSettings();
    const record = parseProjectFromFrontmatter(
      "Legacy/Old Project.md",
      "Old Project",
      { type: "project", status: "active" },
      settings,
    );

    expect(record).not.toBeNull();
    expect(record?.hasExplicitId).toBe(false);
    expect(record?.id).toMatch(/^pf-[a-z0-9]{8}$/);
    expect(record?.name).toBe("Old Project");
  });

  it("extracts task and milestone summaries while ignoring fenced code blocks", () => {
    const markdown = `---
type: project
---

# Sample

## Tasks
- [x] Setup repo
- [ ] Write docs
- [X] Add tests

\`\`\`markdown
- [ ] Not a real task inside code block
\`\`\`

## Milestones
- [x] Kickoff
- [ ] Beta release
- Public launch

## Notes
- [ ] Follow-up action outside milestones
`;

    expect(extractTaskSummaryFromContent(markdown)).toEqual({
      total: 4,
      completed: 2,
      open: 2,
    });
    expect(extractMilestoneSummaryFromContent(markdown)).toEqual({
      total: 3,
      achieved: 1,
      upcoming: 2,
    });
  });

  it("computes effective progress preferring manual YAML progress over task ratio", () => {
    const settings = createDefaultSettings();
    const manual = parseProjectFromFrontmatter(
      "A.md",
      "A",
      { type: "project", progress: 75 },
      settings,
      { taskSummary: { total: 4, completed: 1, open: 3 } },
    )!;
    const derived = parseProjectFromFrontmatter(
      "B.md",
      "B",
      { type: "project" },
      settings,
      { taskSummary: { total: 4, completed: 1, open: 3 } },
    )!;

    expect(getEffectiveProgress(manual)).toBe(75);
    expect(getEffectiveProgress(derived)).toBe(25);
  });

  it("sanitizes filenames and serializes clean YAML frontmatter", () => {
    expect(sanitizeFileName("Q1: Launch / Beta?")).toBe("Q1- Launch - Beta-");
    expect(sanitizeFileName("   ")).toBe("Untitled Project");

    const md = buildProjectNoteMarkdown(
      {
        type: "project",
        id: "pf-abcd1234",
        name: "Launch Plan",
        description: "Release v1",
        status: "active",
        priority: "high",
        startDate: "2027-01-10",
        endDate: "2027-03-01",
        progress: 20,
        owner: "Alex",
        tags: ["project", "release"],
      },
      DEFAULT_PROPERTY_MAPPING,
      "# Launch Plan\n",
    );

    expect(md).toContain('project_forge_id: "pf-abcd1234"');
    expect(md).toContain("start_date: 2027-01-10");
    expect(md).toContain("progress: 20");
    expect(md).toContain('  - "release"');
    expect(md).toContain("# Launch Plan");
  });

  it("filters and sorts projects consistently", () => {
    const settings = createDefaultSettings();
    const p1 = parseProjectFromFrontmatter(
      "Alpha.md",
      "Alpha",
      {
        type: "project",
        project_forge_id: "pf-1111aaaa",
        project_name: "Alpha",
        status: "active",
        priority: "high",
        start_date: "2027-03-01",
        owner: "Alice",
        tags: ["web"],
      },
      settings,
    )!;
    const p2 = parseProjectFromFrontmatter(
      "Beta.md",
      "Beta",
      {
        type: "project",
        project_forge_id: "pf-2222bbbb",
        project_name: "Beta",
        status: "planned",
        priority: "low",
        start_date: "2027-01-15",
        owner: "Bob",
        tags: ["mobile"],
      },
      settings,
    )!;

    expect(
      filterAndSortProjects([p1, p2], { search: "alice" }).map((p) => p.name),
    ).toEqual(["Alpha"]);
    expect(
      filterAndSortProjects([p1, p2], { status: "planned" }).map((p) => p.name),
    ).toEqual(["Beta"]);
    expect(
      filterAndSortProjects(
        [p1, p2],
        {},
        { field: "startDate", direction: "asc" },
      ).map((p) => p.name),
    ).toEqual(["Beta", "Alpha"]);
    expect(
      filterAndSortProjects(
        [p1, p2],
        {},
        { field: "priority", direction: "desc" },
      ).map((p) => p.name),
    ).toEqual(["Alpha", "Beta"]);
  });
});
