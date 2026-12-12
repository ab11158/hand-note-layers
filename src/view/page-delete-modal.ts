import { App, Modal } from "obsidian";
import { t } from "../i18n";

export class PageDeleteModal extends Modal {
  constructor(app: App, private readonly onResult: (confirmed: boolean) => void, private readonly markdown = false) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.textContent = t("删除新增页");
    this.contentEl.createEl("p", { text: this.markdown
      ? t("删除此新增页及其全部图层标注？此操作不可撤销，并将清空本笔记的撤销历史。原 Markdown 不变。")
      : t("删除此新增页及其全部图层标注？此操作不可撤销，并将清空本笔记的撤销历史。原 PDF 不变。") });
    const actions = this.contentEl.createDiv({ cls: "modal-button-container" });
    const cancel = actions.createEl("button", { text: t("取消") });
    cancel.addEventListener("click", () => this.close());
    const remove = actions.createEl("button", { text: t("删除"), cls: "mod-warning" });
    remove.addEventListener("click", () => { this.onResult(true); this.close(); });
    cancel.focus();
  }

  onClose(): void {
    this.onResult(false);
    this.contentEl.empty();
  }
}
