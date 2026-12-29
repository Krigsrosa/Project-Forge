import type {
  ExternalWorkItem,
  IntegrationAdapter,
  IntegrationConnectionResult,
  IntegrationContext,
} from "./IntegrationAdapter";

/**
 * Extended opt-in Integration Adapters (Feature D.5):
 * Jira, Linear, Trello, and CalDAV — all strictly enforcing the same 4-layer
 * consent gate, HTTPS host allowlist, and session-only token model.
 */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isSafeHttpUrl(url: unknown): url is string {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

export class JiraIntegrationAdapter implements IntegrationAdapter {
  readonly id = "jira" as const;
  readonly name = "Jira Cloud / Server";
  readonly description =
    "Optionally read Jira issues by JQL or project key via HTTPS REST API with session-only token.";
  readonly authType = "pat" as const;
  readonly supportedPermissions = ["read:metadata", "read:items"] as const;
  readonly allowedHosts = ["*.atlassian.net"] as const;
  readonly configFields = [
    {
      key: "baseUrl",
      label: "Jira Base URL",
      description: "Your Jira HTTPS base URL (e.g. https://team.atlassian.net).",
      placeholder: "https://team.atlassian.net",
    },
  ] as const;

  matchesUrl(url: string): boolean {
    return /atlassian\.net\/browse\/|\/jira\//i.test(url);
  }

  parseReference(url: string): string {
    const match = /\/browse\/([A-Z][A-Z0-9_]+-\d+)/i.exec(url);
    return match?.[1] ?? "";
  }

  private getBase(context: IntegrationContext): string {
    return (context.config.options.baseUrl ?? "").trim().replace(/\/+$/, "");
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    const base = this.getBase(context);
    if (!base || !context.token) {
      return {
        ok: false,
        message: "Provide Jira Base URL and a session API token.",
      };
    }
    const res = await context.http({
      url: `${base}/rest/api/3/myself`,
      headers: {
        Authorization: `Bearer ${context.token}`,
        Accept: "application/json",
      },
    });
    return res.status >= 200 && res.status < 300
      ? { ok: true, message: "Connected to Jira API." }
      : { ok: false, message: `Jira API returned HTTP ${res.status}.` };
  }

  async fetchExternalItems(
    context: IntegrationContext,
    projectKey: string,
  ): Promise<ExternalWorkItem[]> {
    const base = this.getBase(context);
    const cleanKey = projectKey.trim().replace(/[^A-Za-z0-9_-]/g, "");
    if (!base || !context.token || !cleanKey) {
      throw new Error("Jira base URL, session token, and project key are required.");
    }
    const jql = encodeURIComponent(`project = ${cleanKey} ORDER BY updated DESC`);
    const res = await context.http({
      url: `${base}/rest/api/3/search?jql=${jql}&maxResults=25`,
      headers: {
        Authorization: `Bearer ${context.token}`,
        Accept: "application/json",
      },
    });
    if (
      res.status < 200 ||
      res.status >= 300 ||
      !isRecord(res.json) ||
      !Array.isArray(res.json.issues)
    ) {
      throw new Error(`Jira search failed with HTTP ${res.status}.`);
    }
    const items: ExternalWorkItem[] = [];
    for (const raw of res.json.issues) {
      if (!isRecord(raw) || !isRecord(raw.fields)) continue;
      const key = typeof raw.key === "string" ? raw.key : "";
      const title =
        typeof raw.fields.summary === "string" ? raw.fields.summary : "";
      if (!key || !title) continue;
      const url = `${base}/browse/${encodeURIComponent(key)}`;
      if (!isSafeHttpUrl(url)) continue;
      const status =
        isRecord(raw.fields.status) && typeof raw.fields.status.name === "string"
          ? raw.fields.status.name
          : "open";
      const dueDate =
        typeof raw.fields.duedate === "string" ? raw.fields.duedate : null;
      const assignee =
        isRecord(raw.fields.assignee) &&
        typeof raw.fields.assignee.displayName === "string"
          ? raw.fields.assignee.displayName
          : "";
      items.push({
        externalId: key,
        title,
        url,
        status,
        dueDate,
        assignee,
        provider: "jira",
      });
    }
    return items;
  }
}

export class LinearIntegrationAdapter implements IntegrationAdapter {
  readonly id = "linear" as const;
  readonly name = "Linear";
  readonly description =
    "Optionally read Linear team issues via GraphQL API with session-only personal API key.";
  readonly authType = "pat" as const;
  readonly supportedPermissions = ["read:metadata", "read:items"] as const;
  readonly allowedHosts = ["api.linear.app"] as const;
  readonly configFields = [] as const;

  matchesUrl(url: string): boolean {
    return /^https:\/\/linear\.app\//i.test(url);
  }

  parseReference(url: string): string {
    const match = /linear\.app\/[^/]+\/issue\/([A-Z0-9]+-\d+)/i.exec(url);
    return match?.[1] ?? "";
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    if (!context.token) {
      return { ok: false, message: "Provide a Linear personal API key." };
    }
    const res = await context.http({
      url: "https://api.linear.app/graphql",
      method: "POST",
      headers: {
        Authorization: context.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: "{ viewer { id name } }" }),
    });
    return res.status >= 200 && res.status < 300
      ? { ok: true, message: "Connected to Linear API." }
      : { ok: false, message: `Linear API returned HTTP ${res.status}.` };
  }

  async fetchExternalItems(
    context: IntegrationContext,
    _teamRef: string,
  ): Promise<ExternalWorkItem[]> {
    if (!context.token) {
      throw new Error("A Linear session API key is required.");
    }
    const res = await context.http({
      url: "https://api.linear.app/graphql",
      method: "POST",
      headers: {
        Authorization: context.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query:
          "{ issues(first: 25) { nodes { identifier title url dueDate state { name } assignee { name } } } }",
      }),
    });
    if (res.status < 200 || res.status >= 300 || !isRecord(res.json)) {
      throw new Error(`Linear API returned HTTP ${res.status}.`);
    }
    const data = isRecord(res.json.data) ? res.json.data : null;
    const issues = data && isRecord(data.issues) ? data.issues : null;
    const nodes = issues && Array.isArray(issues.nodes) ? issues.nodes : [];
    const items: ExternalWorkItem[] = [];
    for (const raw of nodes) {
      if (!isRecord(raw)) continue;
      const title = typeof raw.title === "string" ? raw.title : "";
      const url = raw.url;
      if (!title || !isSafeHttpUrl(url)) continue;
      items.push({
        externalId: typeof raw.identifier === "string" ? raw.identifier : "",
        title,
        url,
        status:
          isRecord(raw.state) && typeof raw.state.name === "string"
            ? raw.state.name
            : "open",
        dueDate: typeof raw.dueDate === "string" ? raw.dueDate : null,
        assignee:
          isRecord(raw.assignee) && typeof raw.assignee.name === "string"
            ? raw.assignee.name
            : "",
        provider: "linear",
      });
    }
    return items;
  }
}

export class TrelloIntegrationAdapter implements IntegrationAdapter {
  readonly id = "trello" as const;
  readonly name = "Trello";
  readonly description =
    "Optionally read Trello board cards via HTTPS REST API with session-only token.";
  readonly authType = "pat" as const;
  readonly supportedPermissions = ["read:metadata", "read:items"] as const;
  readonly allowedHosts = ["api.trello.com"] as const;
  readonly configFields = [
    {
      key: "apiKey",
      label: "Trello App Key",
      description: "Public Trello developer app key (non-secret).",
      placeholder: "your-trello-app-key",
    },
  ] as const;

  matchesUrl(url: string): boolean {
    return /^https:\/\/trello\.com\//i.test(url);
  }

  parseReference(url: string): string {
    const match = /trello\.com\/b\/([A-Za-z0-9]+)/i.exec(url);
    return match?.[1] ?? "";
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    const apiKey = (context.config.options.apiKey ?? "").trim();
    if (!apiKey || !context.token) {
      return {
        ok: false,
        message: "Provide Trello App Key and session token.",
      };
    }
    const res = await context.http({
      url: `https://api.trello.com/1/members/me?key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(context.token)}`,
    });
    return res.status >= 200 && res.status < 300
      ? { ok: true, message: "Connected to Trello API." }
      : { ok: false, message: `Trello API returned HTTP ${res.status}.` };
  }

  async fetchExternalItems(
    context: IntegrationContext,
    boardId: string,
  ): Promise<ExternalWorkItem[]> {
    const apiKey = (context.config.options.apiKey ?? "").trim();
    const cleanBoard = boardId.trim().replace(/[^A-Za-z0-9]/g, "");
    if (!apiKey || !context.token || !cleanBoard) {
      throw new Error("Trello App Key, session token, and board ID are required.");
    }
    const res = await context.http({
      url: `https://api.trello.com/1/boards/${encodeURIComponent(cleanBoard)}/cards?key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(context.token)}`,
    });
    if (res.status < 200 || res.status >= 300 || !Array.isArray(res.json)) {
      throw new Error(`Trello cards request failed with HTTP ${res.status}.`);
    }
    const items: ExternalWorkItem[] = [];
    for (const raw of res.json) {
      if (!isRecord(raw)) continue;
      const name = typeof raw.name === "string" ? raw.name : "";
      if (!name || !isSafeHttpUrl(raw.shortUrl)) continue;
      items.push({
        externalId: typeof raw.id === "string" ? raw.id : "",
        title: name,
        url: raw.shortUrl,
        status: raw.closed === true ? "closed" : "open",
        dueDate:
          typeof raw.due === "string" ? raw.due.slice(0, 10) : null,
        assignee: "",
        provider: "trello",
      });
    }
    return items;
  }
}

export class CalDavIntegrationAdapter implements IntegrationAdapter {
  readonly id = "caldav" as const;
  readonly name = "CalDAV Calendar";
  readonly description =
    "Optionally verify HTTPS CalDAV server connectivity (offline .ics export works with zero network access).";
  readonly authType = "pat" as const;
  readonly supportedPermissions = ["read:metadata"] as const;
  readonly allowedHosts = [] as const;
  readonly configFields = [
    {
      key: "baseUrl",
      label: "CalDAV Server HTTPS URL",
      description: "HTTPS CalDAV calendar collection URL (non-secret).",
      placeholder: "https://caldav.example.com/calendars/user/",
    },
  ] as const;

  matchesUrl(url: string): boolean {
    return /\/caldav\//i.test(url);
  }

  parseReference(url: string): string {
    return url.trim();
  }

  async testConnection(
    context: IntegrationContext,
  ): Promise<IntegrationConnectionResult> {
    const base = (context.config.options.baseUrl ?? "").trim();
    if (!base) {
      return { ok: false, message: "Provide a CalDAV HTTPS URL." };
    }
    const headers: Record<string, string> = {};
    if (context.token) {
      headers.Authorization = `Bearer ${context.token}`;
    }
    const res = await context.http({ url: base, method: "OPTIONS", headers });
    return res.status >= 200 && res.status < 400
      ? { ok: true, message: "CalDAV endpoint reachable over HTTPS." }
      : { ok: false, message: `CalDAV endpoint returned HTTP ${res.status}.` };
  }

  async fetchExternalItems(): Promise<ExternalWorkItem[]> {
    return [];
  }
}

export function createExtendedIntegrationAdapters(): IntegrationAdapter[] {
  return [
    new JiraIntegrationAdapter(),
    new LinearIntegrationAdapter(),
    new TrelloIntegrationAdapter(),
    new CalDavIntegrationAdapter(),
  ];
}
