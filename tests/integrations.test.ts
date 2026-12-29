import { describe, expect, it, vi } from "vitest";
import { App as ObsidianApp } from "obsidian";
import { EventBus } from "../src/core/EventBus";
import { ProjectIndexer } from "../src/core/ProjectIndexer";
import { ProjectService } from "../src/core/ProjectService";
import { parseTasksFromMarkdown } from "../src/core/TaskMilestoneParser";
import { createBuiltInIntegrationAdapters } from "../src/integrations/adapters";
import { CredentialStore } from "../src/integrations/CredentialStore";
import {
  detectProviderFromUrl,
  extractExternalRefFromUrl,
  parseExternalLinksFromMarkdown,
  suggestKindFromUrl,
  validateAndSanitizeExternalUrl,
} from "../src/integrations/ExternalLinkParser";
import { ExternalLinkService } from "../src/integrations/ExternalLinkService";
import {
  assertHostAllowed,
  IntegrationRegistry,
  type IntegrationAdapter,
  type IntegrationHttpClient,
} from "../src/integrations/IntegrationAdapter";
import type { ProjectForgeSettings } from "../src/models/types";
import {
  createDefaultSettings,
  normalizeSettings,
} from "../src/settings/defaults";
import { FrontmatterRepository } from "../src/storage/FrontmatterRepository";
import { MarkdownRepository } from "../src/storage/MarkdownRepository";

function createHarness() {
  const app = new ObsidianApp();
  let settings: ProjectForgeSettings = createDefaultSettings();
  const eventBus = new EventBus();
  const frontmatterRepo = new FrontmatterRepository(app);
  const markdownRepo = new MarkdownRepository(app);
  const indexer = new ProjectIndexer(frontmatterRepo, eventBus, () => settings);
  const projectService = new ProjectService(
    frontmatterRepo,
    indexer,
    eventBus,
    () => settings,
  );
  const externalLinkService = new ExternalLinkService(markdownRepo, indexer);
  const credentialStore = new CredentialStore();

  return {
    app,
    getSettings: () => settings,
    setSettings: (next: ProjectForgeSettings) => {
      settings = next;
    },
    indexer,
    projectService,
    externalLinkService,
    credentialStore,
    markdownRepo,
  };
}

describe("ExternalLinkParser & URL safety", () => {
  it("rejects dangerous schemes and URLs containing embedded credentials", () => {
    expect(validateAndSanitizeExternalUrl("").valid).toBe(false);
    expect(validateAndSanitizeExternalUrl("javascript:alert(1)").valid).toBe(
      false,
    );
    expect(
      validateAndSanitizeExternalUrl("data:text/html,<script>1</script>").valid,
    ).toBe(false);
    expect(validateAndSanitizeExternalUrl("vbscript:msgbox(1)").valid).toBe(
      false,
    );
    expect(
      validateAndSanitizeExternalUrl("https://user:secret@github.com/org/repo")
        .valid,
    ).toBe(false);
    expect(
      validateAndSanitizeExternalUrl("https://token@gitlab.com/org/repo").valid,
    ).toBe(false);
  });

  it("accepts safe web, file, Obsidian, Teams, and OneDrive URLs", () => {
    expect(
      validateAndSanitizeExternalUrl(
        "https://github.com/Krigsrosa/Project-Forge",
      ).valid,
    ).toBe(true);
    expect(
      validateAndSanitizeExternalUrl("file:///shared/specs/plan.pdf").valid,
    ).toBe(true);
    expect(
      validateAndSanitizeExternalUrl("obsidian://open?vault=Work").valid,
    ).toBe(true);
    expect(
      validateAndSanitizeExternalUrl("msteams://teams.microsoft.com/l/channel")
        .valid,
    ).toBe(true);
    expect(
      validateAndSanitizeExternalUrl("onedrive://folder/abc123").valid,
    ).toBe(true);
  });

  it("detects providers, link kinds, and external references offline", () => {
    const cases = [
      {
        url: "https://github.com/Krigsrosa/Project-Forge",
        provider: "github",
        kind: "project-ref",
        ref: "Krigsrosa/Project-Forge",
      },
      {
        url: "https://gitlab.com/acme/platform/backend/-/issues",
        provider: "gitlab",
        kind: "project-ref",
        ref: "acme/platform/backend",
      },
      {
        url: "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp",
        provider: "google-drive",
        kind: "cloud-folder",
        ref: "1AbCdEfGhIjKlMnOp",
      },
      {
        url: "https://docs.google.com/document/d/doc_98765/edit",
        provider: "google-drive",
        kind: "document",
        ref: "doc_98765",
      },
      {
        url: "https://contoso.sharepoint.com/sites/Engineering/Shared%20Documents",
        provider: "sharepoint",
        kind: "cloud-folder",
        ref: "sites/Engineering",
      },
      {
        url: "https://tasks.office.com/contoso.com/en-US/Home/Planner/#/plantaskboard?planId=plan-xyz-42",
        provider: "planner",
        kind: "project-ref",
        ref: "plan-xyz-42",
      },
      {
        url: "https://teams.microsoft.com/l/channel/19%3Aabc/General?groupId=team-123",
        provider: "teams",
        kind: "project-ref",
        ref: "team-123",
      },
      {
        url: "https://example.org/docs/roadmap.pdf",
        provider: "generic",
        kind: "document",
        ref: "",
      },
    ] as const;

    for (const c of cases) {
      const provider = detectProviderFromUrl(c.url);
      expect(provider).toBe(c.provider);
      expect(suggestKindFromUrl(c.url, provider)).toBe(c.kind);
      expect(extractExternalRefFromUrl(c.url, provider)).toBe(c.ref);
    }
  });

  it("parses plain hand-authored Markdown links under ## Documents and ## External Links without interfering with tasks", () => {
    const md = [
      "---",
      "type: project",
      "project_forge_id: pf-abc12345",
      "project_name: Demo",
      "---",
      "",
      "## Tasks",
      "- [ ] Build parser [id:: pft-11112222]",
      "",
      "## Documents",
      "- [Architecture Spec](https://docs.google.com/document/d/spec123/edit)",
      "",
      "## External Links",
      "- [GitHub Repo](https://github.com/acme/demo) [id:: pfl-12345678] [kind:: project-ref] [provider:: github] [ref:: acme/demo] [notes:: Main source]",
      "- [Bad Link](javascript:alert(1))",
    ].join("\n");

    const links = parseExternalLinksFromMarkdown("pf-abc12345", md);
    expect(links).toHaveLength(2);
    expect(links[0]!.label).toBe("Architecture Spec");
    expect(links[0]!.provider).toBe("google-drive");
    expect(links[0]!.kind).toBe("document");
    expect(links[0]!.hasExplicitId).toBe(false);

    expect(links[1]!.id).toBe("pfl-12345678");
    expect(links[1]!.provider).toBe("github");
    expect(links[1]!.externalRef).toBe("acme/demo");
    expect(links[1]!.notes).toBe("Main source");
    expect(links[1]!.hasExplicitId).toBe(true);

    const tasks = parseTasksFromMarkdown("pf-abc12345", md);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.id).toBe("pft-11112222");
  });
});

describe("ExternalLinkService offline CRUD", () => {
  it("creates, filters, updates, and deletes external links in Markdown", async () => {
    const h = createHarness();
    const project = await h.projectService.createProject({
      name: "Portal",
      templateId: "minimal",
    });

    const ghLink = await h.externalLinkService.createLink(project.id, {
      label: "Portal Repository",
      url: "https://github.com/acme/portal",
      notes: "Source code",
    });
    expect(ghLink.id).toMatch(/^pfl-/);
    expect(ghLink.provider).toBe("github");
    expect(ghLink.kind).toBe("project-ref");
    expect(ghLink.externalRef).toBe("acme/portal");

    const driveLink = await h.externalLinkService.createLink(project.id, {
      label: "Shared Assets",
      url: "https://drive.google.com/drive/folders/folder999",
    });
    expect(driveLink.kind).toBe("cloud-folder");
    expect(driveLink.provider).toBe("google-drive");

    expect(h.externalLinkService.getLinksForProject(project.id)).toHaveLength(
      2,
    );
    expect(
      h.externalLinkService.getAllLinks({
        projectId: project.id,
        provider: "github",
      }),
    ).toHaveLength(1);
    expect(
      h.externalLinkService.getAllLinks({
        kind: "cloud-folder",
        search: "assets",
      }),
    ).toHaveLength(1);

    const updated = await h.externalLinkService.updateLink(
      project.id,
      ghLink.id,
      {
        label: "Portal Monorepo",
        notes: "Updated note",
      },
    );
    expect(updated.id).toBe(ghLink.id);
    expect(updated.label).toBe("Portal Monorepo");
    expect(updated.notes).toBe("Updated note");

    const deleted = await h.externalLinkService.deleteLink(
      project.id,
      driveLink.id,
    );
    expect(deleted).toBe(true);
    expect(h.externalLinkService.getLinksForProject(project.id)).toHaveLength(
      1,
    );

    // Ensure unsafe URLs are rejected on create
    await expect(
      h.externalLinkService.createLink(project.id, {
        label: "Unsafe",
        url: "javascript:void(0)",
      }),
    ).rejects.toThrow();
  });
});

describe("CredentialStore & settings secret stripping", () => {
  it("keeps tokens in memory only and wipes them on clearAll()", () => {
    const store = new CredentialStore();
    expect(store.hasToken("github")).toBe(false);

    store.setToken("github", "  ghp_example_session_only  ");
    expect(store.hasToken("github")).toBe(true);
    expect(store.getToken("github")).toBe("ghp_example_session_only");

    store.clearToken("github");
    expect(store.hasToken("github")).toBe(false);

    store.setToken("gitlab", "glpat_session");
    store.setToken("planner", "ms_bearer_session");
    store.clearAll();
    expect(store.getToken("gitlab")).toBeNull();
    expect(store.getToken("planner")).toBeNull();
  });

  it("strips secret-like option keys during normalizeSettings so credentials never persist in data.json", () => {
    const normalized = normalizeSettings({
      externalIntegrationsEnabled: true,
      integrationConfigs: {
        github: {
          enabled: true,
          consentGranted: true,
          consentGrantedAt: "2027-01-01T00:00:00.000Z",
          permissions: ["read:metadata", "read:items", "invalid:perm"],
          options: {
            defaultOwner: "Krigsrosa",
            accessToken: "must-be-stripped",
            api_key: "must-be-stripped",
            clientSecret: "must-be-stripped",
            password: "must-be-stripped",
            authHeader: "must-be-stripped",
            credentialRef: "must-be-stripped",
          },
        },
      },
    });

    expect(normalized.externalIntegrationsEnabled).toBe(true);
    expect(normalized.integrationConfigs.github?.permissions).toEqual([
      "read:metadata",
      "read:items",
    ]);
    expect(normalized.integrationConfigs.github?.options).toEqual({
      defaultOwner: "Krigsrosa",
    });
  });
});

describe("IntegrationRegistry consent, host allowlist & built-in adapters", () => {
  it("enforces 4-layer opt-in gate and never calls HTTP when blocked", async () => {
    let settings = createDefaultSettings();
    const credentials = new CredentialStore();
    const mockHttp = vi.fn<IntegrationHttpClient>(async () => ({
      status: 200,
      text: "{}",
      json: { login: "octocat" },
    }));

    const registry = new IntegrationRegistry(
      () => settings,
      credentials,
      mockHttp,
    );
    for (const adapter of createBuiltInIntegrationAdapters()) {
      registry.register(adapter);
    }

    // 1. Global disabled
    await expect(registry.testAdapterConnection("github")).rejects.toThrow(
      /External integrations are disabled/i,
    );

    // 2. Global enabled, adapter disabled
    settings = {
      ...settings,
      externalIntegrationsEnabled: true,
    };
    await expect(registry.testAdapterConnection("github")).rejects.toThrow(
      /disabled/i,
    );

    // 3. Adapter enabled, consent NOT granted
    settings = {
      ...settings,
      integrationConfigs: {
        github: {
          enabled: true,
          consentGranted: false,
          consentGrantedAt: null,
          permissions: ["read:metadata", "read:items"],
          options: {},
        },
      },
    };
    await expect(registry.testAdapterConnection("github")).rejects.toThrow(
      /Explicit user consent/i,
    );

    // 4. Consent granted, missing permission
    settings = {
      ...settings,
      integrationConfigs: {
        github: {
          enabled: true,
          consentGranted: true,
          consentGrantedAt: "2027-01-01T00:00:00.000Z",
          permissions: ["read:metadata"],
          options: {},
        },
      },
    };
    await expect(
      registry.fetchAdapterItems("github", "Krigsrosa/Project-Forge"),
    ).rejects.toThrow(/Permission "read:items"/i);

    expect(mockHttp).not.toHaveBeenCalled();

    // 5. Permitted metadata check succeeds
    credentials.setToken("github", "test-pat");
    const conn = await registry.testAdapterConnection("github");
    expect(conn.ok).toBe(true);
    expect(conn.message).toContain("octocat");
    expect(mockHttp).toHaveBeenCalledTimes(1);
  });

  it("enforces HTTPS and adapter host allowlists", () => {
    expect(() =>
      assertHostAllowed("http://api.github.com/user", ["api.github.com"]),
    ).toThrow(/HTTPS/i);
    expect(() =>
      assertHostAllowed("https://evil.example.com/steal", ["api.github.com"]),
    ).toThrow(/non-allowlisted host/i);
    expect(() =>
      assertHostAllowed("https://contoso.sharepoint.com/_api/web", [
        "graph.microsoft.com",
        "*.sharepoint.com",
      ]),
    ).not.toThrow();
    expect(() =>
      assertHostAllowed(
        "https://gitlab.internal.org/api/v4/user",
        ["gitlab.com"],
        "https://gitlab.internal.org",
      ),
    ).not.toThrow();
  });

  it("fetches items from GitHub, GitLab, Google Drive, SharePoint, Planner, and Teams via mocked HTTP", async () => {
    const allIds = [
      "github",
      "gitlab",
      "google-drive",
      "sharepoint",
      "planner",
      "teams",
    ] as const;

    const settings: ProjectForgeSettings = {
      ...createDefaultSettings(),
      externalIntegrationsEnabled: true,
      integrationConfigs: Object.fromEntries(
        allIds.map((id) => [
          id,
          {
            enabled: true,
            consentGranted: true,
            consentGrantedAt: "2027-01-01T00:00:00.000Z",
            permissions: ["read:metadata", "read:items"],
            options: {},
          },
        ]),
      ),
    };

    const credentials = new CredentialStore();
    for (const id of allIds) {
      credentials.setToken(id, `token-${id}`);
    }

    const mockHttp: IntegrationHttpClient = async (req) => {
      if (req.url.includes("api.github.com/repos/")) {
        return {
          status: 200,
          text: "",
          json: [
            {
              number: 42,
              title: "Ship Phase 8",
              html_url: "https://github.com/acme/app/issues/42",
              state: "open",
              assignee: { login: "alex" },
            },
          ],
        };
      }
      if (req.url.includes("gitlab.com/api/v4/projects/")) {
        return {
          status: 200,
          text: "",
          json: [
            {
              iid: 7,
              title: "Audit CI pipeline",
              web_url: "https://gitlab.com/acme/app/-/issues/7",
              state: "opened",
              due_date: "2027-04-15",
              assignee: { username: "sam" },
            },
          ],
        };
      }
      if (req.url.includes("www.googleapis.com/drive/v3/files")) {
        return {
          status: 200,
          text: "",
          json: {
            files: [
              {
                id: "file-1",
                name: "Project Charter.docx",
                webViewLink: "https://drive.google.com/file/d/file-1/view",
                mimeType: "application/vnd.google-apps.document",
              },
            ],
          },
        };
      }
      if (req.url.includes("graph.microsoft.com/v1.0/sites/")) {
        return {
          status: 200,
          text: "",
          json: {
            value: [
              {
                id: "sp-1",
                name: "Budget.xlsx",
                webUrl: "https://contoso.sharepoint.com/Budget.xlsx",
              },
            ],
          },
        };
      }
      if (req.url.includes("graph.microsoft.com/v1.0/planner/plans/")) {
        return {
          status: 200,
          text: "",
          json: {
            value: [
              {
                id: "pl-1",
                title: "Prepare milestone deck",
                percentComplete: 50,
                dueDateTime: "2027-05-10T00:00:00Z",
              },
            ],
          },
        };
      }
      if (req.url.includes("graph.microsoft.com/v1.0/teams/")) {
        return {
          status: 200,
          text: "",
          json: {
            value: [
              {
                id: "ch-1",
                displayName: "General",
                webUrl: "https://teams.microsoft.com/l/channel/ch-1/General",
              },
            ],
          },
        };
      }
      return { status: 200, text: "", json: {} };
    };

    const registry = new IntegrationRegistry(
      () => settings,
      credentials,
      mockHttp,
    );
    for (const adapter of createBuiltInIntegrationAdapters()) {
      registry.register(adapter);
    }

    const gh = await registry.fetchAdapterItems("github", "acme/app");
    expect(gh).toHaveLength(1);
    expect(gh[0]!.externalId).toBe("acme/app#42");
    expect(gh[0]!.assignee).toBe("alex");

    const gl = await registry.fetchAdapterItems("gitlab", "acme/app");
    expect(gl).toHaveLength(1);
    expect(gl[0]!.dueDate).toBe("2027-04-15");

    const gd = await registry.fetchAdapterItems("google-drive", "folder123");
    expect(gd).toHaveLength(1);
    expect(gd[0]!.title).toBe("Project Charter.docx");

    const sp = await registry.fetchAdapterItems(
      "sharepoint",
      "contoso.sharepoint.com:/sites/Eng",
    );
    expect(sp).toHaveLength(1);
    expect(sp[0]!.title).toBe("Budget.xlsx");

    const pl = await registry.fetchAdapterItems("planner", "plan-1");
    expect(pl).toHaveLength(1);
    expect(pl[0]!.dueDate).toBe("2027-05-10");
    expect(pl[0]!.status).toBe("in-progress");

    const tm = await registry.fetchAdapterItems("teams", "team-1");
    expect(tm).toHaveLength(1);
    expect(tm[0]!.title).toBe("General");
  });

  it("supports registering custom community adapters", () => {
    const registry = new IntegrationRegistry(
      () => createDefaultSettings(),
      new CredentialStore(),
    );
    const custom: IntegrationAdapter = {
      id: "generic",
      name: "Custom Connector",
      description: "Community adapter",
      authType: "none",
      supportedPermissions: ["read:metadata"],
      allowedHosts: ["api.custom.example"],
      configFields: [],
      matchesUrl: (url) => url.includes("custom.example"),
      parseReference: () => "custom-ref",
      testConnection: async () => ({ ok: true, message: "OK" }),
      fetchExternalItems: async () => [],
    };
    registry.register(custom);
    expect(registry.getAdapter("generic")?.name).toBe("Custom Connector");
  });
});
