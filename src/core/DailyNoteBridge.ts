import { TFile, type App } from "obsidian";
import { formatLocalDateToIso } from "../utils/dates";
import { normalizeFolderPath } from "../utils/validation";
import type { MyDaySnapshot } from "./MyDayEngine";
import { formatMyDayDailyNoteSection } from "./MyDayEngine";

/**
 * Integrates Project Forge's "My Day" focus summary with the user's Obsidian
 * Daily Note using wikilinks/references (never duplicating task source of truth).
 */
export class DailyNoteBridge {
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
  }

  /**
   * Resolves today's Daily Note path using either the user's configured
   * `dailyNotesFolder` setting or the vault root (`YYYY-MM-DD.md`).
   */
  resolveDailyNotePath(
    dailyNotesFolder: string,
    dateIso = formatLocalDateToIso(new Date()),
  ): string {
    const cleanFolder = normalizeFolderPath(dailyNotesFolder);
    return cleanFolder.length > 0
      ? `${cleanFolder}/${dateIso}.md`
      : `${dateIso}.md`;
  }

  /**
   * Appends (or creates) today's Daily Note with a wikilink-based Project Forge
   * focus section and returns the target `TFile`.
   */
  async insertFocusIntoDailyNote(
    snapshot: MyDaySnapshot,
    dailyNotesFolder: string,
  ): Promise<TFile> {
    const section = formatMyDayDailyNoteSection(snapshot);
    const targetPath = this.resolveDailyNotePath(
      dailyNotesFolder,
      snapshot.todayIso,
    );

    const existing = this.app.vault.getAbstractFileByPath(targetPath);
    if (existing instanceof TFile) {
      await this.app.vault.process(existing, (content) => {
        const eol = content.includes("\r\n") ? "\r\n" : "\n";
        const trimmed = content.replace(/\s+$/, "");
        return `${trimmed}${eol}${eol}${section.replace(/\n/g, eol)}`;
      });
      return existing;
    }

    const folder = normalizeFolderPath(dailyNotesFolder);
    if (folder.length > 0) {
      const folderExists = this.app.vault.getAbstractFileByPath(folder);
      if (!folderExists) {
        await this.app.vault.createFolder(folder);
      }
    }

    const initial = `# ${snapshot.todayIso}\n\n${section}`;
    return this.app.vault.create(targetPath, initial);
  }
}
