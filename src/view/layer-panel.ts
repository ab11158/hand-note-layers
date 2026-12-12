import { layerDisplayName, t } from "../i18n";
import { createIconButton } from "./ui";
import { AnnotationDocument, AnnotationLayer } from "../model/annotation";

export interface LayerPanelCallbacks {
  onAddLayer: () => void;
  onDeleteLayer: (layerId: string) => void;
  onSelectLayer: (layerId: string) => void;
  onEditWhiteboard: (layerId: string) => void;
  onRenameLayer: (layerId: string, name: string) => void;
  onToggleVisibility: (layerId: string) => void;
  onOpacityChange: (layerId: string, opacity: number) => void;
  onMoveLayer: (layerId: string, direction: -1 | 1) => void;
  onClose: () => void;
  onReveal?: () => Promise<void>;
  onOpenSource?: () => void;
}

export class LayerPanel {
  readonly element: HTMLDivElement;
  private list: HTMLDivElement;
  private callbacks: LayerPanelCallbacks;
  private annotationDocument: AnnotationDocument;
  private titleButton: HTMLButtonElement | null = null;
  private anchor: HTMLElement | null = null;
  private menuHome: Comment | null = null;
  private titleContainer: HTMLElement | null = null;
  private titleObserver: MutationObserver | null = null;
  private getTitle: (() => string) | undefined;
  private onTitleActivate: (() => Promise<void>) | undefined;

  constructor(annotationDocument: AnnotationDocument, callbacks: LayerPanelCallbacks) {
    this.annotationDocument = annotationDocument;
    this.callbacks = callbacks;

    this.element = document.createElement("div");
    this.element.className = "hand-note-layer-panel";

    const header = document.createElement("div");
    header.className = "hand-note-layer-header";

    const title = document.createElement("div");
    title.className = "hand-note-layer-title";
    title.textContent = t("笔记层");

    const addButton = createIconButton("plus", t("新增笔记层"));
    addButton.addEventListener("click", () => callbacks.onAddLayer());
    const closeButton = createIconButton("x", t("关闭层面板"));
    closeButton.addEventListener("click", () => callbacks.onClose());

    header.append(title, addButton, closeButton);
    this.list = document.createElement("div");
    this.list.className = "hand-note-layer-list";

    this.element.append(header, this.list);
    this.render();
  }

  setDocument(document: AnnotationDocument): void {
    this.annotationDocument = document;
    this.updateTitleButton();
    this.render();
  }

  attachTitle(container: HTMLElement, getTitle?: () => string, onActivate?: () => Promise<void>): void {
    this.destroy();
    this.toggle(false);
    this.titleContainer = container;
    this.getTitle = getTitle;
    this.onTitleActivate = onActivate;
    this.titleButton = createIconButton("chevron-down", t("笔记图层"));
    this.titleButton.classList.add("hand-note-title-layers");
    this.titleButton.setAttribute("aria-haspopup", "dialog");
    this.titleButton.addEventListener("pointerdown", event => event.stopPropagation());
    this.titleButton.addEventListener("click", async (event) => {
      event.stopPropagation();
      if (this.onTitleActivate) { await this.onTitleActivate(); return; }
      await this.callbacks.onReveal?.();
      if (!this.titleButton?.isConnected) return;
      this.toggle(!this.element.classList.contains("is-open"), this.titleButton!);
    });
    this.placeTitleButton();
    // Mobile can wrap headers, replace the whole strip, or attach the view after setState.
    this.titleObserver = new MutationObserver(records => {
      const relevant = records.some(record => {
        const target = record.target;
        if (target instanceof Element && (target.closest(".workspace-tab-header") ||
          target.matches(".workspace-tabs, .workspace-tab-header-container, .workspace-tab-header-container-inner, .workspace-tab-container") ||
          (container.contains(target) && target.closest(".view-header")))) return true;
        return [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(node =>
          node instanceof Element && (node.contains(container) || Boolean(this.titleButton && node.contains(this.titleButton)) ||
            node.matches(".workspace-tab-header, .workspace-tab-header-container") ||
            Boolean(node.querySelector(".workspace-tab-header, .workspace-tab-header-container"))));
      });
      if (relevant) this.onResize();
    });
    this.titleObserver.observe(container.closest(".workspace") ?? container.ownerDocument.body, { childList: true, subtree: true });
    this.updateTitleButton();
    document.addEventListener("pointerdown", this.onOutsidePointer, true);
    document.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("scroll", this.onResize, true);
    window.addEventListener("resize", this.onResize);
    window.visualViewport?.addEventListener("resize", this.onResize);
    window.visualViewport?.addEventListener("scroll", this.onResize);
  }

  openTitleMenu(): void {
    this.placeTitleButton();
    if (this.titleButton?.isConnected && !this.titleButton.hidden) this.toggle(true, this.titleButton);
  }

  toggle(open: boolean, anchor?: HTMLElement): void {
    this.anchor = open ? anchor ?? null : null;
    if (this.anchor && !this.menuHome) {
      this.menuHome = this.element.ownerDocument.createComment("layer-menu-home");
      this.element.before(this.menuHome);
      this.element.ownerDocument.body.append(this.element);
    } else if (!this.anchor && this.menuHome) {
      this.menuHome.replaceWith(this.element);
      this.menuHome = null;
    }
    this.element.classList.toggle("is-open", open);
    this.element.classList.toggle("is-title-menu", Boolean(this.anchor));
    this.titleButton?.setAttribute("aria-expanded", String(open && Boolean(this.anchor)));
    this.element.style.removeProperty("left");
    this.element.style.removeProperty("top");
    this.element.style.removeProperty("max-height");
    this.element.style.removeProperty("max-width");
    if (this.anchor) this.position();
  }

  destroy(): void {
    this.toggle(false);
    this.titleObserver?.disconnect();
    this.titleObserver = null;
    this.titleButton?.remove();
    this.titleButton = null;
    this.titleContainer = null;
    this.getTitle = undefined;
    this.onTitleActivate = undefined;
    document.removeEventListener("pointerdown", this.onOutsidePointer, true);
    document.removeEventListener("keydown", this.onKeyDown);
    document.removeEventListener("scroll", this.onResize, true);
    window.removeEventListener("resize", this.onResize);
    window.visualViewport?.removeEventListener("resize", this.onResize);
    window.visualViewport?.removeEventListener("scroll", this.onResize);
  }

  private placeTitleButton(): void {
    if (!this.titleContainer || !this.titleButton) return;
    const tabs = this.titleContainer.closest(".workspace-tabs");
    const leaf = this.titleContainer.closest(".workspace-leaf");
    const leaves = tabs ? Array.from(tabs.querySelectorAll(".workspace-leaf"))
      .filter(element => element.closest(".workspace-tabs") === tabs) : [];
    const headers = tabs ? Array.from(tabs.querySelectorAll(".workspace-tab-header"))
      .filter(element => element.closest(".workspace-tabs") === tabs) : [];
    const index = leaf ? leaves.indexOf(leaf) : -1;
    const header = index >= 0 && headers.length === leaves.length ? headers[index] : null;
    const title = header?.querySelector(".workspace-tab-header-inner") ??
      this.titleContainer.querySelector(".view-header-title-container");
    if (title && this.titleButton.parentElement !== title) title.append(this.titleButton);
    const name = this.getTitle?.();
    if (name) {
      for (const label of [header?.querySelector(".workspace-tab-header-inner-title"),
        this.titleContainer.querySelector(".view-header-title")]) {
        if (label && label.textContent !== name) label.textContent = name;
      }
    }
  }

  private updateTitleButton(): void {
    if (!this.titleButton) return;
    this.titleButton.hidden = this.annotationDocument.layers.length <= 1;
    this.titleButton.dataset.count = String(this.annotationDocument.layers.length);
    if (this.titleButton.hidden && this.anchor) this.toggle(false);
  }

  private position(): void {
    if (!this.anchor) return;
    if (!this.anchor.isConnected) { this.toggle(false); return; }
    const bounds = this.anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight;
    const menuTop = Math.max(top + 8, bounds.bottom + 4);
    this.element.style.maxHeight = `${Math.max(0, Math.min(420, top + height - menuTop - 8))}px`;
    this.element.style.maxWidth = `${Math.max(0, width - 16)}px`;
    const rect = this.element.getBoundingClientRect();
    this.element.style.left = `${Math.max(left + 8, Math.min(bounds.left, left + width - rect.width - 8))}px`;
    this.element.style.top = `${menuTop}px`;
  }

  private onOutsidePointer = (event: PointerEvent): void => {
    const target = event.target;
    if (this.anchor && target instanceof Node && !this.element.contains(target) && !this.anchor.contains(target)) this.toggle(false);
  };
  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") this.toggle(false);
  };
  private onResize = (): void => { this.placeTitleButton(); if (this.anchor) this.position(); };

  private render(): void {
    this.list.empty();

    if (this.callbacks.onOpenSource) {
      const edit = createIconButton("file-pen-line", t("编辑原文"));
      edit.classList.add("hand-note-layer-source");
      edit.append(document.createTextNode(t("编辑原文")));
      edit.addEventListener("click", () => { this.toggle(false); this.callbacks.onOpenSource?.(); });
      this.list.append(edit);
    }

    for (let index = this.annotationDocument.layers.length - 1; index >= 0; index -= 1) {
      const layer = this.annotationDocument.layers[index];
      this.list.append(this.createLayerRow(layer, index));
    }
    if (this.anchor) this.position();
  }

  private createLayerRow(layer: AnnotationLayer, index: number): HTMLElement {
    const active = layer.id === this.annotationDocument.activeLayerId;
    const whiteboard = Boolean(layer.whiteboard);
    const row = document.createElement("div");
    row.className = "hand-note-layer-row";
    row.classList.toggle("is-active", active);
    row.classList.toggle("is-hidden", !layer.visible);
    row.classList.toggle("is-whiteboard", whiteboard);

    const visibilityButton = createIconButton(layer.visible ? "eye" : "eye-off", layer.visible ? t("隐藏图层") : t("显示图层"));
    visibilityButton.classList.toggle("is-active", layer.visible);
    visibilityButton.disabled = active;
    if (active) {
      visibilityButton.setAttribute("aria-label", t("当前编辑图层始终可见"));
      visibilityButton.title = t("当前编辑图层始终可见");
    }
    visibilityButton.addEventListener("click", () => this.callbacks.onToggleVisibility(layer.id));

    const content = document.createElement("div");
    content.className = "hand-note-layer-content";

    const name = document.createElement("span");
    name.className = "hand-note-layer-name";
    name.textContent = layerDisplayName(layer.name);
    name.title = t("双击重命名");
    let longPressTimer: number | null = null;
    let longPressStart: { x: number; y: number } | null = null;
    const startRename = (event?: Event) => {
      event?.preventDefault();
      event?.stopPropagation();
      const input = document.createElement("input");
      input.type = "text";
      input.value = layer.name;
      input.className = "hand-note-layer-rename";
      name.replaceWith(input);
      input.focus();
      input.select();

      let finished = false;
      const commit = () => {
        if (finished) {
          return;
        }
        finished = true;
        const nextName = input.value.trim() || layer.name;
        this.callbacks.onRenameLayer(layer.id, nextName);
      };
      input.addEventListener("blur", commit);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          commit();
        } else if (event.key === "Escape") {
          finished = true;
          input.replaceWith(name);
        }
      });
    };
    name.addEventListener("click", (event) => {
      event.stopPropagation();
      if (whiteboard) this.callbacks.onEditWhiteboard(layer.id);
      else if (!active) this.callbacks.onSelectLayer(layer.id);
    });
    name.addEventListener("dblclick", startRename);
    name.addEventListener("contextmenu", startRename);
    name.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch") {
        return;
      }
      longPressStart = { x: event.clientX, y: event.clientY };
      longPressTimer = window.setTimeout(() => {
        longPressTimer = null;
        longPressStart = null;
        startRename(event);
      }, 520);
    });
    const cancelLongPress = () => {
      if (longPressTimer !== null) {
        window.clearTimeout(longPressTimer);
        longPressTimer = null;
      }
      longPressStart = null;
    };
    name.addEventListener("pointerup", cancelLongPress);
    name.addEventListener("pointercancel", cancelLongPress);
    name.addEventListener("pointermove", (event) => {
      if (
        longPressStart &&
        Math.hypot(event.clientX - longPressStart.x, event.clientY - longPressStart.y) > 10
      ) {
        cancelLongPress();
      }
    });

    const opacity = document.createElement("input");
    opacity.type = "range";
    opacity.min = "0";
    opacity.max = "100";
    opacity.step = "1";
    opacity.value = String(Math.round(layer.opacity * 100));
    opacity.setAttribute("aria-label", t("图层透明度"));
    opacity.className = "hand-note-layer-opacity";
    const opacityValue = document.createElement("span");
    opacityValue.className = "hand-note-layer-opacity-value";
    opacityValue.textContent = `${Math.round(layer.opacity * 100)}%`;
    opacity.addEventListener("input", () => {
      const value = Number(opacity.value);
      opacityValue.textContent = `${value}%`;
      this.callbacks.onOpacityChange(layer.id, value / 100);
    });

    const opacityRow = document.createElement("div");
    opacityRow.className = "hand-note-layer-opacity-row";
    opacityRow.append(opacity, opacityValue);

    const moveUp = createIconButton("chevron-up", t("上移图层"));
    moveUp.classList.add("hand-note-layer-detail");
    moveUp.disabled = index === this.annotationDocument.layers.length - 1;
    moveUp.addEventListener("click", () => this.callbacks.onMoveLayer(layer.id, 1));

    const moveDown = createIconButton("chevron-down", t("下移图层"));
    moveDown.classList.add("hand-note-layer-detail");
    moveDown.disabled = index === 0;
    moveDown.addEventListener("click", () => this.callbacks.onMoveLayer(layer.id, -1));

    const deleteButton = createIconButton("trash", t("删除图层"));
    deleteButton.classList.add("hand-note-layer-detail");
    deleteButton.disabled = this.annotationDocument.layers.length <= 1;
    deleteButton.addEventListener("click", () => this.callbacks.onDeleteLayer(layer.id));

    const editButton = createIconButton(whiteboard ? "pen" : active ? "check" : "circle", t("设为当前编辑图层"));
    editButton.setAttribute("aria-pressed", String(active));
    editButton.classList.toggle("is-active", active);
    if (whiteboard) {
      editButton.setAttribute("aria-label", t("编辑白板图层"));
      editButton.title = t("编辑白板图层");
    }
    editButton.addEventListener("click", () => {
      if (whiteboard) {
        this.callbacks.onEditWhiteboard(layer.id);
      } else {
        this.callbacks.onSelectLayer(layer.id);
      }
    });

    content.append(name);
    const controls = document.createElement("div");
    controls.className = "hand-note-layer-controls";
    controls.append(
      visibilityButton,
      content,
      editButton,
      moveUp,
      moveDown,
      deleteButton
    );
    row.append(controls, opacityRow);
    return row;
  }
}
