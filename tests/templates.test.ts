import { describe, expect, it } from "vitest";
import {
  BUILTIN_PROJECT_TEMPLATES,
  getBuiltInTemplate,
  renderTemplateBody,
  stripLeadingFrontmatter,
} from "../src/core/templates";

describe("project templates", () => {
  it("resolves built-in templates and falls back safely to standard", () => {
    expect(BUILTIN_PROJECT_TEMPLATES.length).toBeGreaterThanOrEqual(3);
    expect(getBuiltInTemplate("minimal").id).toBe("minimal");
    expect(getBuiltInTemplate("research").id).toBe("research");
    expect(getBuiltInTemplate("does-not-exist").id).toBe("standard");
  });

  it("renders placeholders while leaving unknown tokens untouched", () => {
    const rendered = renderTemplateBody(
      "# {{project_name}}\nOwner: {{ owner }}\nUnknown: {{custom_token}}",
      {
        project_name: "Apollo",
        description: "Launch plan",
        status: "active",
        priority: "high",
        start_date: "2027-01-10",
        end_date: "2027-06-30",
        owner: "Alex",
      },
    );

    expect(rendered).toBe("# Apollo\nOwner: Alex\nUnknown: {{custom_token}}");
  });

  it("strips leading YAML frontmatter from custom user templates", () => {
    const templateWithFm = `---
type: template
author: user
---

# {{project_name}}

Custom section`;

    expect(stripLeadingFrontmatter(templateWithFm)).toBe(
      "# {{project_name}}\n\nCustom section",
    );
    expect(stripLeadingFrontmatter("# Plain note")).toBe("# Plain note");
  });
});
