/**
 * Current schema version for plugin configuration persisted in `data.json`.
 */
export const SETTINGS_SCHEMA_VERSION = 1;

/**
 * Current schema version for Project Forge Markdown documents.
 */
export const DOCUMENT_SCHEMA_VERSION = 1;

/**
 * Built-in default project lifecycle statuses.
 * Users may customize or extend these via plugin settings.
 */
export type DefaultProjectStatus =
  "planned" | "active" | "on-hold" | "completed" | "archived";

/**
 * Built-in default priority levels.
 * Users may customize or extend these via plugin settings.
 */
export type DefaultProjectPriority = "low" | "medium" | "high" | "critical";

/**
 * Standard task lifecycle statuses.
 */
export type TaskStatus =
  "todo" | "in-progress" | "blocked" | "done" | "cancelled";

export const TASK_STATUSES: readonly TaskStatus[] = [
  "todo",
  "in-progress",
  "blocked",
  "done",
  "cancelled",
];

export type TaskCategory = "task" | "lab" | "analysis";

export const TASK_CATEGORIES: readonly TaskCategory[] = [
  "task",
  "lab",
  "analysis",
];

/**
 * Standard milestone lifecycle statuses.
 */
export type MilestoneStatus = "planned" | "in-progress" | "achieved" | "missed";

export const MILESTONE_STATUSES: readonly MilestoneStatus[] = [
  "planned",
  "in-progress",
  "achieved",
  "missed",
];

/**
 * Controls how a project's completion progress is determined.
 */
export type ProgressMode = "auto" | "manual";

/**
 * Canonical frontmatter property names mapped to user-configurable YAML keys.
 * Every read and write to project frontmatter resolves through this mapping
 * so Project Forge works non-destructively with existing vault conventions.
 */
export interface PropertyMapping {
  type: string;
  id: string;
  name: string;
  description: string;
  category: string;
  status: string;
  priority: string;
  startDate: string;
  endDate: string;
  progress: string;
  owner: string;
  tags: string;
}

export interface KanbanColumnConfig {
  id: string;
  title: string;
  status: TaskStatus;
  wipLimit: number | null;
}

export type CalendarWeekStart = "monday" | "sunday";

/**
 * Semantic workflow phase for custom project statuses, allowing derived
 * portfolio indicators (Active, Planned, Paused, Completed, Archived) to remain
 * accurate regardless of user-defined status names.
 */
export type StatusPhase =
  "planned" | "active" | "paused" | "completed" | "archived";

export const STATUS_PHASES: readonly StatusPhase[] = [
  "planned",
  "active",
  "paused",
  "completed",
  "archived",
];

/**
 * Configurable workflow rule for a project status.
 */
export interface StatusWorkflowStep {
  status: string;
  phase: StatusPhase;
  nextStatuses: string[];
}

export type PortfolioGroupBy =
  "none" | "status" | "category" | "priority" | "owner" | "tag";

export type PortfolioScale = "week" | "month" | "quarter";

export type ProjectScheduleHealth =
  "on-track" | "behind" | "at-risk" | "overdue" | "completed" | "unscheduled";

export interface PortfolioFilter extends ProjectFilter {
  overdueOnly?: boolean;
  atRiskOnly?: boolean;
  upcomingMilestonesOnly?: boolean;
}

export interface SavedPortfolioFilter {
  id: string;
  name: string;
  filter: PortfolioFilter;
  groupBy: PortfolioGroupBy;
  sort: ProjectSortOptions;
}

/**
 * Plugin configuration stored in `.obsidian/plugins/project-forge/data.json`.
 * Strictly separated from user project data (Markdown notes) and ephemeral
 * in-memory caches.
 */
export interface ProjectForgeSettings {
  settingsVersion: number;
  managedFolders: string[];
  excludedFolders: string[];
  defaultProjectFolder: string;
  createProjectDedicatedFolder: boolean;
  createProjectSubfolders: boolean;
  projectSubfolders: string[];
  defaultTemplateId: string;
  customTemplatePath: string;
  customMeetingTemplatePath: string;
  customAnalysisTemplatePath: string;
  projectTypeValue: string;
  defaultStatus: string;
  defaultPriority: string;
  availableStatuses: string[];
  availablePriorities: string[];
  availableCategories: string[];
  statusWorkflow: StatusWorkflowStep[];
  savedPortfolioFilters: SavedPortfolioFilter[];
  portfolioUpcomingWindowDays: number;
  propertyMapping: PropertyMapping;
  kanbanColumns: KanbanColumnConfig[];
  calendarWeekStart: CalendarWeekStart;
  externalIntegrationsEnabled: boolean;
  integrationConfigs: Record<string, IntegrationUserConfig>;
  knowledgeAutomationEnabled: boolean;
  automationFeatures: KnowledgeAutomationFeatures;
  automationSummaryWindowDays: number;
  openViewOnStartup: boolean;
  language: "auto" | "en" | "pt-BR" | "es";
  obsidianTasksCompat: boolean;
  dailyNotesFolder: string;
  workingDays: number[];
  holidays: string[];
  weeklyCapacityHours: number;
  kanbanAgingDays: number;
  defaultCurrency: string;
  pomodoroFocusMinutes: number;
}

/**
 * Canonical in-memory representation of a project's structured metadata.
 */
export interface ProjectMetadata {
  id: string;
  filePath: string;
  name: string;
  description: string;
  category: string;
  status: string;
  priority: string;
  startDate: string | null;
  endDate: string | null;
  progress: number | null;
  progressMode: ProgressMode;
  owner: string;
  tags: string[];
  budget?: number | null;
  currency?: string;
  customProperties: Record<string, unknown>;
}

/**
 * Canonical Phase 2 Task entity persisted as a standard Markdown checklist item
 * inside its parent project note.
 */
export interface TaskRecord {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  category?: TaskCategory;
  priority: string;
  startDate: string | null;
  dueDate: string | null;
  completedDate: string | null;
  progress: number;
  owner: string;
  dependencies: string[];
  relatedNotes: string[];
  /**
   * Optional parent task ID for hierarchical Work Breakdown Structure (WBS).
   */
  parentTaskId?: string | null;
  /**
   * Optional estimated workload effort in hours.
   */
  estimatedHours?: number | null;
  /**
   * Optional actual logged effort in hours.
   */
  actualHours?: number | null;
  /**
   * Optional captured baseline start date (YYYY-MM-DD).
   */
  baselineStartDate?: string | null;
  /**
   * Optional captured baseline due date (YYYY-MM-DD).
   */
  baselineDueDate?: string | null;
  /**
   * Optional recurrence rule (e.g. "daily", "weekly", "monthly", "every 2 weeks").
   */
  recurrence?: string | null;
  /**
   * Optional ISO date when the task entered `in-progress` (for Cycle Time / Aging).
   */
  startedDate?: string | null;
  /**
   * Optional planned and actual monetary cost for lightweight Budget / EVM tracking.
   */
  cost?: number | null;
  actualCost?: number | null;
  /**
   * Storage mode: inline checklist item in project note (default) or standalone Task-per-Note.
   */
  storageMode?: "inline" | "note";
  /**
   * Vault-relative path when `storageMode === "note"`.
   */
  noteFilePath?: string;
  /**
   * 0-based line index inside the parent project note (ephemeral runtime pointer).
   */
  lineIndex: number;
  /**
   * Whether the Markdown line already stores an explicit `[id:: pft-...]` token.
   */
  hasExplicitId: boolean;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  status?: TaskStatus;
  category?: TaskCategory;
  priority?: string;
  startDate?: string | null;
  dueDate?: string | null;
  completedDate?: string | null;
  progress?: number | null;
  owner?: string;
  dependencies?: string[];
  relatedNotes?: string[];
  parentTaskId?: string | null;
  estimatedHours?: number | null;
  actualHours?: number | null;
  baselineStartDate?: string | null;
  baselineDueDate?: string | null;
  recurrence?: string | null;
  startedDate?: string | null;
  cost?: number | null;
  actualCost?: number | null;
}

export interface UpdateTaskInput {
  title?: string;
  description?: string;
  status?: TaskStatus;
  category?: TaskCategory;
  priority?: string;
  startDate?: string | null;
  dueDate?: string | null;
  completedDate?: string | null;
  progress?: number | null;
  owner?: string;
  dependencies?: string[];
  relatedNotes?: string[];
  parentTaskId?: string | null;
  estimatedHours?: number | null;
  actualHours?: number | null;
  baselineStartDate?: string | null;
  baselineDueDate?: string | null;
  recurrence?: string | null;
  startedDate?: string | null;
  cost?: number | null;
  actualCost?: number | null;
}

export interface TaskFilter {
  search?: string;
  projectId?: string;
  status?: string;
  category?: string;
  priority?: string;
  owner?: string;
  overdueOnly?: boolean;
}

export type TaskSortField =
  "dueDate" | "startDate" | "priority" | "status" | "title" | "progress";

export type TaskGroupBy = "none" | "status" | "priority" | "owner" | "project";

export interface TaskSortOptions {
  field: TaskSortField;
  direction: ProjectSortDirection;
}

export interface TaskGroup {
  key: string;
  label: string;
  tasks: TaskRecord[];
}

/**
 * Canonical Phase 2 Milestone entity persisted under `## Milestones` in its
 * parent project note.
 */
export interface MilestoneRecord {
  id: string;
  projectId: string;
  title: string;
  status: MilestoneStatus;
  plannedDate: string | null;
  actualDate: string | null;
  deliverables: string[];
  relatedNotes: string[];
  /**
   * 0-based line index inside the parent project note (ephemeral runtime pointer).
   */
  lineIndex: number;
  /**
   * Whether the Markdown line already stores an explicit `[id:: pfm-...]` token.
   */
  hasExplicitId: boolean;
}

export interface CreateMilestoneInput {
  title: string;
  status?: MilestoneStatus;
  plannedDate?: string | null;
  actualDate?: string | null;
  deliverables?: string[];
  relatedNotes?: string[];
}

export interface UpdateMilestoneInput {
  title?: string;
  status?: MilestoneStatus;
  plannedDate?: string | null;
  actualDate?: string | null;
  deliverables?: string[];
  relatedNotes?: string[];
}

export interface MilestoneFilter {
  search?: string;
  projectId?: string;
  status?: string;
}

/**
 * Summary of Markdown checkbox tasks detected inside a project note.
 */
export interface TaskSummary {
  total: number;
  completed: number;
  open: number;
}

/**
 * Summary of milestone items detected under a Milestones section.
 */
export interface MilestoneSummary {
  total: number;
  achieved: number;
  upcoming: number;
}

/**
 * Consistent progress summary combining manual override policy, task progress
 * average, status breakdown, overdue count, and milestone achievement.
 */
export interface ProjectProgressSummary {
  effectiveProgress: number | null;
  autoProgress: number | null;
  manualProgress: number | null;
  mode: ProgressMode;
  totalTasks: number;
  activeTasks: number;
  completedTasks: number;
  inProgressTasks: number;
  blockedTasks: number;
  overdueTasks: number;
  totalMilestones: number;
  achievedMilestones: number;
  missedMilestones: number;
}

/**
 * Indexed project record combining frontmatter metadata with derived,
 * reconstructable note statistics, tasks, milestones, and links.
 */
export interface ProjectRecord extends ProjectMetadata {
  basename: string;
  folderPath: string;
  modifiedAt: number;
  hasExplicitId: boolean;
  taskSummary: TaskSummary;
  milestoneSummary: MilestoneSummary;
  relatedNotePaths: string[];
}

export interface CreateProjectInput {
  name: string;
  description?: string;
  category?: string;
  status?: string;
  priority?: string;
  startDate?: string | null;
  endDate?: string | null;
  progress?: number | null;
  owner?: string;
  tags?: string[];
  folderPath?: string;
  templateId?: string;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  category?: string;
  status?: string;
  priority?: string;
  startDate?: string | null;
  endDate?: string | null;
  progress?: number | null;
  owner?: string;
  tags?: string[];
}

export interface ProjectFilter {
  search?: string;
  status?: string;
  priority?: string;
  category?: string;
  tag?: string;
  owner?: string;
}

export type ProjectSortField =
  | "name"
  | "category"
  | "status"
  | "priority"
  | "startDate"
  | "endDate"
  | "progress"
  | "updated";

export type ProjectSortDirection = "asc" | "desc";

export interface ProjectSortOptions {
  field: ProjectSortField;
  direction: ProjectSortDirection;
}

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  body: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

// ============================================================================
// Phase 5: Knowledge Management
// ============================================================================

export type KnowledgeCategory =
  "general" | "meeting" | "research" | "analysis" | "documentation";

export const KNOWLEDGE_CATEGORIES: readonly KnowledgeCategory[] = [
  "general",
  "meeting",
  "research",
  "analysis",
  "documentation",
];

export type RelatedNoteSource = "manual" | "backlink" | "metadata" | "outgoing";

export interface MeetingNoteSummary {
  meetingDate: string | null;
  participants: string[];
  decisions: string[];
  actionItemsTotal: number;
  actionItemsCompleted: number;
  relatedTaskIds: string[];
}

export interface RelatedNoteRecord {
  filePath: string;
  basename: string;
  category: KnowledgeCategory;
  sources: RelatedNoteSource[];
  preview: string;
  noteDate: string | null;
  modifiedAt: number;
  meetingSummary: MeetingNoteSummary | null;
}

export interface DecisionRecord {
  id: string;
  projectId: string;
  title: string;
  date: string | null;
  context: string;
  relatedNotes: string[];
  relatedTasks: string[];
  attachments: string[];
  lineIndex: number;
  hasExplicitId: boolean;
}

export interface CreateDecisionInput {
  title: string;
  date?: string | null;
  context?: string;
  relatedNotes?: string[];
  relatedTasks?: string[];
  attachments?: string[];
}

export interface UpdateDecisionInput {
  title?: string;
  date?: string | null;
  context?: string;
  relatedNotes?: string[];
  relatedTasks?: string[];
  attachments?: string[];
}

export type LabTestStatus =
  "planned" | "in-progress" | "completed" | "failed" | "cancelled";

export const LAB_TEST_STATUSES: readonly LabTestStatus[] = [
  "planned",
  "in-progress",
  "completed",
  "failed",
  "cancelled",
];

/**
 * Traceability record for a laboratory test persisted under `## Lab Tests`
 * in the parent project Markdown note.
 */
export interface LabTestRecord {
  id: string;
  projectId: string;
  code: string;
  title: string;
  status: LabTestStatus;
  startDate: string | null;
  expectedEndDate: string | null;
  actualEndDate: string | null;
  reportNote: string;
  reportAttachments: string[];
  notes: string;
  lineIndex: number;
  hasExplicitId: boolean;
}

export interface CreateLabTestInput {
  code: string;
  title?: string;
  status?: LabTestStatus;
  startDate?: string | null;
  expectedEndDate?: string | null;
  actualEndDate?: string | null;
  reportNote?: string;
  reportAttachments?: string[];
  notes?: string;
}

export type GalleryItemKind = "image" | "document";

export type GallerySourceKind = "gallery" | "decision" | "lab";

/**
 * Explicit media/document entry persisted under `## Gallery` in a project note.
 */
export interface GalleryRecord {
  id: string;
  projectId: string;
  filePath: string;
  kind: GalleryItemKind;
  caption: string;
  lineIndex: number;
  hasExplicitId: boolean;
}

export interface CreateGalleryItemInput {
  filePath: string;
  kind?: GalleryItemKind;
  caption?: string;
}

export interface GallerySourceRef {
  kind: GallerySourceKind;
  label: string;
  entityId?: string;
}

/**
 * Deduplicated gallery entry shown in the Project Dashboard, aggregating
 * explicit `## Gallery` items, Decision attachments, and Lab Test attachments.
 */
export interface UnifiedGalleryItem {
  filePath: string;
  fileName: string;
  extensionLabel: string;
  kind: GalleryItemKind;
  caption: string;
  galleryId: string | null;
  sources: GallerySourceRef[];
}

export interface UpdateLabTestInput {
  code?: string;
  title?: string;
  status?: LabTestStatus;
  startDate?: string | null;
  expectedEndDate?: string | null;
  actualEndDate?: string | null;
  reportNote?: string;
  reportAttachments?: string[];
  notes?: string;
}

export interface RelatedUnfiledNote {
  filePath: string;
  basename: string;
  matchReasons: Array<"name" | "metadata" | "link">;
  suggestedSubfolder: string;
}

export type KnowledgeTimelineEventKind =
  | "meeting"
  | "research"
  | "analysis"
  | "documentation"
  | "decision"
  | "lab-test"
  | "milestone"
  | "task";

export interface KnowledgeTimelineEvent {
  id: string;
  kind: KnowledgeTimelineEventKind;
  date: string;
  title: string;
  summary: string;
  filePath?: string;
  taskId?: string;
  milestoneId?: string;
  decisionId?: string;
  labTestId?: string;
}

// ============================================================================
// Phase 7: Advanced Project Management (WBS, Baselines, Risks, Issues, Reports)
// ============================================================================

export type RiskProbability = "low" | "medium" | "high";
export const RISK_PROBABILITIES: readonly RiskProbability[] = [
  "low",
  "medium",
  "high",
];

export type RiskImpact = "low" | "medium" | "high" | "critical";
export const RISK_IMPACTS: readonly RiskImpact[] = [
  "low",
  "medium",
  "high",
  "critical",
];

export type RiskStatus = "open" | "mitigating" | "monitoring" | "closed";
export const RISK_STATUSES: readonly RiskStatus[] = [
  "open",
  "mitigating",
  "monitoring",
  "closed",
];

export interface RiskRecord {
  id: string;
  projectId: string;
  description: string;
  probability: RiskProbability;
  impact: RiskImpact;
  mitigation: string;
  owner: string;
  status: RiskStatus;
  lineIndex: number;
  hasExplicitId: boolean;
}

export interface CreateRiskInput {
  description: string;
  probability?: RiskProbability;
  impact?: RiskImpact;
  mitigation?: string;
  owner?: string;
  status?: RiskStatus;
}

export interface UpdateRiskInput {
  description?: string;
  probability?: RiskProbability;
  impact?: RiskImpact;
  mitigation?: string;
  owner?: string;
  status?: RiskStatus;
}

export type IssueSeverity = "low" | "medium" | "high" | "critical";
export const ISSUE_SEVERITIES: readonly IssueSeverity[] = [
  "low",
  "medium",
  "high",
  "critical",
];

export type IssueStatus = "open" | "investigating" | "resolved" | "closed";
export const ISSUE_STATUSES: readonly IssueStatus[] = [
  "open",
  "investigating",
  "resolved",
  "closed",
];

export interface IssueRecord {
  id: string;
  projectId: string;
  title: string;
  description: string;
  severity: IssueSeverity;
  status: IssueStatus;
  owner: string;
  reportedDate: string | null;
  resolvedDate: string | null;
  relatedTasks: string[];
  lineIndex: number;
  hasExplicitId: boolean;
}

export interface CreateIssueInput {
  title: string;
  description?: string;
  severity?: IssueSeverity;
  status?: IssueStatus;
  owner?: string;
  reportedDate?: string | null;
  resolvedDate?: string | null;
  relatedTasks?: string[];
}

export interface UpdateIssueInput {
  title?: string;
  description?: string;
  severity?: IssueSeverity;
  status?: IssueStatus;
  owner?: string;
  reportedDate?: string | null;
  resolvedDate?: string | null;
  relatedTasks?: string[];
}

export type ChangeLogCategory =
  "scope" | "schedule" | "baseline" | "risk" | "decision" | "other";

export const CHANGE_LOG_CATEGORIES: readonly ChangeLogCategory[] = [
  "scope",
  "schedule",
  "baseline",
  "risk",
  "decision",
  "other",
];

export interface ChangeLogEntry {
  id: string;
  projectId: string;
  date: string;
  category: ChangeLogCategory;
  summary: string;
  impact: string;
  author: string;
  lineIndex: number;
  hasExplicitId: boolean;
}

export interface CreateChangeLogInput {
  date?: string;
  category?: ChangeLogCategory;
  summary: string;
  impact?: string;
  author?: string;
}

export type HealthLevel = "healthy" | "watch" | "at-risk" | "critical";

export type ProjectReportType =
  "status" | "milestones" | "overdue" | "risks" | "completion";

// ============================================================================
// Phase 8: External Integrations & External Link Manager
// ============================================================================

export type ExternalLinkKind =
  "url" | "cloud-folder" | "document" | "project-ref";

export const EXTERNAL_LINK_KINDS: readonly ExternalLinkKind[] = [
  "url",
  "cloud-folder",
  "document",
  "project-ref",
];

export type ExternalProviderId =
  | "generic"
  | "github"
  | "gitlab"
  | "google-drive"
  | "sharepoint"
  | "planner"
  | "teams"
  | "jira"
  | "linear"
  | "trello"
  | "caldav";

export const EXTERNAL_PROVIDER_IDS: readonly ExternalProviderId[] = [
  "generic",
  "github",
  "gitlab",
  "google-drive",
  "sharepoint",
  "planner",
  "teams",
  "jira",
  "linear",
  "trello",
  "caldav",
];

export interface ExternalLinkRecord {
  id: string;
  projectId: string;
  label: string;
  url: string;
  kind: ExternalLinkKind;
  provider: ExternalProviderId;
  externalRef: string;
  notes: string;
  lineIndex: number;
  hasExplicitId: boolean;
}

export interface CreateExternalLinkInput {
  label: string;
  url: string;
  kind?: ExternalLinkKind;
  provider?: ExternalProviderId;
  externalRef?: string;
  notes?: string;
}

export interface UpdateExternalLinkInput {
  label?: string;
  url?: string;
  kind?: ExternalLinkKind;
  provider?: ExternalProviderId;
  externalRef?: string;
  notes?: string;
}

export type IntegrationPermission =
  "read:metadata" | "read:items" | "create:links";

export const INTEGRATION_PERMISSIONS: readonly IntegrationPermission[] = [
  "read:metadata",
  "read:items",
  "create:links",
];

/**
 * Non-secret per-integration configuration persisted in `data.json`.
 * Tokens, API keys, and secrets MUST NEVER be stored here or in Markdown.
 */
export interface IntegrationUserConfig {
  enabled: boolean;
  consentGranted: boolean;
  consentGrantedAt: string | null;
  permissions: IntegrationPermission[];
  options: Record<string, string>;
}

// ============================================================================
// Phase 9: Optional Knowledge Automation (100% Local, Opt-In, Non-Destructive)
// ============================================================================

export interface KnowledgeAutomationFeatures {
  meetingActionExtraction: boolean;
  taskSuggestions: boolean;
  statusSummaries: boolean;
  relationshipSuggestions: boolean;
}

export type SuggestionConfidence = "high" | "medium" | "low";

export interface MeetingActionItemSuggestion {
  id: string;
  projectId: string;
  sourceFilePath: string;
  sourceBasename: string;
  meetingDate: string | null;
  title: string;
  suggestedOwner: string;
  suggestedDueDate: string | null;
  suggestedCategory: TaskCategory;
  alreadyTracked: boolean;
}

export type TaskSuggestionSource =
  "milestone" | "risk" | "issue" | "lab-test" | "note-checkbox";

export interface TaskSuggestion {
  id: string;
  projectId: string;
  title: string;
  reason: string;
  sourceType: TaskSuggestionSource;
  sourceLabel: string;
  sourceFilePath?: string;
  confidence: SuggestionConfidence;
  suggestedPriority: string;
  suggestedCategory: TaskCategory;
  suggestedDueDate: string | null;
  suggestedOwner: string;
}

export interface RelationshipSuggestion {
  filePath: string;
  basename: string;
  score: number;
  confidence: SuggestionConfidence;
  reasons: string[];
  suggestedCategory: KnowledgeCategory;
}

export interface AutomatedStatusSummary {
  projectId: string;
  projectName: string;
  generatedAt: string;
  windowDays: number;
  headline: string;
  markdown: string;
  metrics: {
    completionPercent: number;
    completedRecentCount: number;
    openTasksCount: number;
    overdueTasksCount: number;
    blockedTasksCount: number;
    openHighRisksCount: number;
    openIssuesCount: number;
    activeLabTestsCount: number;
  };
}
