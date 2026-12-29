import {
  INTEGRATION_PERMISSIONS,
  SETTINGS_SCHEMA_VERSION,
  STATUS_PHASES,
  TASK_STATUSES,
  type CalendarWeekStart,
  type IntegrationPermission,
  type IntegrationUserConfig,
  type KanbanColumnConfig,
  type PortfolioFilter,
  type PortfolioGroupBy,
  type ProjectForgeSettings,
  type ProjectSortField,
  type PropertyMapping,
  type SavedPortfolioFilter,
  type StatusPhase,
  type StatusWorkflowStep,
  type TaskStatus,
} from "../models/types";
import {
  isValidYamlKey,
  normalizeFolderPath,
  validatePropertyMapping,
} from "../utils/validation";

export const DEFAULT_PROPERTY_MAPPING: Readonly<PropertyMapping> = {
  type: "type",
  id: "project_forge_id",
  name: "project_name",
  description: "description",
  category: "category",
  status: "status",
  priority: "priority",
  startDate: "start_date",
  endDate: "end_date",
  progress: "progress",
  owner: "owner",
  tags: "tags",
};

export const DEFAULT_AVAILABLE_STATUSES: readonly string[] = [
  "planned",
  "active",
  "on-hold",
  "completed",
  "archived",
];

export const DEFAULT_AVAILABLE_PRIORITIES: readonly string[] = [
  "low",
  "medium",
  "high",
  "critical",
];

export const DEFAULT_KANBAN_COLUMNS: readonly KanbanColumnConfig[] = [
  { id: "col-todo", title: "To Do", status: "todo", wipLimit: null },
  {
    id: "col-in-progress",
    title: "In Progress",
    status: "in-progress",
    wipLimit: null,
  },
  { id: "col-blocked", title: "Blocked", status: "blocked", wipLimit: null },
  { id: "col-done", title: "Done", status: "done", wipLimit: null },
];

export const DEFAULT_TEMPLATE_ID = "standard";
export const DEFAULT_PORTFOLIO_UPCOMING_DAYS = 30;
export const DEFAULT_AUTOMATION_SUMMARY_WINDOW_DAYS = 14;
export const DEFAULT_PROJECT_FOLDER = "Projects";
export const DEFAULT_PROJECT_SUBFOLDERS: readonly string[] = [
  "meetings",
  "analysis",
  "references",
  "documentation",
];

export function createDefaultSettings(): ProjectForgeSettings {
  return {
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    managedFolders: [],
    excludedFolders: [],
    defaultProjectFolder: DEFAULT_PROJECT_FOLDER,
    createProjectDedicatedFolder: true,
    createProjectSubfolders: true,
    projectSubfolders: [...DEFAULT_PROJECT_SUBFOLDERS],
    defaultTemplateId: DEFAULT_TEMPLATE_ID,
    customTemplatePath: "",
    customMeetingTemplatePath: "",
    customAnalysisTemplatePath: "",
    projectTypeValue: "project",
    defaultStatus: "planned",
    defaultPriority: "medium",
    availableStatuses: [...DEFAULT_AVAILABLE_STATUSES],
    availablePriorities: [...DEFAULT_AVAILABLE_PRIORITIES],
    availableCategories: [],
    statusWorkflow: buildDefaultStatusWorkflow(DEFAULT_AVAILABLE_STATUSES),
    savedPortfolioFilters: [],
    portfolioUpcomingWindowDays: DEFAULT_PORTFOLIO_UPCOMING_DAYS,
    propertyMapping: { ...DEFAULT_PROPERTY_MAPPING },
    kanbanColumns: DEFAULT_KANBAN_COLUMNS.map((c) => ({ ...c })),
    calendarWeekStart: "monday",
    openViewOnStartup: false,
    externalIntegrationsEnabled: false,
    integrationConfigs: {},
    knowledgeAutomationEnabled: false,
    automationFeatures: {
      meetingActionExtraction: true,
      taskSuggestions: true,
      statusSummaries: true,
      relationshipSuggestions: true,
    },
    automationSummaryWindowDays: DEFAULT_AUTOMATION_SUMMARY_WINDOW_DAYS,
    language: "auto",
    obsidianTasksCompat: false,
    dailyNotesFolder: "",
    workingDays: [1, 2, 3, 4, 5],
    holidays: [],
    weeklyCapacityHours: 40,
    kanbanAgingDays: 7,
    defaultCurrency: "USD",
    pomodoroFocusMinutes: 25,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeStringArray(
  value: unknown,
  transform: (item: string) => string,
): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of value) {
    if (typeof item !== "string") {
      continue;
    }
    const normalized = transform(item);
    if (normalized.length > 0 && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  return result;
}

function normalizePropertyMapping(raw: unknown): PropertyMapping {
  const merged: PropertyMapping = { ...DEFAULT_PROPERTY_MAPPING };

  if (isRecord(raw)) {
    const keys = Object.keys(DEFAULT_PROPERTY_MAPPING) as Array<
      keyof PropertyMapping
    >;
    for (const key of keys) {
      const candidate = raw[key];
      if (isValidYamlKey(candidate)) {
        merged[key] = candidate.trim();
      }
    }
  }

  // If custom mapping introduces duplicate YAML keys, fall back to defaults
  // so no two canonical fields can ever collide on disk.
  if (!validatePropertyMapping(merged).valid) {
    return { ...DEFAULT_PROPERTY_MAPPING };
  }

  return merged;
}

function isValidTaskStatus(value: unknown): value is TaskStatus {
  return (
    typeof value === "string" &&
    (TASK_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * Normalizes Kanban column definitions, enforcing unique `status` mappings so
 * no task can ever appear duplicated across multiple Kanban columns.
 */
export function normalizeKanbanColumns(raw: unknown): KanbanColumnConfig[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_KANBAN_COLUMNS.map((c) => ({ ...c }));
  }

  const seenStatuses = new Set<TaskStatus>();
  const columns: KanbanColumnConfig[] = [];

  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const status = entry.status;
    if (!isValidTaskStatus(status) || seenStatuses.has(status)) {
      continue;
    }

    const title =
      typeof entry.title === "string" && entry.title.trim().length > 0
        ? entry.title.trim()
        : status;
    const id =
      typeof entry.id === "string" && entry.id.trim().length > 0
        ? entry.id.trim()
        : `col-${status}`;
    const rawWip = entry.wipLimit;
    const wipLimit =
      typeof rawWip === "number" && Number.isInteger(rawWip) && rawWip >= 1
        ? rawWip
        : null;

    seenStatuses.add(status);
    columns.push({ id, title, status, wipLimit });
  }

  return columns.length > 0
    ? columns
    : DEFAULT_KANBAN_COLUMNS.map((c) => ({ ...c }));
}

/**
 * Parses a human-readable multiline column specification (`Title | status | wip`)
 * used in SettingsTab into validated, deduplicated `KanbanColumnConfig[]`.
 */
export function parseKanbanColumnSpec(input: string): KanbanColumnConfig[] {
  const lines = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const parsed: unknown[] = [];
  for (const line of lines) {
    const parts = line.split("|").map((p) => p.trim());
    const title = parts[0] ?? "";
    const status = (parts[1] ?? title).toLowerCase();
    const wipRaw = parts[2] ? Number(parts[2]) : null;
    parsed.push({
      id: `col-${status}`,
      title,
      status,
      wipLimit:
        wipRaw !== null && Number.isInteger(wipRaw) && wipRaw >= 1
          ? wipRaw
          : null,
    });
  }

  return normalizeKanbanColumns(parsed);
}

/**
 * Formats `KanbanColumnConfig[]` into a readable multiline settings spec.
 */
export function formatKanbanColumnSpec(
  columns: readonly KanbanColumnConfig[],
): string {
  return columns
    .map((col) =>
      col.wipLimit !== null
        ? `${col.title} | ${col.status} | ${col.wipLimit}`
        : `${col.title} | ${col.status}`,
    )
    .join("\n");
}

/**
 * Infers a semantic workflow phase for a status label when no explicit
 * workflow rule is configured.
 */
export function inferDefaultStatusPhase(status: string): StatusPhase {
  const lower = status.trim().toLowerCase();
  if (
    lower === "planned" ||
    lower === "backlog" ||
    lower === "draft" ||
    lower === "proposed" ||
    lower === "idea"
  ) {
    return "planned";
  }
  if (
    lower === "on-hold" ||
    lower === "paused" ||
    lower === "blocked" ||
    lower === "waiting" ||
    lower === "deferred"
  ) {
    return "paused";
  }
  if (
    lower === "completed" ||
    lower === "complete" ||
    lower === "done" ||
    lower === "closed" ||
    lower === "delivered" ||
    lower === "launched"
  ) {
    return "completed";
  }
  if (
    lower === "archived" ||
    lower === "cancelled" ||
    lower === "canceled" ||
    lower === "dropped"
  ) {
    return "archived";
  }
  return "active";
}

function isValidStatusPhase(value: unknown): value is StatusPhase {
  return (
    typeof value === "string" &&
    (STATUS_PHASES as readonly string[]).includes(value)
  );
}

/**
 * Builds a default linear status workflow from a list of available statuses.
 */
export function buildDefaultStatusWorkflow(
  statuses: readonly string[],
): StatusWorkflowStep[] {
  const clean = statuses.map((s) => s.trim()).filter(Boolean);
  return clean.map((status, idx) => {
    const phase = inferDefaultStatusPhase(status);
    const nextStatuses: string[] = [];
    if (idx + 1 < clean.length && phase !== "archived") {
      nextStatuses.push(clean[idx + 1]!);
    }
    return { status, phase, nextStatuses };
  });
}

/**
 * Normalizes custom status workflow definitions against `availableStatuses`,
 * ensuring every status has a valid phase and only valid transition targets.
 */
export function normalizeStatusWorkflow(
  raw: unknown,
  availableStatuses: readonly string[],
): StatusWorkflowStep[] {
  const fallback = buildDefaultStatusWorkflow(availableStatuses);
  if (!Array.isArray(raw) || raw.length === 0) {
    return fallback;
  }

  const validSet = new Set(availableStatuses.map((s) => s.toLowerCase()));
  const canonicalByLower = new Map(
    availableStatuses.map((s) => [s.toLowerCase(), s]),
  );
  const byLower = new Map<string, StatusWorkflowStep>();

  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.status !== "string") {
      continue;
    }
    const lower = entry.status.trim().toLowerCase();
    const canonical = canonicalByLower.get(lower);
    if (!canonical || byLower.has(lower)) {
      continue;
    }

    const phase = isValidStatusPhase(entry.phase)
      ? entry.phase
      : inferDefaultStatusPhase(canonical);

    const nextStatuses: string[] = [];
    if (Array.isArray(entry.nextStatuses)) {
      const seenNext = new Set<string>();
      for (const target of entry.nextStatuses) {
        if (typeof target !== "string") continue;
        const targetLower = target.trim().toLowerCase();
        const canonicalTarget = canonicalByLower.get(targetLower);
        if (
          canonicalTarget &&
          validSet.has(targetLower) &&
          targetLower !== lower &&
          !seenNext.has(targetLower)
        ) {
          seenNext.add(targetLower);
          nextStatuses.push(canonicalTarget);
        }
      }
    }

    byLower.set(lower, { status: canonical, phase, nextStatuses });
  }

  if (byLower.size === 0) {
    return fallback;
  }

  // Ensure every available status has a workflow entry in availableStatuses order.
  return availableStatuses.map((status) => {
    const existing = byLower.get(status.toLowerCase());
    if (existing) {
      return existing;
    }
    return {
      status,
      phase: inferDefaultStatusPhase(status),
      nextStatuses: [],
    };
  });
}

/**
 * Parses a multiline custom status workflow spec (`status | phase | next1, next2`)
 * used in SettingsTab into validated `StatusWorkflowStep[]`.
 */
export function parseStatusWorkflowSpec(
  input: string,
  availableStatuses: readonly string[],
): StatusWorkflowStep[] {
  const lines = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const parsed: unknown[] = [];
  for (const line of lines) {
    const parts = line.split("|").map((p) => p.trim());
    const status = parts[0] ?? "";
    const phase = (parts[1] ?? "").toLowerCase();
    const nextRaw = parts[2]
      ? parts[2]
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];
    parsed.push({ status, phase, nextStatuses: nextRaw });
  }

  return normalizeStatusWorkflow(parsed, availableStatuses);
}

/**
 * Formats `StatusWorkflowStep[]` into a readable multiline settings spec.
 */
export function formatStatusWorkflowSpec(
  workflow: readonly StatusWorkflowStep[],
): string {
  return workflow
    .map((step) =>
      step.nextStatuses.length > 0
        ? `${step.status} | ${step.phase} | ${step.nextStatuses.join(", ")}`
        : `${step.status} | ${step.phase}`,
    )
    .join("\n");
}

const VALID_PORTFOLIO_GROUPS: readonly PortfolioGroupBy[] = [
  "none",
  "status",
  "category",
  "priority",
  "owner",
  "tag",
];

const VALID_SORT_FIELDS: readonly ProjectSortField[] = [
  "name",
  "category",
  "status",
  "priority",
  "startDate",
  "endDate",
  "progress",
  "updated",
];

export function normalizeSavedPortfolioFilters(
  raw: unknown,
): SavedPortfolioFilter[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const seenIds = new Set<string>();
  const result: SavedPortfolioFilter[] = [];

  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!name || !id || seenIds.has(id)) {
      continue;
    }

    const rawFilter = isRecord(entry.filter) ? entry.filter : {};
    const filter: PortfolioFilter = {
      search: typeof rawFilter.search === "string" ? rawFilter.search : "",
      status:
        typeof rawFilter.status === "string" && rawFilter.status.trim()
          ? rawFilter.status.trim()
          : "all",
      priority:
        typeof rawFilter.priority === "string" && rawFilter.priority.trim()
          ? rawFilter.priority.trim()
          : "all",
      category:
        typeof rawFilter.category === "string" && rawFilter.category.trim()
          ? rawFilter.category.trim()
          : "all",
      tag: typeof rawFilter.tag === "string" ? rawFilter.tag.trim() : "",
      owner: typeof rawFilter.owner === "string" ? rawFilter.owner.trim() : "",
      overdueOnly: rawFilter.overdueOnly === true,
      atRiskOnly: rawFilter.atRiskOnly === true,
      upcomingMilestonesOnly: rawFilter.upcomingMilestonesOnly === true,
    };

    const groupBy: PortfolioGroupBy =
      typeof entry.groupBy === "string" &&
      (VALID_PORTFOLIO_GROUPS as readonly string[]).includes(entry.groupBy)
        ? (entry.groupBy as PortfolioGroupBy)
        : "none";

    const rawSort = isRecord(entry.sort) ? entry.sort : {};
    const sortField: ProjectSortField =
      typeof rawSort.field === "string" &&
      (VALID_SORT_FIELDS as readonly string[]).includes(rawSort.field)
        ? (rawSort.field as ProjectSortField)
        : "name";
    const sortDirection = rawSort.direction === "desc" ? "desc" : "asc";

    seenIds.add(id);
    result.push({
      id,
      name,
      filter,
      groupBy,
      sort: { field: sortField, direction: sortDirection },
    });
  }

  return result;
}

const SECRET_OPTION_KEY_PATTERN =
  /token|secret|password|apikey|api_key|auth|credential/i;

function normalizeIntegrationConfigs(
  raw: unknown,
): Record<string, IntegrationUserConfig> {
  if (!isRecord(raw)) {
    return {};
  }

  const allowedPermissions = new Set<string>(INTEGRATION_PERMISSIONS);
  const result: Record<string, IntegrationUserConfig> = {};

  for (const [providerId, rawConfig] of Object.entries(raw)) {
    const cleanId = providerId.trim().toLowerCase();
    if (!cleanId || !isRecord(rawConfig)) {
      continue;
    }

    const enabled =
      typeof rawConfig.enabled === "boolean" ? rawConfig.enabled : false;
    const consentGranted =
      typeof rawConfig.consentGranted === "boolean"
        ? rawConfig.consentGranted
        : false;
    const consentGrantedAt =
      consentGranted && typeof rawConfig.consentGrantedAt === "string"
        ? rawConfig.consentGrantedAt.trim() || null
        : null;

    const permissions: IntegrationPermission[] = [];
    if (Array.isArray(rawConfig.permissions)) {
      for (const perm of rawConfig.permissions) {
        if (
          typeof perm === "string" &&
          allowedPermissions.has(perm) &&
          !permissions.includes(perm as IntegrationPermission)
        ) {
          permissions.push(perm as IntegrationPermission);
        }
      }
    }

    const options: Record<string, string> = {};
    if (isRecord(rawConfig.options)) {
      for (const [optKey, optVal] of Object.entries(rawConfig.options)) {
        const trimmedKey = optKey.trim();
        if (!trimmedKey || SECRET_OPTION_KEY_PATTERN.test(trimmedKey)) {
          continue;
        }
        if (typeof optVal === "string") {
          const trimmedVal = optVal.trim();
          if (trimmedVal.length > 0) {
            options[trimmedKey] = trimmedVal;
          }
        }
      }
    }

    result[cleanId] = {
      enabled,
      consentGranted,
      consentGrantedAt,
      permissions,
      options,
    };
  }

  return result;
}

/**
 * Runs sequential, idempotent migrations on raw persisted settings data.
 */
export function migrateSettings(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) {
    return {};
  }

  const migrated: Record<string, unknown> = { ...raw };
  const rawVersion =
    typeof migrated.settingsVersion === "number" &&
    Number.isInteger(migrated.settingsVersion) &&
    migrated.settingsVersion >= 1
      ? migrated.settingsVersion
      : SETTINGS_SCHEMA_VERSION;

  migrated.settingsVersion = Math.max(rawVersion, SETTINGS_SCHEMA_VERSION);
  return migrated;
}

/**
 * Safely merges raw persisted data (from `Plugin.loadData()`) with defaults,
 * validating types and invariants so corrupted or partial configs never crash
 * the plugin or discard recoverable user settings.
 */
export function normalizeSettings(raw: unknown): ProjectForgeSettings {
  const defaults = createDefaultSettings();
  const migrated = migrateSettings(raw);

  const managedFolders = normalizeStringArray(
    migrated.managedFolders,
    normalizeFolderPath,
  );
  const excludedFolders = normalizeStringArray(
    migrated.excludedFolders,
    normalizeFolderPath,
  );

  const defaultProjectFolder =
    typeof migrated.defaultProjectFolder === "string"
      ? normalizeFolderPath(migrated.defaultProjectFolder)
      : defaults.defaultProjectFolder;

  const createProjectDedicatedFolder =
    typeof migrated.createProjectDedicatedFolder === "boolean"
      ? migrated.createProjectDedicatedFolder
      : defaults.createProjectDedicatedFolder;

  const createProjectSubfolders =
    typeof migrated.createProjectSubfolders === "boolean"
      ? migrated.createProjectSubfolders
      : defaults.createProjectSubfolders;

  const parsedSubfolders = normalizeStringArray(
    migrated.projectSubfolders,
    normalizeFolderPath,
  );
  const projectSubfolders =
    parsedSubfolders.length > 0 ? parsedSubfolders : defaults.projectSubfolders;

  const defaultTemplateId =
    typeof migrated.defaultTemplateId === "string" &&
    migrated.defaultTemplateId.trim().length > 0
      ? migrated.defaultTemplateId.trim()
      : defaults.defaultTemplateId;

  const customTemplatePath =
    typeof migrated.customTemplatePath === "string"
      ? normalizeFolderPath(migrated.customTemplatePath)
      : defaults.customTemplatePath;

  const customMeetingTemplatePath =
    typeof migrated.customMeetingTemplatePath === "string"
      ? normalizeFolderPath(migrated.customMeetingTemplatePath)
      : defaults.customMeetingTemplatePath;

  const customAnalysisTemplatePath =
    typeof migrated.customAnalysisTemplatePath === "string"
      ? normalizeFolderPath(migrated.customAnalysisTemplatePath)
      : defaults.customAnalysisTemplatePath;

  const projectTypeValue =
    typeof migrated.projectTypeValue === "string" &&
    migrated.projectTypeValue.trim().length > 0
      ? migrated.projectTypeValue.trim()
      : defaults.projectTypeValue;

  const parsedStatuses = normalizeStringArray(migrated.availableStatuses, (s) =>
    s.trim(),
  );
  const availableStatuses =
    parsedStatuses.length > 0 ? parsedStatuses : defaults.availableStatuses;

  const parsedPriorities = normalizeStringArray(
    migrated.availablePriorities,
    (p) => p.trim(),
  );
  const availablePriorities =
    parsedPriorities.length > 0
      ? parsedPriorities
      : defaults.availablePriorities;

  const availableCategories = normalizeStringArray(
    migrated.availableCategories,
    (c) => c.trim(),
  );

  const statusWorkflow = normalizeStatusWorkflow(
    migrated.statusWorkflow,
    availableStatuses,
  );

  const savedPortfolioFilters = normalizeSavedPortfolioFilters(
    migrated.savedPortfolioFilters,
  );

  const rawWindowDays = migrated.portfolioUpcomingWindowDays;
  const portfolioUpcomingWindowDays =
    typeof rawWindowDays === "number" &&
    Number.isInteger(rawWindowDays) &&
    rawWindowDays >= 1 &&
    rawWindowDays <= 365
      ? rawWindowDays
      : DEFAULT_PORTFOLIO_UPCOMING_DAYS;

  const rawDefaultStatus =
    typeof migrated.defaultStatus === "string"
      ? migrated.defaultStatus.trim()
      : "";
  const defaultStatus = availableStatuses.includes(rawDefaultStatus)
    ? rawDefaultStatus
    : availableStatuses.includes(defaults.defaultStatus)
      ? defaults.defaultStatus
      : (availableStatuses[0] ?? defaults.defaultStatus);

  const rawDefaultPriority =
    typeof migrated.defaultPriority === "string"
      ? migrated.defaultPriority.trim()
      : "";
  const defaultPriority = availablePriorities.includes(rawDefaultPriority)
    ? rawDefaultPriority
    : availablePriorities.includes(defaults.defaultPriority)
      ? defaults.defaultPriority
      : (availablePriorities[0] ?? defaults.defaultPriority);

  const propertyMapping = normalizePropertyMapping(migrated.propertyMapping);
  const kanbanColumns = normalizeKanbanColumns(migrated.kanbanColumns);
  const calendarWeekStart: CalendarWeekStart =
    migrated.calendarWeekStart === "sunday" ? "sunday" : "monday";

  const openViewOnStartup =
    typeof migrated.openViewOnStartup === "boolean"
      ? migrated.openViewOnStartup
      : defaults.openViewOnStartup;

  const externalIntegrationsEnabled =
    typeof migrated.externalIntegrationsEnabled === "boolean"
      ? migrated.externalIntegrationsEnabled
      : defaults.externalIntegrationsEnabled;

  const integrationConfigs = normalizeIntegrationConfigs(
    migrated.integrationConfigs,
  );

  const knowledgeAutomationEnabled =
    typeof migrated.knowledgeAutomationEnabled === "boolean"
      ? migrated.knowledgeAutomationEnabled
      : defaults.knowledgeAutomationEnabled;

  const rawFeatures = isRecord(migrated.automationFeatures)
    ? migrated.automationFeatures
    : {};
  const automationFeatures = {
    meetingActionExtraction:
      typeof rawFeatures.meetingActionExtraction === "boolean"
        ? rawFeatures.meetingActionExtraction
        : defaults.automationFeatures.meetingActionExtraction,
    taskSuggestions:
      typeof rawFeatures.taskSuggestions === "boolean"
        ? rawFeatures.taskSuggestions
        : defaults.automationFeatures.taskSuggestions,
    statusSummaries:
      typeof rawFeatures.statusSummaries === "boolean"
        ? rawFeatures.statusSummaries
        : defaults.automationFeatures.statusSummaries,
    relationshipSuggestions:
      typeof rawFeatures.relationshipSuggestions === "boolean"
        ? rawFeatures.relationshipSuggestions
        : defaults.automationFeatures.relationshipSuggestions,
  };

  const rawSummaryDays = migrated.automationSummaryWindowDays;
  const automationSummaryWindowDays =
    typeof rawSummaryDays === "number" &&
    Number.isInteger(rawSummaryDays) &&
    rawSummaryDays >= 1 &&
    rawSummaryDays <= 365
      ? rawSummaryDays
      : DEFAULT_AUTOMATION_SUMMARY_WINDOW_DAYS;

  const settingsVersion =
    typeof migrated.settingsVersion === "number"
      ? migrated.settingsVersion
      : SETTINGS_SCHEMA_VERSION;

  const language: ProjectForgeSettings["language"] =
    migrated.language === "en" ||
    migrated.language === "pt-BR" ||
    migrated.language === "es"
      ? migrated.language
      : "auto";

  const obsidianTasksCompat =
    typeof migrated.obsidianTasksCompat === "boolean"
      ? migrated.obsidianTasksCompat
      : defaults.obsidianTasksCompat;

  const dailyNotesFolder =
    typeof migrated.dailyNotesFolder === "string"
      ? normalizeFolderPath(migrated.dailyNotesFolder)
      : defaults.dailyNotesFolder;

  const rawWorkingDays = Array.isArray(migrated.workingDays)
    ? migrated.workingDays.filter(
        (d): d is number =>
          typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6,
      )
    : [];
  const workingDays =
    rawWorkingDays.length > 0
      ? [...new Set(rawWorkingDays)].sort((a, b) => a - b)
      : [...defaults.workingDays];

  const holidays = normalizeStringArray(migrated.holidays, (h) => h.trim()).filter(
    (h) => /^\d{4}-\d{2}-\d{2}$/.test(h),
  );

  const weeklyCapacityHours =
    typeof migrated.weeklyCapacityHours === "number" &&
    Number.isFinite(migrated.weeklyCapacityHours) &&
    migrated.weeklyCapacityHours >= 1 &&
    migrated.weeklyCapacityHours <= 168
      ? migrated.weeklyCapacityHours
      : defaults.weeklyCapacityHours;

  const kanbanAgingDays =
    typeof migrated.kanbanAgingDays === "number" &&
    Number.isInteger(migrated.kanbanAgingDays) &&
    migrated.kanbanAgingDays >= 1 &&
    migrated.kanbanAgingDays <= 365
      ? migrated.kanbanAgingDays
      : defaults.kanbanAgingDays;

  const defaultCurrency =
    typeof migrated.defaultCurrency === "string" &&
    migrated.defaultCurrency.trim().length > 0
      ? migrated.defaultCurrency.trim().slice(0, 8)
      : defaults.defaultCurrency;

  const pomodoroFocusMinutes =
    typeof migrated.pomodoroFocusMinutes === "number" &&
    Number.isInteger(migrated.pomodoroFocusMinutes) &&
    migrated.pomodoroFocusMinutes >= 5 &&
    migrated.pomodoroFocusMinutes <= 180
      ? migrated.pomodoroFocusMinutes
      : defaults.pomodoroFocusMinutes;

  return {
    settingsVersion,
    managedFolders,
    excludedFolders,
    defaultProjectFolder,
    createProjectDedicatedFolder,
    createProjectSubfolders,
    projectSubfolders,
    defaultTemplateId,
    customTemplatePath,
    customMeetingTemplatePath,
    customAnalysisTemplatePath,
    projectTypeValue,
    defaultStatus,
    defaultPriority,
    availableStatuses,
    availablePriorities,
    availableCategories,
    statusWorkflow,
    savedPortfolioFilters,
    portfolioUpcomingWindowDays,
    propertyMapping,
    kanbanColumns,
    calendarWeekStart,
    openViewOnStartup,
    externalIntegrationsEnabled,
    integrationConfigs,
    knowledgeAutomationEnabled,
    automationFeatures,
    automationSummaryWindowDays,
    language,
    obsidianTasksCompat,
    dailyNotesFolder,
    workingDays,
    holidays,
    weeklyCapacityHours,
    kanbanAgingDays,
    defaultCurrency,
    pomodoroFocusMinutes,
  };
}
