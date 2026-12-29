import {
  detectProviderFromUrl,
  extractExternalRefFromUrl,
} from "./ExternalLinkParser";
import type {
  ExternalWorkItem,
  IntegrationAdapter,
  IntegrationConnectionResult,
  IntegrationContext,
} from "./IntegrationAdapter";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * GitHub Integration Adapter (read-only issues & repository metadata).
 */
export class GitHubIntegrationAdapter implements IntegrationAdapter {
  readonly id = "github" as const;
  readonly name = "GitHub";
  readonly description =
    "Link repositories, issues, and pull requests; optionally fetch read-only GitHub issues into project tasks.";
  readonly authType = "pat" as const;
  readonly supportedPermissions = ["read:metadata", "read:items"] as const;
  readonly allowedHosts = ["api.github.com"] as const;
  readonly configFields = [
    {
      key: "defaultOwner",
      label: "Default organization / user",
      description:
        "Optional default GitHub owner prefix when referencing short repo names.",
      placeholder: "octocat",
    },
  ] as const;

  matchesUrl(url: string): boolean {
    return detectProviderFromUrl(url) === "github";
  }

  parseReference(url: string): string {
    return extractExternalRefFromUrl(url, "github");
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
    };
    if (context.token) {
      headers.Authorization = `Bearer ${context.token}`;
    }

    const endpoint = context.token
      ? "https://api.github.com/user"
      : "https://api.github.com/rate_limit";
    const res = await context.http({ url: endpoint, headers });
    if (res.status >= 200 && res.status < 300) {
      const login =
        isRecord(res.json) && typeof res.json.login === "string"
          ? res.json.login
          : "Public (unauthenticated)";
      return {
        ok: true,
        message: `Connected to GitHub API (${login}).`,
        scopeLabel: login,
      };
    }
    return {
      ok: false,
      message: `GitHub API returned HTTP ${res.status}. Verify your session token and permissions.`,
    };
  }

  async fetchExternalItems(
    context: IntegrationContext,
    externalRef: string,
  ): Promise<ExternalWorkItem[]> {
    const cleanRef = externalRef.trim().replace(/#\d+$/, "");
    const parts = cleanRef.split("/").filter(Boolean);
    const owner =
      parts.length >= 2
        ? parts[0]!
        : context.config.options.defaultOwner?.trim();
    const repo = parts.length >= 2 ? parts[1]! : parts[0];

    if (!owner || !repo) {
      throw new Error(
        'GitHub reference must be in "owner/repo" format (e.g. octocat/hello-world).',
      );
    }

    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
    };
    if (context.token) {
      headers.Authorization = `Bearer ${context.token}`;
    }

    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=open&per_page=25`;
    const res = await context.http({ url, headers });
    if (res.status < 200 || res.status >= 300 || !Array.isArray(res.json)) {
      throw new Error(`GitHub issues request failed with HTTP ${res.status}.`);
    }

    const items: ExternalWorkItem[] = [];
    for (const raw of res.json) {
      if (!isRecord(raw)) continue;
      if ("pull_request" in raw && raw.pull_request !== undefined) continue;
      const number = raw.number;
      const title = typeof raw.title === "string" ? raw.title : "";
      const htmlUrl = typeof raw.html_url === "string" ? raw.html_url : "";
      if (!title || !/^https?:\/\//i.test(htmlUrl)) continue;
      const assignee =
        isRecord(raw.assignee) && typeof raw.assignee.login === "string"
          ? raw.assignee.login
          : "";
      items.push({
        externalId: `${owner}/${repo}#${String(number ?? "")}`,
        title,
        url: htmlUrl,
        status: typeof raw.state === "string" ? raw.state : "open",
        dueDate: null,
        assignee,
        provider: "github",
      });
    }
    return items;
  }
}

/**
 * GitLab Integration Adapter (supports gitlab.com and self-hosted HTTPS instances).
 */
export class GitLabIntegrationAdapter implements IntegrationAdapter {
  readonly id = "gitlab" as const;
  readonly name = "GitLab";
  readonly description =
    "Link GitLab projects and issues (gitlab.com or self-hosted HTTPS); optionally fetch open issues.";
  readonly authType = "pat" as const;
  readonly supportedPermissions = ["read:metadata", "read:items"] as const;
  readonly allowedHosts = ["gitlab.com"] as const;
  readonly configFields = [
    {
      key: "baseUrl",
      label: "GitLab instance URL",
      description: "HTTPS base URL (defaults to https://gitlab.com).",
      placeholder: "https://gitlab.com",
    },
  ] as const;

  matchesUrl(url: string): boolean {
    return detectProviderFromUrl(url) === "gitlab";
  }

  parseReference(url: string): string {
    return extractExternalRefFromUrl(url, "gitlab");
  }

  private getBaseUrl(context: IntegrationContext): string {
    const raw = context.config.options.baseUrl?.trim() || "https://gitlab.com";
    return raw.replace(/\/+$/, "");
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    const baseUrl = this.getBaseUrl(context);
    const headers: Record<string, string> = {};
    if (context.token) {
      headers["PRIVATE-TOKEN"] = context.token;
    }
    const endpoint = context.token
      ? `${baseUrl}/api/v4/user`
      : `${baseUrl}/api/v4/version`;
    const res = await context.http({ url: endpoint, headers });
    if (res.status >= 200 && res.status < 300) {
      const user =
        isRecord(res.json) && typeof res.json.username === "string"
          ? res.json.username
          : baseUrl;
      return {
        ok: true,
        message: `Connected to GitLab (${user}).`,
        scopeLabel: user,
      };
    }
    return {
      ok: false,
      message: `GitLab API returned HTTP ${res.status}.`,
    };
  }

  async fetchExternalItems(
    context: IntegrationContext,
    externalRef: string,
  ): Promise<ExternalWorkItem[]> {
    const projectPath = externalRef.trim();
    if (!projectPath) {
      throw new Error(
        'GitLab project reference is required (e.g. "group/project").',
      );
    }
    const baseUrl = this.getBaseUrl(context);
    const headers: Record<string, string> = {};
    if (context.token) {
      headers["PRIVATE-TOKEN"] = context.token;
    }

    const url = `${baseUrl}/api/v4/projects/${encodeURIComponent(projectPath)}/issues?state=opened&per_page=25`;
    const res = await context.http({ url, headers });
    if (res.status < 200 || res.status >= 300 || !Array.isArray(res.json)) {
      throw new Error(`GitLab issues request failed with HTTP ${res.status}.`);
    }

    const items: ExternalWorkItem[] = [];
    for (const raw of res.json) {
      if (!isRecord(raw)) continue;
      const title = typeof raw.title === "string" ? raw.title : "";
      const webUrl = typeof raw.web_url === "string" ? raw.web_url : "";
      if (!title || !webUrl) continue;
      const dueDate =
        typeof raw.due_date === "string" && raw.due_date.length === 10
          ? raw.due_date
          : null;
      const assignee =
        isRecord(raw.assignee) && typeof raw.assignee.username === "string"
          ? raw.assignee.username
          : "";
      items.push({
        externalId: `${projectPath}#${String(raw.iid ?? "")}`,
        title,
        url: webUrl,
        status: typeof raw.state === "string" ? raw.state : "opened",
        dueDate,
        assignee,
        provider: "gitlab",
      });
    }
    return items;
  }
}

/**
 * Google Drive Integration Adapter (folders & documents via Drive v3 API).
 */
export class GoogleDriveIntegrationAdapter implements IntegrationAdapter {
  readonly id = "google-drive" as const;
  readonly name = "Google Drive";
  readonly description =
    "Recognize Google Drive folders, Docs, Sheets, and Slides; optionally read Drive metadata with an OAuth token.";
  readonly authType = "oauth-token" as const;
  readonly supportedPermissions = ["read:metadata", "read:items"] as const;
  readonly allowedHosts = ["www.googleapis.com"] as const;
  readonly configFields = [] as const;

  matchesUrl(url: string): boolean {
    return detectProviderFromUrl(url) === "google-drive";
  }

  parseReference(url: string): string {
    return extractExternalRefFromUrl(url, "google-drive");
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    if (!context.token) {
      return {
        ok: false,
        message: "Provide a session OAuth access token to test Google Drive.",
      };
    }
    const res = await context.http({
      url: "https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)",
      headers: { Authorization: `Bearer ${context.token}` },
    });
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, message: "Connected to Google Drive API." };
    }
    return {
      ok: false,
      message: `Google Drive API returned HTTP ${res.status}.`,
    };
  }

  async fetchExternalItems(
    context: IntegrationContext,
    folderId: string,
  ): Promise<ExternalWorkItem[]> {
    if (!context.token) {
      throw new Error(
        "A session OAuth access token is required for Google Drive.",
      );
    }
    const cleanId = folderId.trim();
    if (!cleanId) {
      throw new Error("Google Drive folder ID is required.");
    }
    if (!/^[A-Za-z0-9_-]+$/.test(cleanId)) {
      throw new Error(
        "Google Drive folder ID contains invalid characters. Expected alphanumeric, '-' or '_'.",
      );
    }
    const q = encodeURIComponent(`'${cleanId}' in parents and trashed = false`);
    const res = await context.http({
      url: `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink)&pageSize=25`,
      headers: { Authorization: `Bearer ${context.token}` },
    });
    if (
      res.status < 200 ||
      res.status >= 300 ||
      !isRecord(res.json) ||
      !Array.isArray(res.json.files)
    ) {
      throw new Error(`Google Drive API returned HTTP ${res.status}.`);
    }

    const items: ExternalWorkItem[] = [];
    for (const raw of res.json.files) {
      if (!isRecord(raw)) continue;
      const name = typeof raw.name === "string" ? raw.name : "";
      const link = typeof raw.webViewLink === "string" ? raw.webViewLink : "";
      const id = typeof raw.id === "string" ? raw.id : "";
      if (!name || !/^https?:\/\//i.test(link)) continue;
      items.push({
        externalId: id,
        title: name,
        url: link,
        status: "linked",
        dueDate: null,
        assignee: "",
        provider: "google-drive",
      });
    }
    return items;
  }
}

/**
 * Microsoft SharePoint Integration Adapter (Microsoft Graph).
 */
export class SharePointIntegrationAdapter implements IntegrationAdapter {
  readonly id = "sharepoint" as const;
  readonly name = "Microsoft SharePoint";
  readonly description =
    "Recognize SharePoint sites, document libraries, and OneDrive folders; optionally connect via Microsoft Graph OAuth.";
  readonly authType = "oauth-token" as const;
  readonly supportedPermissions = ["read:metadata", "read:items"] as const;
  readonly allowedHosts = ["graph.microsoft.com"] as const;
  readonly configFields = [
    {
      key: "siteUrl",
      label: "SharePoint site URL",
      description: "Optional default SharePoint site URL (non-secret).",
      placeholder: "https://contoso.sharepoint.com/sites/Projects",
    },
  ] as const;

  matchesUrl(url: string): boolean {
    return detectProviderFromUrl(url) === "sharepoint";
  }

  parseReference(url: string): string {
    return extractExternalRefFromUrl(url, "sharepoint");
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    if (!context.token) {
      return {
        ok: false,
        message: "Provide a Microsoft Graph session token to test SharePoint.",
      };
    }
    const res = await context.http({
      url: "https://graph.microsoft.com/v1.0/sites/root?$select=id,displayName,webUrl",
      headers: { Authorization: `Bearer ${context.token}` },
    });
    if (res.status >= 200 && res.status < 300) {
      return {
        ok: true,
        message: "Connected to Microsoft Graph SharePoint API.",
      };
    }
    return {
      ok: false,
      message: `Microsoft Graph returned HTTP ${res.status}.`,
    };
  }

  async fetchExternalItems(
    context: IntegrationContext,
    siteId: string,
  ): Promise<ExternalWorkItem[]> {
    if (!context.token) {
      throw new Error("A Microsoft Graph session token is required.");
    }
    const cleanId = siteId.trim() || "root";
    const sitePath = /^sites\/[^/]+$/i.test(cleanId)
      ? `root:/${cleanId.split("/").map(encodeURIComponent).join("/")}:`
      : encodeURIComponent(cleanId);
    const res = await context.http({
      url: `https://graph.microsoft.com/v1.0/sites/${sitePath}/drive/root/children?$top=25`,
      headers: { Authorization: `Bearer ${context.token}` },
    });
    if (
      res.status < 200 ||
      res.status >= 300 ||
      !isRecord(res.json) ||
      !Array.isArray(res.json.value)
    ) {
      throw new Error(`SharePoint drive query failed with HTTP ${res.status}.`);
    }

    const items: ExternalWorkItem[] = [];
    for (const raw of res.json.value) {
      if (!isRecord(raw)) continue;
      const name = typeof raw.name === "string" ? raw.name : "";
      const webUrl = typeof raw.webUrl === "string" ? raw.webUrl : "";
      const id = typeof raw.id === "string" ? raw.id : "";
      if (!name || !/^https?:\/\//i.test(webUrl)) continue;
      items.push({
        externalId: id,
        title: name,
        url: webUrl,
        status: "document",
        dueDate: null,
        assignee: "",
        provider: "sharepoint",
      });
    }
    return items;
  }
}

/**
 * Microsoft Planner Integration Adapter (Microsoft Graph).
 */
export class PlannerIntegrationAdapter implements IntegrationAdapter {
  readonly id = "planner" as const;
  readonly name = "Microsoft Planner";
  readonly description =
    "Link Planner plans and optionally read tasks via Microsoft Graph with explicit OAuth consent.";
  readonly authType = "oauth-token" as const;
  readonly supportedPermissions = ["read:metadata", "read:items"] as const;
  readonly allowedHosts = ["graph.microsoft.com"] as const;
  readonly configFields = [] as const;

  matchesUrl(url: string): boolean {
    return detectProviderFromUrl(url) === "planner";
  }

  parseReference(url: string): string {
    return extractExternalRefFromUrl(url, "planner");
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    if (!context.token) {
      return {
        ok: false,
        message: "Provide a Microsoft Graph session token to test Planner.",
      };
    }
    const res = await context.http({
      url: "https://graph.microsoft.com/v1.0/me/planner/plans?$top=1",
      headers: { Authorization: `Bearer ${context.token}` },
    });
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, message: "Connected to Microsoft Planner API." };
    }
    return {
      ok: false,
      message: `Microsoft Graph returned HTTP ${res.status}.`,
    };
  }

  async fetchExternalItems(
    context: IntegrationContext,
    planId: string,
  ): Promise<ExternalWorkItem[]> {
    if (!context.token) {
      throw new Error("A Microsoft Graph session token is required.");
    }
    const cleanPlan = planId.trim();
    if (!cleanPlan) {
      throw new Error("Planner plan ID is required.");
    }
    const res = await context.http({
      url: `https://graph.microsoft.com/v1.0/planner/plans/${encodeURIComponent(cleanPlan)}/tasks`,
      headers: { Authorization: `Bearer ${context.token}` },
    });
    if (
      res.status < 200 ||
      res.status >= 300 ||
      !isRecord(res.json) ||
      !Array.isArray(res.json.value)
    ) {
      throw new Error(`Planner tasks query failed with HTTP ${res.status}.`);
    }

    const items: ExternalWorkItem[] = [];
    for (const raw of res.json.value) {
      if (!isRecord(raw)) continue;
      const title = typeof raw.title === "string" ? raw.title : "";
      const id = typeof raw.id === "string" ? raw.id : "";
      if (!title) continue;
      const dueRaw =
        typeof raw.dueDateTime === "string"
          ? raw.dueDateTime.slice(0, 10)
          : null;
      const pct =
        typeof raw.percentComplete === "number" ? raw.percentComplete : 0;
      items.push({
        externalId: id,
        title,
        url: `https://tasks.office.com/`,
        status: pct >= 100 ? "done" : pct > 0 ? "in-progress" : "todo",
        dueDate: dueRaw,
        assignee: "",
        provider: "planner",
      });
    }
    return items;
  }
}

/**
 * Microsoft Teams Integration Adapter (Microsoft Graph).
 */
export class TeamsIntegrationAdapter implements IntegrationAdapter {
  readonly id = "teams" as const;
  readonly name = "Microsoft Teams";
  readonly description =
    "Link Teams channels and meetings; optionally inspect joined team channels via Microsoft Graph.";
  readonly authType = "oauth-token" as const;
  readonly supportedPermissions = ["read:metadata", "read:items"] as const;
  readonly allowedHosts = ["graph.microsoft.com"] as const;
  readonly configFields = [] as const;

  matchesUrl(url: string): boolean {
    return detectProviderFromUrl(url) === "teams";
  }

  parseReference(url: string): string {
    return extractExternalRefFromUrl(url, "teams");
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    if (!context.token) {
      return {
        ok: false,
        message: "Provide a Microsoft Graph session token to test Teams.",
      };
    }
    const res = await context.http({
      url: "https://graph.microsoft.com/v1.0/me/joinedTeams?$select=id,displayName",
      headers: { Authorization: `Bearer ${context.token}` },
    });
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, message: "Connected to Microsoft Teams API." };
    }
    return {
      ok: false,
      message: `Microsoft Graph returned HTTP ${res.status}.`,
    };
  }

  async fetchExternalItems(
    context: IntegrationContext,
    teamId: string,
  ): Promise<ExternalWorkItem[]> {
    if (!context.token) {
      throw new Error("A Microsoft Graph session token is required.");
    }
    const cleanTeam = teamId.trim();
    if (!cleanTeam) {
      throw new Error("Microsoft Teams team ID is required.");
    }
    const res = await context.http({
      url: `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(cleanTeam)}/channels`,
      headers: { Authorization: `Bearer ${context.token}` },
    });
    if (
      res.status < 200 ||
      res.status >= 300 ||
      !isRecord(res.json) ||
      !Array.isArray(res.json.value)
    ) {
      throw new Error(`Teams channels query failed with HTTP ${res.status}.`);
    }

    const items: ExternalWorkItem[] = [];
    for (const raw of res.json.value) {
      if (!isRecord(raw)) continue;
      const name = typeof raw.displayName === "string" ? raw.displayName : "";
      const webUrl =
        typeof raw.webUrl === "string"
          ? raw.webUrl
          : "https://teams.microsoft.com/";
      const id = typeof raw.id === "string" ? raw.id : "";
      if (!name) continue;
      items.push({
        externalId: id,
        title: name,
        url: webUrl,
        status: "channel",
        dueDate: null,
        assignee: "",
        provider: "teams",
      });
    }
    return items;
  }
}

/**
 * Returns all built-in optional external integration adapters.
 */
export function createBuiltInIntegrationAdapters(): IntegrationAdapter[] {
  return [
    new GitHubIntegrationAdapter(),
    new GitLabIntegrationAdapter(),
    new GoogleDriveIntegrationAdapter(),
    new SharePointIntegrationAdapter(),
    new PlannerIntegrationAdapter(),
    new TeamsIntegrationAdapter(),
  ];
}
