import {
  ItemView,
  Notice,
  setIcon,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import type {
  ExternalWorkItem,
  IntegrationAdapter,
  IntegrationConnectionResult,
} from "../integrations/IntegrationAdapter";
import type ProjectForgePlugin from "../main";
import { safeExternalHref } from "./ViewHelpers";
import {
  EXTERNAL_LINK_KINDS,
  EXTERNAL_PROVIDER_IDS,
  type ExternalLinkKind,
  type ExternalLinkRecord,
  type ExternalProviderId,
  type IntegrationPermission,
  type ProjectRecord,
} from "../models/types";

export const PROJECT_INTEGRATIONS_VIEW_TYPE = "project-forge-integrations";
export const PROJECT_INTEGRATIONS_ICON = "link";

export type IntegrationsTab = "links" | "adapters";

export interface IntegrationsViewState extends Record<string, unknown> {
  projectId?: string;
  tab?: IntegrationsTab;
}

const KIND_LABELS: Record<ExternalLinkKind, string> = {
  url: "URL",
  "cloud-folder": "Cloud folder",
  document: "Document",
  "project-ref": "Project ref",
};

const PROVIDER_LABELS: Record<ExternalProviderId, string> = {
  generic: "Generic",
  github: "GitHub",
  gitlab: "GitLab",
  "google-drive": "Google Drive",
  sharepoint: "SharePoint",
  planner: "Planner",
  teams: "Teams",
  jira: "Jira",
  linear: "Linear",
  trello: "Trello",
  caldav: "CalDAV",
};

const PERMISSION_LABELS: Record<IntegrationPermission, string> = {
  "read:metadata": "Read account / metadata (test connection)",
  "read:items": "Read external items / documents (preview & import)",
  "create:links": "Create external references",
};

/**
 * Phase 8 External Links & Integrations View:
 * - Tab 1: Generic offline-first External Link Manager (URLs, cloud folders,
 *   external documents, external project references persisted in Markdown).
 * - Tab 2: Opt-in Integration Adapters (GitHub, GitLab, Google Drive,
 *   Microsoft SharePoint, Planner, Teams) with independent enable toggles,
 *   explicit consent, permission scopes, session-only tokens, connection test,
 *   and 1-click preview/import into project tasks or links.
 */
export class IntegrationsView extends ItemView {
  private readonly plugin: ProjectForgePlugin;
  private unsubscribeEvents: Array<() => void> = [];

  private activeTab: IntegrationsTab = "links";
  private selectedProjectId = "all";
  private kindFilter: ExternalLinkKind | "all" = "all";
  private providerFilter: ExternalProviderId | "all" = "all";
  private searchQuery = "";

  // Ephemeral UI state for opt-in adapters (never persisted)
  private readonly connectionResults = new Map<
    ExternalProviderId,
    IntegrationConnectionResult
  >();
  private readonly fetchRefInputs = new Map<ExternalProviderId, string>();
  private readonly fetchedItems = new Map<
    ExternalProviderId,
    ExternalWorkItem[]
  >();
  private readonly fetchErrors = new Map<ExternalProviderId, string>();
  private readonly busyAdapters = new Set<ExternalProviderId>();

  constructor(leaf: WorkspaceLeaf, plugin: ProjectForgePlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return PROJECT_INTEGRATIONS_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "External Links & Integrations";
  }

  getIcon(): string {
    return PROJECT_INTEGRATIONS_ICON;
  }

  getState(): IntegrationsViewState {
    return {
      projectId:
        this.selectedProjectId !== "all" ? this.selectedProjectId : undefined,
      tab: this.activeTab,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (typeof state === "object" && state !== null) {
      const s = state as IntegrationsViewState;
      if (typeof s.projectId === "string" && s.projectId.trim().length > 0) {
        this.selectedProjectId = s.projectId;
      }
      if (s.tab === "links" || s.tab === "adapters") {
        this.activeTab = s.tab;
      }
    }
    await super.setState(state, result);
    this.render();
  }

  setFilterState(projectId?: string, tab?: IntegrationsTab): void {
    if (projectId !== undefined) {
      this.selectedProjectId = projectId || "all";
    }
    if (tab !== undefined) {
      this.activeTab = tab;
    }
    this.render();
  }

  async onOpen(): Promise<void> {
    this.unsubscribeEvents.push(
      this.plugin.eventBus.on("projects:changed", () => this.render()),
    );
    this.render();
  }

  async onClose(): Promise<void> {
    for (const unsub of this.unsubscribeEvents) {
      unsub();
    }
    this.unsubscribeEvents = [];
    this.contentEl.empty();
  }

  refresh(): void {
    this.render();
  }

  private render(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("project-forge-view");
    container.addClass("project-forge-integrations-view");

    const projects = this.plugin.projectService.getProjects();
    if (
      this.selectedProjectId !== "all" &&
      !projects.some((p) => p.id === this.selectedProjectId)
    ) {
      this.selectedProjectId = "all";
    }

    this.renderHeader(container, projects);
    this.renderTabs(container);

    if (this.activeTab === "links") {
      this.renderExternalLinksTab(container, projects);
    } else {
      this.renderAdaptersTab(container, projects);
    }
  }

  private renderHeader(
    container: HTMLElement,
    projects: ProjectRecord[],
  ): void {
    const header = container.createDiv({ cls: "project-forge-header" });
    const titleWrap = header.createDiv({ cls: "project-forge-title-group" });
    const iconEl = titleWrap.createSpan({ cls: "project-forge-header-icon" });
    setIcon(iconEl, PROJECT_INTEGRATIONS_ICON);
    titleWrap.createEl("h2", {
      text: "External Links & Integrations",
      cls: "project-forge-title",
    });

    const controls = header.createDiv({ cls: "project-forge-header-actions" });

    const projSelect = controls.createEl("select", {
      cls: "dropdown",
      attr: { "aria-label": "Filter by project" },
    });
    const allOpt = projSelect.createEl("option", {
      text: "All projects",
      value: "all",
    });
    if (this.selectedProjectId === "all") allOpt.selected = true;
    for (const proj of projects) {
      const opt = projSelect.createEl("option", {
        text: proj.name,
        value: proj.id,
      });
      if (this.selectedProjectId === proj.id) opt.selected = true;
    }
    projSelect.addEventListener("change", () => {
      this.selectedProjectId = projSelect.value;
      this.render();
    });

    const addBtn = controls.createEl("button", {
      text: "+ Add external link",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    addBtn.addEventListener("click", () => {
      this.plugin.openNewExternalLinkModal(
        this.selectedProjectId !== "all" ? this.selectedProjectId : undefined,
      );
    });
  }

  private renderTabs(container: HTMLElement): void {
    const nav = container.createDiv({
      cls: "project-forge-tabs",
      attr: { role: "tablist" },
    });

    const allLinks = this.plugin.externalLinkService.getAllLinks({
      projectId: this.selectedProjectId,
    });
    const adapters = this.plugin.integrationRegistry.getAllAdapters();
    const activeAdaptersCount = adapters.filter((a) => {
      const cfg = this.plugin.integrationRegistry.getAdapterConfig(a.id);
      return (
        this.plugin.settings.externalIntegrationsEnabled &&
        cfg.enabled &&
        cfg.consentGranted
      );
    }).length;

    const tabs: Array<{ id: IntegrationsTab; label: string }> = [
      { id: "links", label: `External Links (${allLinks.length})` },
      {
        id: "adapters",
        label: `Integration Adapters (${activeAdaptersCount}/${adapters.length} active)`,
      },
    ];

    for (const tab of tabs) {
      const btn = nav.createEl("button", {
        text: tab.label,
        cls:
          this.activeTab === tab.id
            ? "project-forge-tab is-active"
            : "project-forge-tab",
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": String(this.activeTab === tab.id),
        },
      });
      btn.addEventListener("click", () => {
        this.activeTab = tab.id;
        this.render();
      });
    }
  }

  private renderExternalLinksTab(
    container: HTMLElement,
    projects: ProjectRecord[],
  ): void {
    const toolbar = container.createDiv({
      cls: "project-forge-filter-bar project-forge-integrations-toolbar",
    });

    const searchInput = toolbar.createEl("input", {
      cls: "project-forge-search-input",
      attr: {
        type: "search",
        placeholder: "Search links, URLs, refs, or notes...",
        "aria-label": "Search external links",
      },
    });
    searchInput.value = this.searchQuery;
    searchInput.addEventListener("input", () => {
      this.searchQuery = searchInput.value;
      this.render();
    });

    const kindSelect = toolbar.createEl("select", {
      cls: "dropdown",
      attr: { "aria-label": "Filter by link type" },
    });
    kindSelect.createEl("option", { text: "All types", value: "all" });
    for (const kind of EXTERNAL_LINK_KINDS) {
      const opt = kindSelect.createEl("option", {
        text: KIND_LABELS[kind],
        value: kind,
      });
      if (this.kindFilter === kind) opt.selected = true;
    }
    kindSelect.addEventListener("change", () => {
      this.kindFilter = kindSelect.value as ExternalLinkKind | "all";
      this.render();
    });

    const providerSelect = toolbar.createEl("select", {
      cls: "dropdown",
      attr: { "aria-label": "Filter by provider" },
    });
    providerSelect.createEl("option", { text: "All providers", value: "all" });
    for (const provider of EXTERNAL_PROVIDER_IDS) {
      const opt = providerSelect.createEl("option", {
        text: PROVIDER_LABELS[provider],
        value: provider,
      });
      if (this.providerFilter === provider) opt.selected = true;
    }
    providerSelect.addEventListener("change", () => {
      this.providerFilter = providerSelect.value as ExternalProviderId | "all";
      this.render();
    });

    const links = this.plugin.externalLinkService.getAllLinks({
      projectId: this.selectedProjectId,
      kind: this.kindFilter,
      provider: this.providerFilter,
      search: this.searchQuery,
    });

    const projectNameById = new Map(projects.map((p) => [p.id, p.name]));

    if (links.length === 0) {
      const empty = container.createDiv({ cls: "project-forge-empty-state" });
      empty.createEl("p", {
        text:
          projects.length === 0
            ? "Create a project first to manage external links."
            : "No external links match your current filter. Links are stored as standard Markdown under ## External Links (or ## Documents) and work 100% offline.",
      });
      if (projects.length > 0) {
        const addBtn = empty.createEl("button", {
          text: "+ Add first external link",
          cls: "mod-cta",
          attr: { type: "button" },
        });
        addBtn.addEventListener("click", () => {
          this.plugin.openNewExternalLinkModal(
            this.selectedProjectId !== "all"
              ? this.selectedProjectId
              : undefined,
          );
        });
      }
      return;
    }

    const listEl = container.createDiv({ cls: "project-forge-links-list" });
    for (const link of links) {
      this.renderLinkCard(listEl, link, projectNameById);
    }
  }

  private renderLinkCard(
    listEl: HTMLElement,
    link: ExternalLinkRecord,
    projectNameById: Map<string, string>,
  ): void {
    const card = listEl.createDiv({ cls: "project-forge-link-card" });

    const topRow = card.createDiv({ cls: "project-forge-link-card-header" });
    const titleGroup = topRow.createDiv({
      cls: "project-forge-link-card-title",
    });

    const safeHref = safeExternalHref(link.url);
    if (safeHref) {
      const anchor = titleGroup.createEl("a", {
        text: link.label,
        cls: "project-forge-external-anchor",
        attr: {
          href: safeHref,
          target: "_blank",
          rel: "noopener noreferrer",
        },
      });
      anchor.setAttribute("title", safeHref);
    } else {
      titleGroup.createSpan({
        text: link.label,
        cls: "project-forge-muted",
        attr: { title: "Blocked unsafe URL scheme" },
      });
    }

    const badges = topRow.createDiv({ cls: "project-forge-badge-group" });
    badges.createSpan({
      text: KIND_LABELS[link.kind],
      cls: `project-forge-badge project-forge-link-kind-${link.kind}`,
    });
    badges.createSpan({
      text: PROVIDER_LABELS[link.provider],
      cls: `project-forge-badge project-forge-provider-${link.provider}`,
    });

    const projectName = projectNameById.get(link.projectId);
    if (projectName && this.selectedProjectId === "all") {
      badges.createSpan({
        text: projectName,
        cls: "project-forge-badge",
      });
    }

    const metaRow = card.createDiv({ cls: "project-forge-link-card-meta" });
    metaRow.createSpan({ text: link.url, cls: "project-forge-link-url" });
    if (link.externalRef) {
      metaRow.createSpan({
        text: `Ref: ${link.externalRef}`,
        cls: "project-forge-link-ref",
      });
    }

    if (link.notes) {
      card.createDiv({
        text: link.notes,
        cls: "project-forge-link-notes",
      });
    }

    const actions = card.createDiv({ cls: "project-forge-link-card-actions" });

    const editBtn = actions.createEl("button", {
      text: "Edit",
      attr: { type: "button" },
    });
    editBtn.addEventListener("click", () => {
      this.plugin.openEditExternalLinkModal(link);
    });

    const delBtn = actions.createEl("button", {
      text: "Delete",
      cls: "mod-warning",
      attr: { type: "button" },
    });
    delBtn.addEventListener("click", () => {
      void this.handleDeleteLink(link);
    });

    if (
      link.provider !== "generic" &&
      link.externalRef &&
      this.plugin.integrationRegistry.isAdapterReady(
        link.provider,
        "read:items",
      )
    ) {
      const fetchBtn = actions.createEl("button", {
        text: "Fetch items",
        cls: "mod-cta",
        attr: { type: "button" },
      });
      fetchBtn.addEventListener("click", () => {
        this.fetchRefInputs.set(link.provider, link.externalRef);
        this.activeTab = "adapters";
        this.render();
        void this.handleFetchItems(link.provider, link.externalRef);
      });
    }
  }

  private async handleDeleteLink(link: ExternalLinkRecord): Promise<void> {
    try {
      const deleted = await this.plugin.externalLinkService.deleteLink(
        link.projectId,
        link.id,
      );
      if (deleted) {
        new Notice(`Deleted external link "${link.label}".`);
        this.render();
      }
    } catch (err) {
      new Notice(
        err instanceof Error ? err.message : "Failed to delete external link.",
      );
    }
  }

  private renderAdaptersTab(
    container: HTMLElement,
    projects: ProjectRecord[],
  ): void {
    const enabled = this.plugin.settings.externalIntegrationsEnabled;

    const banner = container.createDiv({
      cls: enabled
        ? "project-forge-integration-banner is-enabled"
        : "project-forge-integration-banner is-disabled",
    });

    const bannerCopy = banner.createDiv({
      cls: "project-forge-integration-banner-copy",
    });
    bannerCopy.createEl("strong", {
      text: enabled
        ? "Optional External Integrations: Enabled"
        : "Offline-First Mode: External Integrations Disabled",
    });
    bannerCopy.createEl("p", {
      text: enabled
        ? "Each adapter below must still be independently enabled and granted explicit consent before making any HTTPS request. Session tokens stay in memory only and are never saved to Markdown or data.json."
        : "Project Forge runs 100% offline by default. Enable external integrations only if you want optional read/import connectors for GitHub, GitLab, Google Drive, SharePoint, Planner, or Teams.",
      cls: "project-forge-muted",
    });

    const masterBtn = banner.createEl("button", {
      text: enabled
        ? "Disable external integrations"
        : "Enable external integrations",
      cls: enabled ? "mod-warning" : "mod-cta",
      attr: { type: "button" },
    });
    masterBtn.addEventListener("click", () => {
      void this.toggleGlobalIntegrations(!enabled);
    });

    const grid = container.createDiv({ cls: "project-forge-adapters-grid" });
    for (const adapter of this.plugin.integrationRegistry.getAllAdapters()) {
      this.renderAdapterCard(grid, adapter, projects);
    }
  }

  private renderAdapterCard(
    grid: HTMLElement,
    adapter: IntegrationAdapter,
    projects: ProjectRecord[],
  ): void {
    const globalEnabled = this.plugin.settings.externalIntegrationsEnabled;
    const config = this.plugin.integrationRegistry.getAdapterConfig(adapter.id);
    const hasToken = this.plugin.credentialStore.hasToken(adapter.id);
    const isBusy = this.busyAdapters.has(adapter.id);

    const card = grid.createDiv({ cls: "project-forge-adapter-card" });

    // Header
    const header = card.createDiv({ cls: "project-forge-adapter-header" });
    const titleBox = header.createDiv();
    titleBox.createEl("h3", {
      text: adapter.name,
      cls: "project-forge-adapter-name",
    });
    titleBox.createEl("p", {
      text: adapter.description,
      cls: "project-forge-muted",
    });

    const pills = header.createDiv({ cls: "project-forge-badge-group" });
    pills.createSpan({
      text: config.enabled ? "Enabled" : "Disabled",
      cls: config.enabled
        ? "project-forge-badge project-forge-pill-ok"
        : "project-forge-badge",
    });
    pills.createSpan({
      text: config.consentGranted ? "Consent granted" : "No consent",
      cls: config.consentGranted
        ? "project-forge-badge project-forge-pill-ok"
        : "project-forge-badge project-forge-pill-warn",
    });
    if (hasToken) {
      pills.createSpan({
        text: "Session token set",
        cls: "project-forge-badge project-forge-pill-info",
      });
    }

    // Security disclosure (hosts)
    card.createDiv({
      text: `Allowed HTTPS hosts: ${adapter.allowedHosts.join(", ")}`,
      cls: "project-forge-adapter-hosts",
    });

    // Enable & consent controls
    const controlRow = card.createDiv({
      cls: "project-forge-adapter-controls",
    });

    const toggleBtn = controlRow.createEl("button", {
      text: config.enabled ? "Disable adapter" : "Enable adapter",
      attr: { type: "button" },
    });
    toggleBtn.disabled = !globalEnabled;
    toggleBtn.addEventListener("click", () => {
      void this.updateAdapterConfig(adapter.id, (next) => {
        next.enabled = !next.enabled;
      });
    });

    const consentBtn = controlRow.createEl("button", {
      text: config.consentGranted ? "Revoke consent" : "Grant explicit consent",
      cls: config.consentGranted ? "mod-warning" : "mod-cta",
      attr: { type: "button" },
    });
    consentBtn.disabled = !globalEnabled;
    consentBtn.addEventListener("click", () => {
      void this.updateAdapterConfig(adapter.id, (next) => {
        if (next.consentGranted) {
          next.consentGranted = false;
          next.consentGrantedAt = null;
          next.permissions = [];
          this.plugin.credentialStore.clearToken(adapter.id);
        } else {
          next.consentGranted = true;
          next.consentGrantedAt = new Date().toISOString();
          next.permissions = [...adapter.supportedPermissions];
        }
      });
    });

    // Permissions checkboxes
    if (config.consentGranted) {
      const permBox = card.createDiv({
        cls: "project-forge-adapter-permissions",
      });
      permBox.createEl("div", {
        text: "Granted permissions:",
        cls: "project-forge-field-label",
      });
      for (const perm of adapter.supportedPermissions) {
        const row = permBox.createEl("label", {
          cls: "project-forge-checkbox-row",
        });
        const cb = row.createEl("input", { attr: { type: "checkbox" } });
        cb.checked = config.permissions.includes(perm);
        cb.addEventListener("change", () => {
          void this.updateAdapterConfig(adapter.id, (next) => {
            if (cb.checked) {
              if (!next.permissions.includes(perm)) {
                next.permissions.push(perm);
              }
            } else {
              next.permissions = next.permissions.filter((p) => p !== perm);
            }
          });
        });
        row.createSpan({ text: PERMISSION_LABELS[perm] });
      }
    }

    // Non-secret config fields
    if (adapter.configFields.length > 0) {
      const fieldsWrap = card.createDiv({
        cls: "project-forge-adapter-fields",
      });
      for (const field of adapter.configFields) {
        const fieldRow = fieldsWrap.createDiv({
          cls: "project-forge-adapter-field-row",
        });
        fieldRow.createEl("label", {
          text: field.label,
          cls: "project-forge-field-label",
        });
        const input = fieldRow.createEl("input", {
          attr: {
            type: "text",
            placeholder: field.placeholder,
            "aria-label": `${adapter.name} ${field.label}`,
          },
        });
        input.value = config.options[field.key] ?? "";
        input.addEventListener("change", () => {
          void this.updateAdapterConfig(adapter.id, (next) => {
            const val = input.value.trim();
            if (val) {
              next.options[field.key] = val;
            } else {
              delete next.options[field.key];
            }
          });
        });
      }
    }

    // Session-only credential input (never persisted)
    const tokenBox = card.createDiv({ cls: "project-forge-adapter-token-box" });
    tokenBox.createEl("label", {
      text: "Session access token (memory only — never saved to Markdown or data.json)",
      cls: "project-forge-field-label",
    });
    const tokenRow = tokenBox.createDiv({ cls: "project-forge-inline-row" });
    const tokenInput = tokenRow.createEl("input", {
      attr: {
        type: "password",
        placeholder: hasToken
          ? "Token stored in session memory (enter new value to replace)"
          : "Paste Personal Access Token or OAuth bearer token",
        autocomplete: "off",
        "aria-label": `${adapter.name} session token`,
      },
    });
    const saveTokenBtn = tokenRow.createEl("button", {
      text: "Set token",
      attr: { type: "button" },
    });
    saveTokenBtn.addEventListener("click", () => {
      const val = tokenInput.value.trim();
      if (!val) {
        new Notice("Enter a token before saving to session memory.");
        return;
      }
      this.plugin.credentialStore.setToken(adapter.id, val);
      tokenInput.value = "";
      new Notice(
        `${adapter.name} token saved in session memory only (cleared on Obsidian restart).`,
      );
      this.render();
    });

    if (hasToken) {
      const clearBtn = tokenRow.createEl("button", {
        text: "Clear token",
        cls: "mod-warning",
        attr: { type: "button" },
      });
      clearBtn.addEventListener("click", () => {
        this.plugin.credentialStore.clearToken(adapter.id);
        new Notice(`${adapter.name} session token cleared.`);
        this.render();
      });
    }

    // Live actions (Test connection & Fetch items)
    const canTest = this.plugin.integrationRegistry.isAdapterReady(
      adapter.id,
      "read:metadata",
    );
    const canFetch = this.plugin.integrationRegistry.isAdapterReady(
      adapter.id,
      "read:items",
    );

    const liveRow = card.createDiv({ cls: "project-forge-adapter-live-row" });
    const testBtn = liveRow.createEl("button", {
      text: isBusy ? "Working..." : "Test connection",
      attr: { type: "button" },
    });
    testBtn.disabled = !canTest || isBusy;
    testBtn.addEventListener("click", () => {
      void this.handleTestConnection(adapter.id);
    });

    const refInput = liveRow.createEl("input", {
      attr: {
        type: "text",
        placeholder: this.getRefPlaceholder(adapter.id),
        "aria-label": `${adapter.name} external reference`,
      },
    });
    refInput.value = this.fetchRefInputs.get(adapter.id) ?? "";
    refInput.addEventListener("input", () => {
      this.fetchRefInputs.set(adapter.id, refInput.value);
    });

    const fetchBtn = liveRow.createEl("button", {
      text: "Fetch items",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    fetchBtn.disabled = !canFetch || isBusy;
    fetchBtn.addEventListener("click", () => {
      void this.handleFetchItems(adapter.id, refInput.value);
    });

    // Connection result banner
    const connResult = this.connectionResults.get(adapter.id);
    if (connResult) {
      card.createDiv({
        text: connResult.message,
        cls: connResult.ok
          ? "project-forge-adapter-status is-ok"
          : "project-forge-adapter-status is-error",
      });
    }

    // Fetch error banner
    const fetchErr = this.fetchErrors.get(adapter.id);
    if (fetchErr) {
      card.createDiv({
        text: fetchErr,
        cls: "project-forge-adapter-status is-error",
      });
    }

    // Fetched preview items with 1-click import
    const items = this.fetchedItems.get(adapter.id);
    if (items && items.length > 0) {
      const targetProject =
        this.selectedProjectId !== "all"
          ? projects.find((p) => p.id === this.selectedProjectId)
          : projects[0];

      const resultsWrap = card.createDiv({
        cls: "project-forge-fetched-items",
      });
      resultsWrap.createEl("div", {
        text: `Fetched ${items.length} item(s)${targetProject ? ` — import target: ${targetProject.name}` : ""}`,
        cls: "project-forge-field-label",
      });

      for (const item of items.slice(0, 15)) {
        const row = resultsWrap.createDiv({
          cls: "project-forge-fetched-item-row",
        });
        const info = row.createDiv({ cls: "project-forge-fetched-item-info" });
        const safeItemHref = safeExternalHref(item.url);
        if (safeItemHref) {
          info.createEl("a", {
            text: item.title,
            cls: "project-forge-external-anchor",
            attr: {
              href: safeItemHref,
              target: "_blank",
              rel: "noopener noreferrer",
            },
          });
        } else {
          info.createSpan({ text: item.title });
        }

        const metaParts = [
          item.externalId,
          item.status,
          item.dueDate ? `due ${item.dueDate}` : "",
          item.assignee ? `@${item.assignee}` : "",
        ].filter(Boolean);
        info.createSpan({
          text: metaParts.join(" · "),
          cls: "project-forge-muted",
        });

        if (targetProject) {
          const btns = row.createDiv({
            cls: "project-forge-fetched-item-actions",
          });
          const importTaskBtn = btns.createEl("button", {
            text: "Import task",
            attr: { type: "button" },
          });
          importTaskBtn.addEventListener("click", () => {
            void this.importItemAsTask(targetProject.id, item);
          });

          if (item.url) {
            const saveLinkBtn = btns.createEl("button", {
              text: "Save link",
              attr: { type: "button" },
            });
            saveLinkBtn.addEventListener("click", () => {
              void this.importItemAsLink(targetProject.id, item);
            });
          }
        }
      }
    }
  }

  private getRefPlaceholder(providerId: ExternalProviderId): string {
    switch (providerId) {
      case "github":
        return "owner/repo";
      case "gitlab":
        return "group/project";
      case "google-drive":
        return "folderId (or leave blank)";
      case "sharepoint":
        return "site-id or hostname:/sites/name";
      case "planner":
        return "planner-plan-id";
      case "teams":
        return "team-id";
      default:
        return "external reference";
    }
  }

  private async toggleGlobalIntegrations(enabled: boolean): Promise<void> {
    this.plugin.settings.externalIntegrationsEnabled = enabled;
    if (!enabled) {
      this.plugin.credentialStore.clearAll();
      this.connectionResults.clear();
      this.fetchedItems.clear();
      this.fetchErrors.clear();
    }
    await this.plugin.saveSettings();
    new Notice(
      enabled
        ? "External integrations enabled. Configure and grant consent per adapter."
        : "External integrations disabled and session tokens cleared.",
    );
    this.render();
  }

  private async updateAdapterConfig(
    providerId: ExternalProviderId,
    mutator: (
      config: ReturnType<
        ProjectForgePlugin["integrationRegistry"]["getAdapterConfig"]
      >,
    ) => void,
  ): Promise<void> {
    const next = this.plugin.integrationRegistry.getAdapterConfig(providerId);
    mutator(next);
    this.plugin.settings.integrationConfigs = {
      ...this.plugin.settings.integrationConfigs,
      [providerId]: next,
    };
    await this.plugin.saveSettings();
    this.render();
  }

  private async handleTestConnection(
    providerId: ExternalProviderId,
  ): Promise<void> {
    this.busyAdapters.add(providerId);
    this.fetchErrors.delete(providerId);
    this.render();
    try {
      const result =
        await this.plugin.integrationRegistry.testAdapterConnection(providerId);
      this.connectionResults.set(providerId, result);
      new Notice(result.message);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Connection test failed.";
      this.connectionResults.set(providerId, { ok: false, message });
      new Notice(message);
    } finally {
      this.busyAdapters.delete(providerId);
      this.render();
    }
  }

  private async handleFetchItems(
    providerId: ExternalProviderId,
    externalRef: string,
  ): Promise<void> {
    this.busyAdapters.add(providerId);
    this.fetchErrors.delete(providerId);
    this.render();
    try {
      const items = await this.plugin.integrationRegistry.fetchAdapterItems(
        providerId,
        externalRef,
      );
      this.fetchedItems.set(providerId, items);
      new Notice(`Fetched ${items.length} item(s) from ${providerId}.`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to fetch external items.";
      this.fetchErrors.set(providerId, message);
      new Notice(message);
    } finally {
      this.busyAdapters.delete(providerId);
      this.render();
    }
  }

  private async importItemAsTask(
    projectId: string,
    item: ExternalWorkItem,
  ): Promise<void> {
    try {
      await this.plugin.taskService.createTask(projectId, {
        title: item.title,
        dueDate: item.dueDate,
        owner: item.assignee,
        description: item.url
          ? `Imported from ${item.provider} (${item.externalId}): ${item.url}`
          : `Imported from ${item.provider} (${item.externalId})`,
      });
      new Notice(`Imported "${item.title}" as a project task.`);
    } catch (err) {
      new Notice(
        err instanceof Error ? err.message : "Failed to import item as task.",
      );
    }
  }

  private async importItemAsLink(
    projectId: string,
    item: ExternalWorkItem,
  ): Promise<void> {
    try {
      await this.plugin.externalLinkService.createLink(projectId, {
        label: item.title,
        url: item.url,
        provider: item.provider,
        externalRef: item.externalId,
        notes: item.status ? `Status: ${item.status}` : "",
      });
      new Notice(`Saved "${item.title}" to External Links.`);
    } catch (err) {
      new Notice(
        err instanceof Error ? err.message : "Failed to save external link.",
      );
    }
  }
}
