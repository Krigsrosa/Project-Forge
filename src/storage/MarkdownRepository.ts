import { normalizePath, TFile, type App } from "obsidian";

/**
 * Atomic Markdown file repository backed by Obsidian's official `Vault.process`
 * and `Workspace.openLinkText` APIs. Used by TaskService and MilestoneService
 * to mutate project Markdown sections safely without clobbering unrelated text.
 */
export class MarkdownRepository {
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
  }

  getFileByPath(filePath: string): TFile | null {
    const abstractFile = this.app.vault.getAbstractFileByPath(
      normalizePath(filePath),
    );
    return abstractFile instanceof TFile ? abstractFile : null;
  }

  async readMarkdown(file: TFile): Promise<string> {
    return this.app.vault.cachedRead(file);
  }

  /**
   * Atomically transforms a Markdown file's contents using `vault.process`.
   * Returns the updated Markdown string.
   */
  async processMarkdown(
    file: TFile,
    transform: (content: string) => string,
  ): Promise<string> {
    return this.app.vault.process(file, transform);
  }

  /**
   * Opens a wikilink target (e.g., `Design Spec` or `Docs/Architecture`)
   * relative to `sourcePath` using Obsidian's native link resolver.
   */
  async openLinkedNote(
    linkTarget: string,
    sourcePath: string,
    newLeaf = false,
  ): Promise<void> {
    const cleaned = linkTarget.trim().replace(/^\[\[|\]\]$/g, "");
    if (cleaned.length === 0) {
      return;
    }
    await this.app.workspace.openLinkText(cleaned, sourcePath, newLeaf);
  }
}
