import { App, Modal } from "obsidian";
import { t } from "../i18n";

export type MarkdownPageAction = "edit" | "insert" | "cancel";

export class MarkdownPageModal extends Modal {
  constructor(app: App, private readonly onResult: (action: MarkdownPageAction) => void) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.textContent = t("新增空白页");
    this.contentEl.createEl("p", {
      text: t("此笔记为 Markdown（.md）格式。可编辑原文增加文字、图片，也可新增空白页，在独立图层上手写或绘图。")
    });
    const actions = this.contentEl.createDiv({ cls: "modal-button-container" });
    for (const [action, label] of [["edit", "编辑原文"], ["insert", "新增空白页"], ["cancel", "取消"]] as const) {
      const button = actions.createEl("button", { text: t(label) });
      button.addEventListener("click", () => { this.onResult(action); this.close(); });
      if (action === "cancel") button.focus();
    }
  }

  onClose(): void {
    this.onResult("cancel");
    this.contentEl.empty();
  }
}
