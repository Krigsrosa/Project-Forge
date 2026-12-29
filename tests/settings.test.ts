import { describe, expect, it } from "vitest";
import { SETTINGS_SCHEMA_VERSION } from "../src/models/types";
import {
  createDefaultSettings,
  DEFAULT_PROPERTY_MAPPING,
  normalizeSettings,
} from "../src/settings/defaults";

describe("settings defaults and normalization", () => {
  it("returns clean default settings when persisted data is null or invalid", () => {
    expect(normalizeSettings(null)).toEqual(createDefaultSettings());
    expect(normalizeSettings(undefined)).toEqual(createDefaultSettings());
    expect(normalizeSettings("corrupted")).toEqual(createDefaultSettings());
    expect(normalizeSettings([1, 2, 3])).toEqual(createDefaultSettings());
  });

  it("merges partial persisted settings without discarding user choices", () => {
    const settings = normalizeSettings({
      managedFolders: ["/Projects/", "Work\\Active", "Projects"],
      excludedFolders: ["Templates/"],
      projectTypeValue: "initiative",
      defaultStatus: "active",
      openViewOnStartup: true,
      propertyMapping: {
        status: "project_status",
        owner: "lead",
      },
    });

    expect(settings.settingsVersion).toBe(SETTINGS_SCHEMA_VERSION);
    expect(settings.managedFolders).toEqual(["Projects", "Work/Active"]);
    expect(settings.excludedFolders).toEqual(["Templates"]);
    expect(settings.projectTypeValue).toBe("initiative");
    expect(settings.defaultStatus).toBe("active");
    expect(settings.defaultPriority).toBe("medium");
    expect(settings.openViewOnStartup).toBe(true);
    expect(settings.propertyMapping.status).toBe("project_status");
    expect(settings.propertyMapping.owner).toBe("lead");
    expect(settings.propertyMapping.id).toBe(DEFAULT_PROPERTY_MAPPING.id);
  });

  it("falls back safely when custom property mapping has colliding keys", () => {
    const settings = normalizeSettings({
      propertyMapping: {
        startDate: "same_key",
        endDate: "same_key",
      },
    });

    expect(settings.propertyMapping).toEqual(DEFAULT_PROPERTY_MAPPING);
  });

  it("ensures defaultStatus and defaultPriority exist in their available lists", () => {
    const settings = normalizeSettings({
      availableStatuses: ["backlog", "doing", "done"],
      defaultStatus: "nonexistent",
      availablePriorities: ["p1", "p2"],
      defaultPriority: "high",
    });

    expect(settings.defaultStatus).toBe("backlog");
    expect(settings.defaultPriority).toBe("p1");
  });

  it("preserves newer schema versions defensively on downgrade", () => {
    const settings = normalizeSettings({
      settingsVersion: SETTINGS_SCHEMA_VERSION + 2,
    });
    expect(settings.settingsVersion).toBe(SETTINGS_SCHEMA_VERSION + 2);
  });

  it("normalizes custom categories, status workflows, saved portfolio filters, and upcoming window", () => {
    const settings = normalizeSettings({
      availableStatuses: ["Idea", "In Delivery", "Done"],
      availableCategories: ["Product", "Product", " Research "],
      statusWorkflow: [
        {
          status: "Idea",
          phase: "planned",
          nextStatuses: ["In Delivery", "Unknown"],
        },
        { status: "In Delivery", phase: "active", nextStatuses: ["Done"] },
      ],
      savedPortfolioFilters: [
        {
          id: "flt-1",
          name: "At Risk Product",
          filter: { category: "Product", atRiskOnly: true },
          groupBy: "status",
          sort: { field: "progress", direction: "desc" },
        },
        { id: "", name: "Invalid" },
      ],
      portfolioUpcomingWindowDays: 60,
    });

    expect(settings.availableCategories).toEqual(["Product", "Research"]);
    expect(settings.statusWorkflow).toEqual([
      { status: "Idea", phase: "planned", nextStatuses: ["In Delivery"] },
      { status: "In Delivery", phase: "active", nextStatuses: ["Done"] },
      { status: "Done", phase: "completed", nextStatuses: [] },
    ]);
    expect(settings.savedPortfolioFilters).toHaveLength(1);
    expect(settings.savedPortfolioFilters[0]?.name).toBe("At Risk Product");
    expect(settings.savedPortfolioFilters[0]?.filter.atRiskOnly).toBe(true);
    expect(settings.portfolioUpcomingWindowDays).toBe(60);
  });
});
