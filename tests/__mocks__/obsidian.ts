/**
 * Lightweight mock of the official Obsidian API for unit testing in Node.
 * Provides only the public API surface used by Project Forge.
 */

export interface MockElement {
  tagName: string;
  classes: string[];
  attributes: Record<string, string>;
  text: string;
  value: string;
  disabled: boolean;
  style: Record<string, string>;
  children: MockElement[];
  listeners: Record<string, Array<() => void>>;
  empty: () => void;
  addClass: (cls: string) => void;
  removeClass: (cls: string) => void;
  setText: (text: string) => void;
  setAttribute: (name: string, value: string) => void;
  addEventListener: (event: string, fn: () => void) => void;
  createEl: (
    tag: string,
    opts?: {
      text?: string;
      cls?: string;
      value?: string;
      attr?: Record<string, string>;
    },
  ) => MockElement;
  createDiv: (opts?: {
    text?: string;
    cls?: string;
    attr?: Record<string, string>;
  }) => MockElement;
  createSpan: (opts?: {
    text?: string;
    cls?: string;
    attr?: Record<string, string>;
  }) => MockElement;
}

export function createMockElement(
  tagName = "div",
  opts?: {
    text?: string;
    cls?: string;
    value?: string;
    attr?: Record<string, string>;
  },
): MockElement {
  const el: MockElement = {
    tagName,
    classes: opts?.cls ? opts.cls.split(/\s+/).filter(Boolean) : [],
    attributes: { ...(opts?.attr ?? {}) },
    text: opts?.text ?? "",
    value: opts?.value ?? "",
    disabled: false,
    style: {},
    children: [],
    listeners: {},
    empty() {
      this.children = [];
      this.text = "";
    },
    addClass(cls: string) {
      if (!this.classes.includes(cls)) {
        this.classes.push(cls);
      }
    },
    removeClass(cls: string) {
      this.classes = this.classes.filter((c) => c !== cls);
    },
    setText(text: string) {
      this.text = text;
    },
    setAttribute(name: string, value: string) {
      this.attributes[name] = value;
    },
    addEventListener(event: string, fn: () => void) {
      if (!this.listeners[event]) {
        this.listeners[event] = [];
      }
      this.listeners[event]!.push(fn);
    },
    createEl(tag, childOpts) {
      const child = createMockElement(tag, childOpts);
      this.children.push(child);
      return child;
    },
    createDiv(childOpts) {
      return this.createEl("div", childOpts);
    },
    createSpan(childOpts) {
      return this.createEl("span", childOpts);
    },
  };
  return el;
}

export function normalizePath(path: string): string {
  return path
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

export abstract class TAbstractFile {
  path: string;
  name: string;

  constructor(path: string) {
    this.path = normalizePath(path);
    const parts = this.path.split("/");
    this.name = parts[parts.length - 1] ?? "";
  }
}

export class TFolder extends TAbstractFile {}

export class TFile extends TAbstractFile {
  basename: string;
  extension: string;
  stat: { ctime: number; mtime: number; size: number };

  constructor(path: string, mtime = Date.now()) {
    super(path);
    const dotIdx = this.name.lastIndexOf(".");
    if (dotIdx === -1) {
      this.basename = this.name;
      this.extension = "";
    } else {
      this.basename = this.name.slice(0, dotIdx);
      this.extension = this.name.slice(dotIdx + 1);
    }
    this.stat = { ctime: mtime, mtime, size: 0 };
  }
}

export interface EventRef {
  event: string;
  cb: (...args: unknown[]) => void;
}

export interface Command {
  id: string;
  name: string;
  callback?: () => void;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  minAppVersion: string;
  description: string;
  author: string;
}

export interface ViewState {
  type: string;
  active?: boolean;
  state?: Record<string, unknown>;
}

export interface ViewStateResult {
  history?: boolean;
}

export class WorkspaceLeaf {
  view: unknown = null;
  viewState: ViewState | null = null;
  openedFiles: TFile[] = [];

  async setViewState(state: ViewState): Promise<void> {
    this.viewState = state;
  }

  async openFile(file: TFile): Promise<void> {
    this.openedFiles.push(file);
  }
}

export class Workspace {
  private leaves: WorkspaceLeaf[] = [];
  private layoutReadyCallbacks: Array<() => void> = [];
  revealedLeaves: WorkspaceLeaf[] = [];
  openedLinks: Array<{ linktext: string; sourcePath: string }> = [];
  lastPlacement: "tab" | "sidebar" | null = null;

  async openLinkText(
    linktext: string,
    sourcePath: string,
    _newLeaf?: unknown,
  ): Promise<void> {
    this.openedLinks.push({ linktext, sourcePath });
  }

  getLeavesOfType(type: string): WorkspaceLeaf[] {
    return this.leaves.filter((leaf) => leaf.viewState?.type === type);
  }

  getLeaf(_newLeaf?: unknown): WorkspaceLeaf {
    const leaf = new WorkspaceLeaf();
    this.leaves.push(leaf);
    this.lastPlacement = "tab";
    return leaf;
  }

  getRightLeaf(_split: boolean): WorkspaceLeaf | null {
    const leaf = new WorkspaceLeaf();
    this.leaves.push(leaf);
    this.lastPlacement = "sidebar";
    return leaf;
  }

  async revealLeaf(leaf: WorkspaceLeaf): Promise<void> {
    this.revealedLeaves.push(leaf);
  }

  onLayoutReady(callback: () => void): void {
    this.layoutReadyCallbacks.push(callback);
  }

  triggerLayoutReady(): void {
    for (const cb of this.layoutReadyCallbacks) {
      cb();
    }
  }
}

export class Vault {
  private readonly files = new Map<string, { file: TFile; content: string }>();
  private readonly folders = new Map<string, TFolder>();
  private readonly listeners = new Map<
    string,
    Set<(...args: unknown[]) => void>
  >();
  modifiedFiles: string[] = [];

  constructor() {
    this.folders.set("", new TFolder(""));
  }

  getMarkdownFiles(): TFile[] {
    return [...this.files.values()]
      .map((entry) => entry.file)
      .filter((file) => file.extension === "md");
  }

  getAllFolders(includeRoot = false): TFolder[] {
    return [...this.folders.values()].filter(
      (folder) => includeRoot || folder.path.length > 0,
    );
  }

  getAbstractFileByPath(path: string): TAbstractFile | null {
    const normalized = normalizePath(path);
    const fileEntry = this.files.get(normalized);
    if (fileEntry) return fileEntry.file;
    const folder = this.folders.get(normalized);
    if (folder) return folder;
    return null;
  }

  async createFolder(path: string): Promise<TFolder> {
    const normalized = normalizePath(path);
    const folder = new TFolder(normalized);
    this.folders.set(normalized, folder);
    return folder;
  }

  getFiles(): TFile[] {
    return [...this.files.values()].map((entry) => entry.file);
  }

  getResourcePath(file: TFile): string {
    return `app://local/${file.path}`;
  }

  async create(path: string, data: string): Promise<TFile> {
    const normalized = normalizePath(path);
    const file = new TFile(normalized);
    file.stat.size = data.length;
    this.files.set(normalized, { file, content: data });
    this.emit("create", file);
    return file;
  }

  async createBinary(path: string, data: ArrayBuffer): Promise<TFile> {
    const normalized = normalizePath(path);
    const file = new TFile(normalized);
    file.stat.size = data.byteLength;
    this.files.set(normalized, {
      file,
      content: `[binary:${data.byteLength}]`,
    });
    this.emit("create", file);
    return file;
  }

  async cachedRead(file: TFile): Promise<string> {
    const entry = this.files.get(normalizePath(file.path));
    return entry?.content ?? "";
  }

  async read(file: TFile): Promise<string> {
    return this.cachedRead(file);
  }

  async modify(file: TFile, data: string): Promise<void> {
    const normalized = normalizePath(file.path);
    const entry = this.files.get(normalized);
    if (entry) {
      entry.content = data;
      entry.file.stat.mtime = Date.now();
    }
    this.modifiedFiles.push(normalized);
    this.emit("modify", file);
  }

  async process(file: TFile, fn: (data: string) => string): Promise<string> {
    const normalized = normalizePath(file.path);
    const entry = this.files.get(normalized);
    const current = entry?.content ?? "";
    const next = fn(current);
    if (entry) {
      entry.content = next;
      entry.file.stat.mtime = Date.now();
      entry.file.stat.size = next.length;
    }
    this.modifiedFiles.push(normalized);
    this.emit("modify", file);
    return next;
  }

  async delete(file: TFile): Promise<void> {
    const normalized = normalizePath(file.path);
    this.files.delete(normalized);
    this.emit("delete", file);
  }

  async rename(file: TFile, newPath: string): Promise<void> {
    const oldPath = normalizePath(file.path);
    const normalizedNew = normalizePath(newPath);
    const entry = this.files.get(oldPath);
    if (!entry) return;

    this.files.delete(oldPath);
    const updatedFile = new TFile(normalizedNew, Date.now());
    this.files.set(normalizedNew, {
      file: updatedFile,
      content: entry.content,
    });
    this.emit("rename", updatedFile, oldPath);
  }

  on(event: string, cb: (...args: unknown[]) => void): EventRef {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(cb);
    return { event, cb };
  }

  emit(event: string, ...args: unknown[]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const cb of [...set]) {
      cb(...args);
    }
  }
}

export class MetadataCache {
  private readonly vault: Vault;
  private readonly frontmatters = new Map<string, Record<string, unknown>>();
  private readonly listeners = new Map<
    string,
    Set<(...args: unknown[]) => void>
  >();
  resolvedLinks: Record<string, Record<string, number>> = {};

  constructor(vault: Vault) {
    this.vault = vault;
  }

  setFrontmatter(path: string, fm: Record<string, unknown> | null): void {
    const normalized = normalizePath(path);
    if (fm === null) {
      this.frontmatters.delete(normalized);
    } else {
      this.frontmatters.set(normalized, { ...fm });
    }
  }

  getFileCache(file: TFile): { frontmatter?: Record<string, unknown> } | null {
    const fm = this.frontmatters.get(normalizePath(file.path));
    return fm ? { frontmatter: { ...fm } } : null;
  }

  getFirstLinkpathDest(linkpath: string, _sourcePath: string): TFile | null {
    const cleaned = normalizePath(linkpath);
    const withMd = cleaned.endsWith(".md") ? cleaned : `${cleaned}.md`;
    const direct = this.vault.getAbstractFileByPath(withMd);
    if (direct instanceof TFile) return direct;

    const targetLower = cleaned.replace(/\.md$/i, "").toLowerCase();
    for (const file of this.vault.getMarkdownFiles()) {
      if (file.basename.toLowerCase() === targetLower) {
        return file;
      }
    }
    return null;
  }

  on(event: string, cb: (...args: unknown[]) => void): EventRef {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(cb);
    return { event, cb };
  }

  emit(event: string, ...args: unknown[]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const cb of [...set]) {
      cb(...args);
    }
  }
}

export class FileManager {
  private readonly metadataCache: MetadataCache;
  private readonly vault: Vault;

  constructor(vault: Vault, metadataCache: MetadataCache) {
    this.vault = vault;
    this.metadataCache = metadataCache;
  }

  async processFrontMatter(
    file: TFile,
    fn: (frontmatter: Record<string, unknown>) => void,
  ): Promise<void> {
    const current = {
      ...(this.metadataCache.getFileCache(file)?.frontmatter ?? {}),
    };
    fn(current);
    this.metadataCache.setFrontmatter(file.path, current);
    this.vault.modifiedFiles.push(normalizePath(file.path));
  }

  async renameFile(file: TFile, newPath: string): Promise<void> {
    const oldPath = normalizePath(file.path);
    const fm = this.metadataCache.getFileCache(file)?.frontmatter;
    await this.vault.rename(file, newPath);
    if (fm) {
      this.metadataCache.setFrontmatter(oldPath, null);
      this.metadataCache.setFrontmatter(newPath, fm);
    }
  }
}

export class App {
  workspace = new Workspace();
  vault = new Vault();
  metadataCache = new MetadataCache(this.vault);
  fileManager = new FileManager(this.vault, this.metadataCache);
}

export abstract class ItemView {
  leaf: WorkspaceLeaf;
  contentEl: MockElement;

  constructor(leaf: WorkspaceLeaf) {
    this.leaf = leaf;
    this.contentEl = createMockElement("div");
  }

  abstract getViewType(): string;
  abstract getDisplayText(): string;

  async setState(_state: unknown, _result: ViewStateResult): Promise<void> {}
}

export class Modal {
  app: App;
  contentEl: MockElement;
  isOpen = false;

  constructor(app: App) {
    this.app = app;
    this.contentEl = createMockElement("div");
  }

  open(): void {
    this.isOpen = true;
    this.onOpen();
  }

  close(): void {
    this.isOpen = false;
    this.onClose();
  }

  onOpen(): void {}
  onClose(): void {}
}

export abstract class PluginSettingTab {
  app: App;
  plugin: Plugin;
  containerEl: MockElement;

  constructor(app: App, plugin: Plugin) {
    this.app = app;
    this.plugin = plugin;
    this.containerEl = createMockElement("div");
  }

  abstract display(): void;
}

export class Setting {
  constructor(_containerEl: unknown) {}
  setName(_name: string): this {
    return this;
  }
  setDesc(_desc: string): this {
    return this;
  }
  setHeading(): this {
    return this;
  }
  addToggle(
    cb: (toggle: {
      setValue: (v: boolean) => unknown;
      onChange: (fn: (v: boolean) => void) => unknown;
    }) => void,
  ): this {
    const toggle = {
      setValue: () => toggle,
      onChange: () => toggle,
    };
    cb(toggle);
    return this;
  }
  addText(
    cb: (text: {
      inputEl: {
        type: string;
        min: string;
        max: string;
        value: string;
        setAttribute: (k: string, v: string) => void;
        addEventListener: (e: string, fn: () => void) => void;
      };
      setPlaceholder: (p: string) => unknown;
      setValue: (v: string) => unknown;
      getValue: () => string;
      onChange: (fn: (v: string) => void) => unknown;
    }) => void,
  ): this {
    let val = "";
    const text = {
      inputEl: {
        type: "text",
        min: "",
        max: "",
        value: "",
        setAttribute: () => {},
        addEventListener: () => {},
      },
      setPlaceholder: () => text,
      setValue: (v: string) => {
        val = v;
        text.inputEl.value = v;
        return text;
      },
      getValue: () => val,
      onChange: () => text,
    };
    cb(text);
    return this;
  }
  addTextArea(
    cb: (text: {
      setPlaceholder: (p: string) => unknown;
      setValue: (v: string) => unknown;
      onChange: (fn: (v: string) => void) => unknown;
    }) => void,
  ): this {
    const text = {
      setPlaceholder: () => text,
      setValue: () => text,
      onChange: () => text,
    };
    cb(text);
    return this;
  }
  addDropdown(
    cb: (dropdown: {
      addOption: (k: string, v: string) => unknown;
      setValue: (v: string) => unknown;
      onChange: (fn: (v: string) => void) => unknown;
    }) => void,
  ): this {
    const dropdown = {
      addOption: () => dropdown,
      setValue: () => dropdown,
      onChange: () => dropdown,
    };
    cb(dropdown);
    return this;
  }
  addButton(
    cb: (button: {
      setButtonText: (t: string) => unknown;
      setWarning: () => unknown;
      onClick: (fn: () => void) => unknown;
    }) => void,
  ): this {
    const button = {
      setButtonText: () => button,
      setWarning: () => button,
      onClick: () => button,
    };
    cb(button);
    return this;
  }
}

export class Notice {
  static messages: string[] = [];
  constructor(message: string) {
    Notice.messages.push(message);
  }
}

export function setIcon(parent: MockElement, iconId: string): void {
  parent.setAttribute("data-icon", iconId);
}

export class MarkdownRenderChild {
  containerEl: MockElement;

  constructor(containerEl: MockElement) {
    this.containerEl = containerEl;
  }

  onload(): void {}
  onunload(): void {}
}

export interface MarkdownPostProcessorContext {
  sourcePath: string;
  addChild(child: MarkdownRenderChild): void;
}

export async function requestUrl(_request: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  throw?: boolean;
}): Promise<{ status: number; text: string; json: unknown }> {
  return { status: 200, text: "", json: null };
}

export const registeredIcons = new Map<string, string>();

export function addIcon(iconId: string, svgContent: string): void {
  registeredIcons.set(iconId, svgContent);
}

export abstract class Plugin {
  app: App;
  manifest: PluginManifest;
  registeredViews = new Map<string, (leaf: WorkspaceLeaf) => ItemView>();
  registeredCommands: Command[] = [];
  registeredRibbonIcons: Array<{
    icon: string;
    title: string;
    callback: () => void;
  }> = [];
  registeredSettingTabs: PluginSettingTab[] = [];
  registeredEvents: EventRef[] = [];
  private persistedData: unknown = null;

  constructor(app: App, manifest: PluginManifest) {
    this.app = app;
    this.manifest = manifest;
  }

  registerView(
    type: string,
    viewCreator: (leaf: WorkspaceLeaf) => ItemView,
  ): void {
    this.registeredViews.set(type, viewCreator);
  }

  addRibbonIcon(
    icon: string,
    title: string,
    callback: () => void,
  ): MockElement {
    this.registeredRibbonIcons.push({ icon, title, callback });
    return createMockElement("div");
  }

  addCommand(command: Command): Command {
    this.registeredCommands.push(command);
    return command;
  }

  addSettingTab(settingTab: PluginSettingTab): void {
    this.registeredSettingTabs.push(settingTab);
  }

  registerEvent(eventRef: EventRef): void {
    this.registeredEvents.push(eventRef);
  }

  addStatusBarItem(): MockElement {
    return createMockElement("div");
  }

  registerMarkdownCodeBlockProcessor(
    _language: string,
    _handler: (
      source: string,
      el: MockElement,
      ctx: MarkdownPostProcessorContext,
    ) => void,
  ): void {}

  async loadData(): Promise<unknown> {
    return this.persistedData;
  }

  async saveData(data: unknown): Promise<void> {
    this.persistedData = JSON.parse(JSON.stringify(data)) as unknown;
  }
}
