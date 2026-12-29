import { describe, expect, it } from "vitest";
import {
  generateForgeId,
  generateMilestoneId,
  generateProjectId,
  generateTaskId,
  isValidForgeId,
} from "../src/utils/identifiers";

describe("identifier utilities", () => {
  it("generates valid prefixed IDs for projects, tasks, and milestones", () => {
    const projectId = generateProjectId();
    const taskId = generateTaskId();
    const milestoneId = generateMilestoneId();

    expect(isValidForgeId(projectId, "pf")).toBe(true);
    expect(isValidForgeId(taskId, "pft")).toBe(true);
    expect(isValidForgeId(milestoneId, "pfm")).toBe(true);

    expect(isValidForgeId(projectId, "pft")).toBe(false);
    expect(isValidForgeId(taskId, "pf")).toBe(false);
  });

  it("generates collision-resistant unique identifiers", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 200; i++) {
      ids.add(generateProjectId());
    }
    expect(ids.size).toBe(200);
  });

  it("clamps requested length to safe bounds", () => {
    const shortId = generateForgeId("pf", 2);
    const longId = generateForgeId("pf", 100);

    expect(shortId.length).toBe("pf-".length + 4);
    expect(longId.length).toBe("pf-".length + 32);
    expect(isValidForgeId(shortId, "pf")).toBe(true);
    expect(isValidForgeId(longId, "pf")).toBe(true);
  });

  it("rejects malformed or non-string identifiers", () => {
    expect(isValidForgeId("")).toBe(false);
    expect(isValidForgeId("pf-")).toBe(false);
    expect(isValidForgeId("pf-12")).toBe(false);
    expect(isValidForgeId("PF-abcd1234")).toBe(false);
    expect(isValidForgeId("unknown-abcd1234")).toBe(false);
    expect(isValidForgeId("pf-abc_1234")).toBe(false);
    expect(isValidForgeId(null)).toBe(false);
    expect(isValidForgeId(12345)).toBe(false);
  });
});
