import { normalizePath, TFile, type App } from "obsidian";
import { normalizeFolderPath } from "../utils/validation";

/**
 * Encapsulates all Obsidian Vault, MetadataCache, and FileManager operations
 * for reading and writing project Markdown notes safely and non-destructively.
 */
export class FrontmatterRepository {
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
  }

  getMarkdownFiles(): TFile[] {
    return this.app.vault.getMarkdownFiles();
  }

  getFileByPath(filePath: string): TFile | null {
    const normalized = normalizePath(filePath);
    const abstractFile = this.app.vault.getAbstractFileByPath(normalized);
    return abstractFile instanceof TFile ? abstractFile : null;
  }

  fileExists(filePath: string): boolean {
    const normalized = normalizePath(filePath);
    return this.app.vault.getAbstractFileByPath(normalized) !== null;
  }

  readFrontmatter(file: TFile): Record<string, unknown> | null {
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache?.frontmatter) {
      return null;
    }
    return cache.frontmatter as Record<string, unknown>;
  }

  async readContent(file: TFile): Promise<string> {
    return this.app.vault.cachedRead(file);
  }

  /**
   * Resolves a wikilink target relative to `sourcePath` using Obsidian's native
   * `MetadataCache.getFirstLinkpathDest`, falling back to direct vault path lookup.
   */
  resolveLinkTarget(linkText: string, sourcePath: string): TFile | null {
    const cleaned = linkText
      .trim()
      .replace(/^\[\[|\]\]$/g, "")
      .split("|")[0]!
      .trim();
    if (cleaned.length === 0) return null;

    const resolved = this.app.metadataCache.getFirstLinkpathDest(
      cleaned,
      sourcePath,
    );
    if (resolved instanceof TFile) {
      return resolved;
    }

    const withExt = cleaned.endsWith(".md") ? cleaned : `${cleaned}.md`;
    return this.getFileByPath(withExt);
  }

  /**
   * Builds a single-pass reverse backlink index (`targetPath -> sourcePaths`)
   * so full-vault indexing runs in O(M) instead of O(P * M).
   */
  buildReverseLinksMap(): Map<string, string[]> {
    const reverse = new Map<string, string[]>();
    const resolvedLinks = this.app.metadataCache.resolvedLinks;
    for (const [sourcePath, targets] of Object.entries(resolvedLinks)) {
      if (!targets) continue;
      for (const targetPath of Object.keys(targets)) {
        if (sourcePath === targetPath) continue;
        let list = reverse.get(targetPath);
        if (!list) {
          list = [];
          reverse.set(targetPath, list);
        }
        list.push(sourcePath);
      }
    }
    return reverse;
  }

  /**
   * Resolves outgoing links and incoming backlinks separately for `file`.
   */
  getOutgoingAndBacklinkPaths(
    file: TFile,
    reverseLinksMap?: ReadonlyMap<string, readonly string[]>,
  ): { outgoing: string[]; backlinks: string[] } {
    const resolvedLinks = this.app.metadataCache.resolvedLinks;
    const outgoingSet = new Set<string>();
    const backlinkSet = new Set<string>();

    const outgoing = resolvedLinks[file.path];
    if (outgoing) {
      for (const targetPath of Object.keys(outgoing)) {
        if (targetPath !== file.path) {
          outgoingSet.add(targetPath);
        }
      }
    }

    if (reverseLinksMap) {
      const incoming = reverseLinksMap.get(file.path) ?? [];
      for (const sourcePath of incoming) {
        if (sourcePath !== file.path) {
          backlinkSet.add(sourcePath);
        }
      }
    } else {
      for (const [sourcePath, targets] of Object.entries(resolvedLinks)) {
        if (sourcePath !== file.path && targets && file.path in targets) {
          backlinkSet.add(sourcePath);
        }
      }
    }

    return {
      outgoing: [...outgoingSet].sort((a, b) => a.localeCompare(b)),
      backlinks: [...backlinkSet].sort((a, b) => a.localeCompare(b)),
    };
  }

  /**
   * Resolves both outgoing links from `file` and incoming backlinks pointing to
   * `file` using Obsidian's `MetadataCache.resolvedLinks`.
   */
  getRelatedNotePaths(
    file: TFile,
    reverseLinksMap?: ReadonlyMap<string, readonly string[]>,
  ): string[] {
    const { outgoing, backlinks } = this.getOutgoingAndBacklinkPaths(
      file,
      reverseLinksMap,
    );
    return [...new Set([...outgoing, ...backlinks])].sort((a, b) =>
      a.localeCompare(b),
    );
  }

  /**
   * Lists existing vault folder paths (including `""` for vault root) sorted
   * alphabetically for the New Project Wizard location picker.
   */
  getAvailableFolders(): string[] {
    const folders = this.app.vault
      .getAllFolders(true)
      .map((folder) => normalizeFolderPath(folder.path));

    const unique = new Set<string>(["", ...folders]);
    return [...unique].sort((a, b) => a.localeCompare(b));
  }

  /**
   * Ensures every segment of a vault-relative folder path exists before creating
   * a file inside it.
   */
  async ensureFolderExists(folderPath: string): Promise<void> {
    const normalized = normalizeFolderPath(folderPath);
    if (normalized.length === 0) {
      return;
    }

    const segments = normalized.split("/");
    let current = "";
    for (const segment of segments) {
      current = current.length === 0 ? segment : `${current}/${segment}`;
      const existing = this.app.vault.getAbstractFileByPath(
        normalizePath(current),
      );
      if (!existing) {
        await this.app.vault.createFolder(normalizePath(current));
      }
    }
  }

  /**
   * Creates a new Markdown project note. Rejects if a file already exists at
   * the destination path to prevent accidental overwrites or duplicates.
   */
  async createProjectNote(
    folderPath: string,
    fileName: string,
    markdownContent: string,
  ): Promise<TFile> {
    const normalizedFolder = normalizeFolderPath(folderPath);
    const fullPath = normalizePath(
      normalizedFolder.length > 0
        ? `${normalizedFolder}/${fileName}.md`
        : `${fileName}.md`,
    );

    if (this.fileExists(fullPath)) {
      throw new Error(`A note already exists at "${fullPath}".`);
    }

    await this.ensureFolderExists(normalizedFolder);
    return this.app.vault.create(fullPath, markdownContent);
  }

  /**
   * Updates only the specified YAML frontmatter keys via Obsidian's official
   * `FileManager.processFrontMatter`, preserving all unrelated user YAML
   * properties and note body content verbatim.
   */
  async updateFrontmatter(
    file: TFile,
    updates: Record<string, unknown>,
    keysToDelete: readonly string[] = [],
  ): Promise<boolean> {
    let mutated = false;

    await this.app.fileManager.processFrontMatter(
      file,
      (frontmatter: Record<string, unknown>) => {
        for (const [key, nextValue] of Object.entries(updates)) {
          if (!areShallowEqual(frontmatter[key], nextValue)) {
            frontmatter[key] = nextValue;
            mutated = true;
          }
        }
        for (const key of keysToDelete) {
          if (Object.prototype.hasOwnProperty.call(frontmatter, key)) {
            delete frontmatter[key];
            mutated = true;
          }
        }
      },
    );

    return mutated;
  }

  /**
   * Lists all files in the vault (including non-Markdown attachments such as
   * PDFs, images, spreadsheets, and Word documents).
   */
  getAllFiles(): TFile[] {
    return this.app.vault.getFiles();
  }

  /**
   * Creates a binary attachment file inside `folderPath`, appending a numeric
   * suffix if a file with the same name already exists so existing files are
   * never overwritten.
   */
  async createBinaryFile(
    folderPath: string,
    fileName: string,
    data: ArrayBuffer,
  ): Promise<TFile> {
    const normalizedFolder = normalizeFolderPath(folderPath);
    await this.ensureFolderExists(normalizedFolder);

    const safeName = fileName
      .trim()
      .replace(/[\\/:*?"<>|]/g, "-")
      .replace(/\s+/g, " ");
    const dotIdx = safeName.lastIndexOf(".");
    const base =
      dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName || "attachment";
    const ext = dotIdx > 0 ? safeName.slice(dotIdx) : "";

    let candidate = normalizePath(
      normalizedFolder.length > 0
        ? `${normalizedFolder}/${base}${ext}`
        : `${base}${ext}`,
    );
    let counter = 1;
    while (this.fileExists(candidate)) {
      candidate = normalizePath(
        normalizedFolder.length > 0
          ? `${normalizedFolder}/${base}-${counter}${ext}`
          : `${base}-${counter}${ext}`,
      );
      counter += 1;
    }

    return this.app.vault.createBinary(candidate, data);
  }

  /**
   * Moves/renames a vault file via Obsidian's `FileManager.renameFile` so all
   * internal `[[wikilinks]]` pointing to the file are automatically updated.
   */
  async moveFile(file: TFile, targetFolderPath: string): Promise<string> {
    const normalizedFolder = normalizeFolderPath(targetFolderPath);
    await this.ensureFolderExists(normalizedFolder);
    const destPath = normalizePath(
      normalizedFolder.length > 0
        ? `${normalizedFolder}/${file.name}`
        : file.name,
    );
    if (normalizePath(file.path) === destPath) {
      return destPath;
    }
    if (this.fileExists(destPath)) {
      throw new Error(`A file already exists at "${destPath}".`);
    }
    await this.app.fileManager.renameFile(file, destPath);
    return destPath;
  }

  /**
   * Opens any vault file by path in the active workspace tab.
   */
  async openFile(filePath: string, newLeaf = false): Promise<boolean> {
    const file = this.getFileByPath(filePath);
    if (!file) {
      return false;
    }
    const leaf = this.app.workspace.getLeaf(newLeaf);
    await leaf.openFile(file);
    return true;
  }
}

function areShallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => Object.is(item, b[idx]));
  }
  return false;
}
