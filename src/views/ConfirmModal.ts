import { type App, Modal } from "obsidian";

export interface ConfirmModalOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

/**
 * Lightweight native Obsidian confirmation modal used before destructive
 * actions (deleting tasks, milestones, risks, issues, change log entries, etc.).
 */
export class ConfirmModal extends Modal {
  private readonly options: ConfirmModalOptions;
  private readonly onResolve: (confirmed: boolean) => void;
  private resolved = false;

  constructor(
    app: App,
    options: ConfirmModalOptions,
    onResolve: (confirmed: boolean) => void,
  ) {
    super(app);
    this.options = options;
    this.onResolve = onResolve;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("project-forge-modal");

    contentEl.createEl("h2", { text: this.options.title });
    contentEl.createEl("p", {
      cls: "project-forge-modal-desc",
      text: this.options.message,
    });

    const footer = contentEl.createDiv({ cls: "project-forge-modal-footer" });
    const cancelBtn = footer.createEl("button", {
      type: "button",
      text: this.options.cancelLabel ?? "Cancel",
    });
    cancelBtn.addEventListener("click", () => {
      this.finish(false);
    });

    const confirmBtn = footer.createEl("button", {
      type: "button",
      cls: this.options.danger ? "mod-warning" : "mod-cta",
      text: this.options.confirmLabel ?? "Confirm",
    });
    confirmBtn.addEventListener("click", () => {
      this.finish(true);
    });
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.resolved) {
      this.resolved = true;
      this.onResolve(false);
    }
  }

  private finish(confirmed: boolean): void {
    if (this.resolved) {
      return;
    }
    this.resolved = true;
    this.close();
    this.onResolve(confirmed);
  }
}

/**
 * Promise helper around `ConfirmModal` for clean `async/await` usage in views.
 */
export function confirmAction(
  app: App,
  options: ConfirmModalOptions,
): Promise<boolean> {
  return new Promise((resolve) => {
    const modal = new ConfirmModal(app, options, resolve);
    modal.open();
  });
}
