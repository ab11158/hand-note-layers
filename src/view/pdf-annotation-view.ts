import { t } from "../i18n";
import {
  ItemView,
  Menu,
  Notice,
  TFile,
  ViewStateResult,
  WorkspaceLeaf
} from "obsidian";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerDataUrl from "pdfjs-dist/build/pdf.worker.min.mjs?worker-dataurl";
import {
  AnnotationDocument,
  AnnotationImage,
  AnnotationTool,
  EraserMode,
  SelectionMode,
  ShapeArrowHead,
  ShapeKind,
  ShapeLineStyle,
  cloneDocument,
  createLayer,
  generateId,
  getActiveLayer,
  nextLayerName
} from "../model/annotation";
import {
  exportAnnotatedPdf,
  exportLayerPackage
} from "../export/annotation-export";
import {
  loadAnnotation,
  saveAnnotation
} from "../storage/annotation-store";
import { readImageAsset, writeImageAsset } from "../storage/image-asset-store";
import { AnnotationToolbar } from "./annotation-toolbar";
import { deleteBlankPage, insertBlankPage, notePageOrder } from "../model/note-pages";
import { PageDeleteModal } from "./page-delete-modal";
import {
  ImageProcessingEditor,
  estimateBackgroundColor
} from "./image-processing-editor";
import { InkCanvas, InkCanvasHistoryState } from "./ink-canvas";
import { LayerPanel } from "./layer-panel";
import { createIconButton } from "./ui";
import {
  TemporaryWhiteboard,
  draftFromWhiteboardLayer
} from "./temporary-whiteboard";

export const PDF_ANNOTATION_VIEW_TYPE = "hand-note-pdf-annotation";

function createWorkerBlobUrl(dataUrl: string): string {
  const base64 = dataUrl.split(",")[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return URL.createObjectURL(new Blob([bytes], { type: "application/javascript" }));
}

let pdfWorkerBlobUrl: string | null = null;

function ensurePdfWorker(): void {
  if (pdfWorkerBlobUrl !== null) {
    return;
  }

  pdfWorkerBlobUrl = createWorkerBlobUrl(pdfWorkerDataUrl);
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerBlobUrl;
}

function canvasPng(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Unable to encode selected PDF region"));
        return;
      }
      void blob.arrayBuffer().then(resolve, reject);
    }, "image/png");
  });
}

interface LocalSelectionRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export class PdfAnnotationView extends ItemView {
  private sourceFile: TFile | null = null;
  private document: AnnotationDocument | null = null;
  private pdfDocument: pdfjsLib.PDFDocumentProxy | null = null;
  private toolbar: HTMLDivElement;
  private annotationToolbar: AnnotationToolbar | null = null;
  private whiteboard: TemporaryWhiteboard | null = null;
  private editingWhiteboardLayerId: string | null = null;
  private whiteboardPageIndex: number | null = null;
  private activeInkTarget: "document" | "whiteboard" = "document";
  private pageContainer: HTMLDivElement;
  private scrollContainer: HTMLDivElement;
  private layerPanel: LayerPanel | null = null;
  private inkCanvases = new Map<number, InkCanvas>();
  private pageHistories = new Map<number, InkCanvasHistoryState>();
  private pageElements = new Map<number, HTMLDivElement>();
  private pageRenderPromises = new Map<number, Promise<void>>();
  private pageUnloadTimers = new Map<number, number>();
  private nearbyPages = new Set<number>();
  private pageObserver: IntersectionObserver | null = null;
  private pageRenderGeneration = 0;
  private scrollFrame: number | null = null;
  private currentPage = 1;
  private insertingPage = false;
  private pageMenu: Menu | null = null;
  private pageDeleteModal: PageDeleteModal | null = null;
  private pageLongPress: { pointerId: number; x: number; y: number; timer: number } | null = null;
  private currentTool: AnnotationTool = "pen";
  private previousDrawingTool: AnnotationTool = "pen";
  private currentColor = "#2563eb";
  private toolSizes: Record<AnnotationTool, number> = {
    hand: 4,
    pen: 4,
    pencil: 3,
    highlighter: 18,
    eraser: 28,
    select: 4,
    text: 24,
    shape: 4
  };
  private pressureEnabled = true;
  private pencilShortcutEnabled = true;
  private eraserMode: EraserMode = "partial";
  private selectionMode: SelectionMode = "free";
  private shapeKind: ShapeKind = "rectangle";
  private shapeColor = "#1f2937";
  private shapeLineStyle: ShapeLineStyle = "solid";
  private shapeStartArrow: ShapeArrowHead = "none";
  private shapeEndArrow: ShapeArrowHead = "none";
  private shapeFillEnabled = false;
  private pageScale = 1;
  private saveTimer: number | null = null;

  constructor(leaf: WorkspaceLeaf) {
    super(leaf);
  }

  getViewType(): string {
    return PDF_ANNOTATION_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.sourceFile ? `${this.sourceFile.basename}（.pdf）` : t("PDF 手写标注");
  }

  getIcon(): string {
    return "file-text";
  }

  showLayerMenu(): void {
    this.layerPanel?.openTitleMenu();
  }

  async onOpen(): Promise<void> {
    this.contentEl.classList.add("hand-note-view", "hand-note-pdf-view");
  }

  async onClose(): Promise<void> {
    await this.releaseCurrentFile();
    this.contentEl.empty();
  }

  getState(): Record<string, unknown> {
    return this.sourceFile ? { file: this.sourceFile.path } : {};
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const filePath = this.readFilePath(state);
    await this.openFile(filePath);
    await super.setState(state, result);
    this.layerPanel?.attachTitle(this.containerEl, () => this.getDisplayText());
  }

  private readFilePath(state: unknown): string | null {
    if (typeof state !== "object" || state === null || !("file" in state)) {
      return null;
    }

    const file = (state as { file?: unknown }).file;
    return typeof file === "string" ? file : null;
  }

  private async openFile(filePath: string | null): Promise<void> {
    await this.releaseCurrentFile();
    this.contentEl.empty();
    this.contentEl.classList.add("hand-note-view", "hand-note-pdf-view");

    if (!filePath) {
      this.contentEl.createEl("p", { text: t("没有可标注的 PDF 文件。") });
      return;
    }

    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof TFile) || file.extension !== "pdf") {
      this.contentEl.createEl("p", { text: t("无法找到源文件。") });
      return;
    }

    this.sourceFile = file;
    this.currentPage = 1;
    this.pageScale = 1;
    this.document = await loadAnnotation(this.app, file);
    this.buildToolbar();
    this.buildPdfSurface();
    this.layerPanel = new LayerPanel(this.document, {
      onReveal: async () => { this.app.workspace.setActiveLeaf(this.leaf, false, true); },
      onAddLayer: () => this.addLayer(),
      onDeleteLayer: (layerId) => this.deleteLayer(layerId),
      onSelectLayer: (layerId) => this.selectLayer(layerId),
      onEditWhiteboard: (layerId) => void this.editWhiteboardLayer(layerId),
      onRenameLayer: (layerId, name) => this.renameLayer(layerId, name),
      onToggleVisibility: (layerId) => this.toggleVisibility(layerId),
      onOpacityChange: (layerId, opacity) => this.setLayerOpacity(layerId, opacity),
      onMoveLayer: (layerId, direction) => this.moveLayer(layerId, direction),
      onClose: () => this.toggleLayerPanel(false)
    });
    this.contentEl.append(this.layerPanel.element);

    await this.loadPdf();
  }

  private async releaseCurrentFile(): Promise<void> {
    this.cancelPageLongPress();
    this.pageMenu?.hide();
    this.pageMenu = null;
    this.pageDeleteModal?.close();
    this.pageDeleteModal = null;
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.flushSave();
    this.whiteboard?.destroy();
    this.whiteboard = null;
    this.editingWhiteboardLayerId = null;
    this.whiteboardPageIndex = null;
    this.pageRenderGeneration += 1;
    this.pageObserver?.disconnect();
    this.pageObserver = null;
    if (this.scrollFrame !== null) {
      window.cancelAnimationFrame(this.scrollFrame);
      this.scrollFrame = null;
    }
    if (this.scrollContainer) {
      this.scrollContainer.removeEventListener("scroll", this.handlePdfScroll);
    }
    for (const timer of this.pageUnloadTimers.values()) {
      window.clearTimeout(timer);
    }
    this.pageUnloadTimers.clear();
    this.nearbyPages.clear();
    for (const canvas of this.inkCanvases.values()) {
      canvas.destroy();
    }
    this.inkCanvases.clear();
    this.pageHistories.clear();
    this.pageElements.clear();
    this.pageRenderPromises.clear();
    await this.pdfDocument?.destroy();
    this.pdfDocument = null;
    this.annotationToolbar?.destroy();
    this.layerPanel?.destroy();
    this.layerPanel = null;
    this.annotationToolbar = null;
    this.document = null;
    this.sourceFile = null;
  }

  private buildToolbar(): void {
    const addPageButton = createIconButton("file-plus-2", t("新增空白页"));
    addPageButton.addEventListener("click", () => void this.addBlankPage());
    const zoomOutButton = createIconButton("zoom-out", t("缩小"));
    zoomOutButton.addEventListener("click", () => this.zoom(-0.1));

    const zoomInButton = createIconButton("zoom-in", t("放大"));
    zoomInButton.addEventListener("click", () => this.zoom(0.1));

    this.annotationToolbar = new AnnotationToolbar({
      initialTool: this.currentTool,
      initialColor: this.currentColor,
      initialPressureEnabled: this.pressureEnabled,
      initialPencilShortcutEnabled: this.pencilShortcutEnabled,
      initialEraserMode: this.eraserMode,
      initialSelectionMode: this.selectionMode,
      initialShapeKind: this.shapeKind,
      initialShapeColor: this.shapeColor,
      initialShapeLineStyle: this.shapeLineStyle,
      initialShapeStartArrow: this.shapeStartArrow,
      initialShapeEndArrow: this.shapeEndArrow,
      initialShapeFillEnabled: this.shapeFillEnabled,
      getSize: (tool) => this.toolSizes[tool],
      onToolChange: (tool) => this.setTool(tool),
      onColorChange: (color) => this.setColor(color),
      onSizeChange: (tool, size) => {
        this.toolSizes[tool] = size;
      },
      onPressureChange: (enabled) => {
        this.pressureEnabled = enabled;
        this.annotationToolbar?.setPressureEnabled(enabled);
      },
      onPencilShortcutChange: (enabled) => {
        this.pencilShortcutEnabled = enabled;
        this.annotationToolbar?.setPencilShortcutEnabled(enabled);
      },
      onEraserModeChange: (mode) => {
        this.eraserMode = mode;
      },
      onSelectionModeChange: (mode) => {
        this.selectionMode = mode;
      },
      onShapeKindChange: (kind) => {
        this.shapeKind = kind;
      },
      onShapeColorChange: (color) => {
        this.shapeColor = color;
        this.currentInkCanvas()?.setSelectedShapeColor(color);
      },
      getFunctionPlots: () => this.currentInkCanvas()?.getFunctionPlots() ?? [],
      onSelectFunctionCurve: (plot,curve) => this.currentInkCanvas()?.selectFunctionCurve(plot,curve),
      onFunctionInsert: (curve, target) => this.currentInkCanvas()?.insertFunction(curve, target) ?? false,
      onShapeLineStyleChange: (style) => {
        this.shapeLineStyle = style;
        this.currentInkCanvas()?.setSelectedShapeLineStyle(style);
      },
      onShapeArrowChange: (position, arrow) => {
        if (position === "start") {
          this.shapeStartArrow = arrow;
        } else {
          this.shapeEndArrow = arrow;
        }
        this.currentInkCanvas()?.setSelectedShapeArrow(position, arrow);
      },
      onShapeFillChange: (enabled) => {
        this.shapeFillEnabled = enabled;
        this.currentInkCanvas()?.setSelectedShapeFill(enabled);
      },
      onPaste: () => this.currentInkCanvas()?.pasteClipboardAtViewportCenter(),
      onWhiteboard: () => void this.toggleWhiteboard(),
      onImageProcess: () => void this.beginImageProcessing(),
      onUndo: () => this.currentInkCanvas()?.undo(),
      onRedo: () => this.currentInkCanvas()?.redo(),
      onClear: () => this.currentInkCanvas()?.clearActiveLayer(),
      onSave: () => void this.flushSave(),
      onExport: (mode) => void this.exportDocument(mode),
      exportPrimaryLabel: t("合并 PDF"),
      onLayers: () => {
        this.toggleLayerPanel(!this.layerPanel?.element.classList.contains("is-open"));
      },
      leadingControls: [addPageButton],
      navigationControls: [
        zoomOutButton,
        zoomInButton
      ]
    });
    this.toolbar = this.annotationToolbar.element;
    this.contentEl.append(this.toolbar);
  }

  private buildPdfSurface(): void {
    this.scrollContainer = document.createElement("div");
    this.scrollContainer.className = "hand-note-scroll hand-note-pdf-scroll";

    this.pageContainer = document.createElement("div");
    this.pageContainer.className = "hand-note-pdf-pages";
    this.scrollContainer.append(this.pageContainer);
    this.scrollContainer.addEventListener("scroll", this.handlePdfScroll, {
      passive: true
    });
    this.contentEl.append(this.scrollContainer);
  }

  private async loadPdf(): Promise<void> {
    if (!this.sourceFile) {
      return;
    }

    ensurePdfWorker();
    await this.waitForLayout();
    const data = await this.app.vault.readBinary(this.sourceFile);
    this.pdfDocument = await pdfjsLib.getDocument({
      data: new Uint8Array(data)
    }).promise;

    const pageInput = this.toolbar.querySelector(
      ".hand-note-page-input"
    ) as HTMLInputElement | null;
    if (pageInput) {
      pageInput.max = String(this.pdfDocument.numPages);
    }

    await this.buildPagePlaceholders();
  }

  private pageOrder(): number[] {
    return this.document && this.pdfDocument
      ? notePageOrder(this.document, this.pdfDocument.numPages) : [];
  }

  private async addBlankPage(afterPageIndex = this.currentPage): Promise<void> {
    if (!this.document || !this.pdfDocument || this.insertingPage || this.currentInkCanvas()?.isInteracting()) return;
    if (this.whiteboard) {
      new Notice(t("请先保存或关闭临时白板，再新增空白页"));
      return;
    }
    this.insertingPage = true;
    const sourceDocument = this.document;
    try {
      const blank = this.document.blankPages?.find((page) => page.pageIndex === afterPageIndex);
      const size = blank ?? (await this.pdfDocument.getPage(afterPageIndex)).getViewport({ scale: 1 });
      if (this.document !== sourceDocument) return;
      const page = insertBlankPage(this.document, this.pdfDocument.numPages, afterPageIndex, size.width, size.height);
      if (!page) {
        new Notice(t("空白页数量已达上限"));
        return;
      }
      this.currentPage = page.pageIndex;
      await this.flushSave();
      if (this.document !== sourceDocument) return;
      await this.buildPagePlaceholders();
      this.updateCurrentPage(page.pageIndex);
      this.pageElements.get(page.pageIndex)?.scrollIntoView({ block: "start" });
    } catch (error) {
      console.error("HandLayers: failed to insert blank page", error);
      new Notice(t("新增空白页失败，请重试"));
    } finally {
      this.insertingPage = false;
    }
  }

  private waitForLayout(): Promise<void> {
    return new Promise((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
  }

  private cancelPageLongPress(): void {
    if (this.pageLongPress) window.clearTimeout(this.pageLongPress.timer);
    this.pageLongPress = null;
  }

  private attachPageMenu(pageEl: HTMLElement, pageIndex: number): void {
    pageEl.addEventListener("contextmenu", event => {
      if (event.target instanceof Element && event.target.closest("button, input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      event.stopPropagation();
      this.cancelPageLongPress();
      this.openPageMenu(pageIndex, event.clientX, event.clientY);
    });
    pageEl.addEventListener("pointerdown", event => {
      if (event.pointerType === "mouse" && event.button === 2) {
        event.stopPropagation();
        return;
      }
      if (event.pointerType !== "touch") return;
      this.cancelPageLongPress();
      if (!event.isPrimary || (event.target instanceof Element && event.target.closest("button, input, textarea"))) return;
      const { pointerId, clientX: x, clientY: y } = event;
      const timer = window.setTimeout(() => {
        this.pageLongPress = null;
        const ink = this.inkCanvases.get(pageIndex);
        // Existing text long-press selection takes priority over the page menu.
        if (ink?.hasSelection() || this.whiteboard || !pageEl.isConnected) return;
        ink?.canvas.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId, pointerType: "touch" }));
        this.openPageMenu(pageIndex, x, y, true);
      }, 650);
      this.pageLongPress = { pointerId, x, y, timer };
    }, true);
    pageEl.addEventListener("pointermove", event => {
      const hold = this.pageLongPress;
      if (hold && hold.pointerId === event.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 8) this.cancelPageLongPress();
    }, true);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      pageEl.addEventListener(type, () => this.cancelPageLongPress(), true);
    }
  }

  private openPageMenu(pageIndex: number, x: number, y: number, fromLongPress = false): void {
    if (!this.document || !this.pdfDocument || this.insertingPage || this.whiteboard) return;
    this.pageMenu?.hide();
    const menu = new Menu();
    this.pageMenu = menu;
    menu.addItem(item => item.setTitle(t("在此页后新增空白页")).setIcon("file-plus-2")
      .onClick(() => void this.addBlankPage(pageIndex)));
    if (pageIndex > this.pdfDocument.numPages && this.document.blankPages?.some(page => page.pageIndex === pageIndex)) {
      menu.addItem(item => item.setTitle(t("删除新增页")).setIcon("trash-2")
        .onClick(() => void this.removeBlankPage(pageIndex)));
    }
    // The finger that opened the menu must not activate the item beneath it on release.
    let armed = !fromLongPress;
    const arm = (): void => { armed = true; };
    const blockRelease = (event: Event): void => {
      if (!armed) { event.preventDefault(); event.stopImmediatePropagation(); }
    };
    if (fromLongPress) {
      window.addEventListener("pointerdown", arm, true);
      window.addEventListener("keydown", arm, true);
      window.addEventListener("pointerup", blockRelease, true);
      window.addEventListener("click", blockRelease, true);
    }
    menu.onHide(() => {
      window.removeEventListener("pointerdown", arm, true);
      window.removeEventListener("keydown", arm, true);
      window.removeEventListener("pointerup", blockRelease, true);
      window.removeEventListener("click", blockRelease, true);
      if (this.pageMenu === menu) this.pageMenu = null;
    });
    menu.showAtPosition({ x, y });
  }

  private async removeBlankPage(pageIndex: number): Promise<void> {
    if (!this.document || !this.pdfDocument || !this.sourceFile || this.insertingPage || this.whiteboard ||
      [...this.inkCanvases.values()].some(ink => ink.isInteracting()) ||
      pageIndex <= this.pdfDocument.numPages || !this.document.blankPages?.some(page => page.pageIndex === pageIndex)) return;
    const sourceFile = this.sourceFile, sourcePdf = this.pdfDocument;
    this.insertingPage = true;
    let deleted = false;
    try {
      const confirmed = await new Promise<boolean>(resolve => {
        this.pageDeleteModal = new PageDeleteModal(this.app, resolve);
        this.pageDeleteModal.open();
      });
      this.pageDeleteModal = null;
      if (!confirmed || this.sourceFile !== sourceFile || this.pdfDocument !== sourcePdf || !this.document ||
        !this.document.blankPages?.some(page => page.pageIndex === pageIndex)) return;
      const order = this.pageOrder(), index = order.indexOf(pageIndex), previousPage = this.currentPage;
      const destination = order[index - 1] ?? order[index + 1];
      this.cancelScheduledSave();
      this.pageRenderGeneration++;
      for (const ink of this.inkCanvases.values()) ink.destroy();
      this.inkCanvases.clear();
      this.cancelScheduledSave();
      // Full-document history snapshots must not resurrect deleted page content.
      this.pageHistories.clear();
      const sourceDocument = this.document;
      const next = cloneDocument(sourceDocument);
      if (!deleteBlankPage(next, this.pdfDocument.numPages, pageIndex)) return;
      this.document = next;
      this.currentPage = destination;
      this.layerPanel?.setDocument(next);
      this.annotationToolbar?.setSaveStatus("saving");
      try {
        await saveAnnotation(this.app, sourceFile, next);
        deleted = true;
      } catch (error) {
        if (this.document === next) { this.document = sourceDocument; this.currentPage = previousPage; this.layerPanel?.setDocument(sourceDocument); }
        throw error;
      }
      if (this.document !== next || this.sourceFile !== sourceFile) return;
      this.annotationToolbar?.setSaveStatus("saved");
      await this.buildPagePlaceholders();
      this.updateCurrentPage(destination);
      this.pageElements.get(destination)?.scrollIntoView({ block: "start" });
    } catch (error) {
      console.error("HandLayers: failed to delete blank page", error);
      if (this.sourceFile === sourceFile) {
        this.annotationToolbar?.setSaveStatus(deleted ? "saved" : "error");
        try { await this.buildPagePlaceholders(); }
        catch (renderError) { console.error("HandLayers: failed to refresh PDF pages", renderError); }
        new Notice(deleted ? t("新增页已删除，请重新打开笔记刷新显示") : t("删除新增页失败，已保留页面，请重试"));
      }
    } finally {
      this.insertingPage = false;
    }
  }

  private async buildPagePlaceholders(): Promise<void> {
    const pdfDocument = this.pdfDocument;
    if (!pdfDocument) {
      return;
    }

    this.cancelPageLongPress();
    this.pageMenu?.hide();

    this.deleteWhiteboard();

    const generation = ++this.pageRenderGeneration;
    this.pageObserver?.disconnect();
    this.pageObserver = null;
    for (const timer of this.pageUnloadTimers.values()) {
      window.clearTimeout(timer);
    }
    this.pageUnloadTimers.clear();
    this.nearbyPages.clear();
    this.preserveInkCanvasHistories();
    this.inkCanvases.clear();
    this.pageElements.clear();
    this.pageRenderPromises.clear();
    this.pageContainer.empty();

    const containerWidth = Math.max(this.pageContainer.clientWidth - 32, 320);
    const order = notePageOrder(this.document as AnnotationDocument, pdfDocument.numPages);
    for (const pageIndex of order) {
      const blank = this.document?.blankPages?.find((page) => page.pageIndex === pageIndex && pageIndex > pdfDocument.numPages);
      const page = blank ? null : await pdfDocument.getPage(pageIndex);
      if (generation !== this.pageRenderGeneration) {
        return;
      }
      const baseViewport = page?.getViewport({ scale: 1 }) ?? blank!;
      const fitScale = containerWidth / baseViewport.width;
      const viewport = { width: baseViewport.width * fitScale * this.pageScale, height: baseViewport.height * fitScale * this.pageScale };
      const pageEl = document.createElement("div");
      pageEl.className = "hand-note-pdf-page";
      pageEl.dataset.page = String(pageIndex);
      this.attachPageMenu(pageEl, pageIndex);
      pageEl.style.width = `${viewport.width}px`;
      pageEl.style.height = `${viewport.height}px`;
      this.pageElements.set(pageIndex, pageEl);
      this.pageContainer.append(pageEl);
    }

    this.observePageVisibility();
    await this.renderPageWindow(this.currentPage);
    const draft = this.document?.draftWhiteboards?.[0];
    if (draft) {
      this.currentPage = draft.pageIndex ?? this.currentPage;
      await this.toggleWhiteboard();
    }
  }

  private renderPage(pageIndex: number): Promise<void> {
    const existing = this.pageRenderPromises.get(pageIndex);
    if (existing !== undefined) {
      return existing;
    }

    const renderPromise = this.renderPageContent(pageIndex).finally(() => {
      if (this.pageRenderPromises.get(pageIndex) === renderPromise) {
        this.pageRenderPromises.delete(pageIndex);
      }
    });
    this.pageRenderPromises.set(pageIndex, renderPromise);
    return renderPromise;
  }

  private async renderPageContent(pageIndex: number): Promise<void> {
    const pdfDocument = this.pdfDocument;
    const pageEl = this.pageElements.get(pageIndex);
    if (!pdfDocument || !pageEl || this.inkCanvases.has(pageIndex)) {
      return;
    }

    const generation = this.pageRenderGeneration;
    const blank = this.document?.blankPages?.find((page) => page.pageIndex === pageIndex && pageIndex > pdfDocument.numPages);
    const page = blank ? null : await pdfDocument.getPage(pageIndex);
    if (generation !== this.pageRenderGeneration) {
      return;
    }
    const baseViewport = page?.getViewport({ scale: 1 }) ?? blank!;
    const fitScale = pageEl.clientWidth / baseViewport.width;
    const viewport = page?.getViewport({ scale: fitScale });
    const display = { width: baseViewport.width * fitScale, height: baseViewport.height * fitScale };

    const renderCanvas = document.createElement("canvas");
    renderCanvas.className = "hand-note-pdf-canvas";
    renderCanvas.style.width = `${display.width}px`;
    renderCanvas.style.height = `${display.height}px`;
    const preferredRatio = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    const memoryRatio = Math.sqrt(
      8_000_000 / Math.max(display.width * display.height, 1)
    );
    const ratio = Math.max(0.5, Math.min(preferredRatio, memoryRatio));
    renderCanvas.width = Math.max(1, Math.round(display.width * ratio));
    renderCanvas.height = Math.max(1, Math.round(display.height * ratio));

    const renderContext = renderCanvas.getContext("2d");
    if (renderContext) {
      renderContext.setTransform(ratio, 0, 0, ratio, 0, 0);
      try {
        if (page && viewport) {
          await page.render({ canvasContext: renderContext, viewport }).promise;
        } else {
          renderContext.fillStyle = "#ffffff";
          renderContext.fillRect(0, 0, display.width, display.height);
        }
      } catch (error) {
        if (generation === this.pageRenderGeneration) {
          console.error(`Hand Note Layers: failed to render PDF page ${pageIndex}`, error);
        }
        return;
      }
    }

    if (
      generation !== this.pageRenderGeneration ||
      this.pageElements.get(pageIndex) !== pageEl
    ) {
      return;
    }
    pageEl.empty();
    pageEl.append(renderCanvas);

    const inkCanvas = new InkCanvas({
      getDocument: () => this.document as AnnotationDocument,
      getTool: () => this.currentTool,
      getColor: () => this.currentColor,
      getSize: () => this.toolSizes[this.currentTool],
      getEraserSize: () => this.toolSizes.eraser,
      getEraserMode: () => this.eraserMode,
      getSelectionMode: () => this.selectionMode,
      getShapeKind: () => this.shapeKind,
      getShapeColor: () => this.shapeColor,
      getShapeLineStyle: () => this.shapeLineStyle,
      getShapeStartArrow: () => this.shapeStartArrow,
      getShapeEndArrow: () => this.shapeEndArrow,
      getShapeFillEnabled: () => this.shapeFillEnabled,
      getPressureEnabled: () => this.pressureEnabled,
      onDocumentChange: (next, renderCanvas) =>
        this.handleDocumentChange(next, renderCanvas, false),
      onActivate: () => {
        if (this.activeInkTarget === "document") {
          return;
        }
        this.activeInkTarget = "document";
        this.whiteboard?.setEditing(false);
        this.annotationToolbar?.setWhiteboardActive(false);
      },
      onFingerPan: (deltaX, deltaY) => {
        this.scrollContainer.scrollLeft += deltaX;
        this.scrollContainer.scrollTop += deltaY;
      },
      onPencilShortcut: () => this.togglePenAndEraser(),
      onRequestTool: (tool) => this.setTool(tool),
      onClipboardChange: (available) => this.annotationToolbar?.setPasteEnabled(available),
      loadImageAsset: (path) => readImageAsset(this.app, path),
      pageIndex
    });
    const history = this.pageHistories.get(pageIndex);
    if (history) {
      inkCanvas.restoreHistoryState(history);
    }
    this.inkCanvases.set(pageIndex, inkCanvas);
    pageEl.append(
      inkCanvas.canvas,
      inkCanvas.liveCanvas,
      inkCanvas.shapeControls
    );
    inkCanvas.render();
  }

  private currentInkCanvas(): InkCanvas | null {
    if (this.activeInkTarget === "whiteboard" && this.whiteboard) {
      return this.whiteboard.inkCanvas;
    }
    return this.currentDocumentInkCanvas();
  }

  private currentDocumentInkCanvas(): InkCanvas | null {
    return this.inkCanvases.get(this.currentPage) ?? null;
  }

  private goToPage(page: number): void {
    const order = this.pageOrder();
    const next = order[Math.max(0, Math.min(order.length - 1, page - 1))];

    const target = this.pageElements.get(next);
    this.updateCurrentPage(next);
    void this.renderPageWindow(next);
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  private zoom(delta: number): void {
    this.pageScale = Math.max(0.5, Math.min(2.5, this.pageScale + delta));
    if (this.pdfDocument) {
      void this.buildPagePlaceholders().then(() => {
        this.pageElements.get(this.currentPage)?.scrollIntoView({ block: "start" });
      });
    }
  }

  private async renderPageWindow(pageIndex: number): Promise<void> {
    const order = this.pageOrder();
    const position = order.indexOf(pageIndex);
    const pages = order.slice(Math.max(0, position - 1), position + 2);
    await Promise.all(pages.map((page) => this.renderPage(page)));
  }

  private observePageVisibility(): void {
    if (typeof IntersectionObserver === "undefined") {
      return;
    }

    this.pageObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageIndex = Number((entry.target as HTMLElement).dataset.page);
          if (!Number.isFinite(pageIndex)) {
            continue;
          }
          if (entry.isIntersecting) {
            this.nearbyPages.add(pageIndex);
            const unloadTimer = this.pageUnloadTimers.get(pageIndex);
            if (unloadTimer !== undefined) {
              window.clearTimeout(unloadTimer);
              this.pageUnloadTimers.delete(pageIndex);
            }
            void this.renderPage(pageIndex);
          } else {
            this.nearbyPages.delete(pageIndex);
            this.schedulePageUnload(pageIndex);
          }
        }
      },
      {
        root: this.scrollContainer,
        rootMargin: "100% 0px",
        threshold: 0
      }
    );

    for (const pageEl of this.pageElements.values()) {
      this.pageObserver.observe(pageEl);
    }
  }

  private schedulePageUnload(pageIndex: number): void {
    if (!this.inkCanvases.has(pageIndex) || this.pageUnloadTimers.has(pageIndex)) {
      return;
    }
    const timer = window.setTimeout(() => {
      this.pageUnloadTimers.delete(pageIndex);
      if (this.nearbyPages.has(pageIndex) || pageIndex === this.currentPage) {
        return;
      }
      if (pageIndex === this.whiteboardPageIndex) {
        return;
      }
      if (this.pageRenderPromises.has(pageIndex)) {
        this.schedulePageUnload(pageIndex);
        return;
      }
      const inkCanvas = this.inkCanvases.get(pageIndex);
      if (inkCanvas) {
        this.pageHistories.set(pageIndex, inkCanvas.getHistoryState());
        inkCanvas.destroy();
      }
      this.inkCanvases.delete(pageIndex);
      this.pageElements.get(pageIndex)?.empty();
    }, 1200);
    this.pageUnloadTimers.set(pageIndex, timer);
  }

  private handlePdfScroll = (): void => {
    this.cancelPageLongPress();
    if (this.scrollFrame !== null) {
      return;
    }
    this.scrollFrame = window.requestAnimationFrame(() => {
      this.scrollFrame = null;
      for (const inkCanvas of this.inkCanvases.values()) {
        inkCanvas.syncInteractionGeometry();
      }
      const containerRect = this.scrollContainer.getBoundingClientRect();
      const center = containerRect.top + containerRect.height / 2;
      let closestPage = this.currentPage;
      let closestDistance = Number.POSITIVE_INFINITY;
      for (const [pageIndex, pageEl] of this.pageElements) {
        const rect = pageEl.getBoundingClientRect();
        const distance = Math.abs(rect.top + rect.height / 2 - center);
        if (distance < closestDistance) {
          closestDistance = distance;
          closestPage = pageIndex;
        }
      }
      if (closestPage !== this.currentPage) {
        this.updateCurrentPage(closestPage);
        void this.renderPageWindow(closestPage);
      }
    });
  };

  private updateCurrentPage(pageIndex: number): void {
    this.currentPage = pageIndex;
    const pageInput = this.toolbar.querySelector(
      ".hand-note-page-input"
    ) as HTMLInputElement | null;
    if (pageInput) {
      pageInput.value = String(this.pageOrder().indexOf(pageIndex) + 1);
      pageInput.max = String(this.pageOrder().length);
    }
  }

  private preserveInkCanvasHistories(): void {
    for (const [pageIndex, inkCanvas] of this.inkCanvases) {
      this.pageHistories.set(pageIndex, inkCanvas.getHistoryState());
      inkCanvas.destroy();
    }
  }

  private setTool(tool: AnnotationTool): void {
    if (tool !== "hand" && tool !== "eraser" && tool !== "select") {
      this.previousDrawingTool = tool;
    }
    this.currentTool = tool;
    this.annotationToolbar?.setTool(tool);
    for (const canvas of this.inkCanvases.values()) {
      canvas.updateInputMode();
    }
    this.whiteboard?.updateInputMode();
  }

  private setColor(color: string): void {
    this.currentColor = color;
    this.annotationToolbar?.setColor(color);
    this.currentInkCanvas()?.setSelectedTextColor(color);
  }

  private async toggleWhiteboard(): Promise<void> {
    if (this.whiteboard) {
      const editing = !this.whiteboard.isEditing();
      this.whiteboard.setEditing(editing);
      this.annotationToolbar?.setWhiteboardActive(editing);
      if (editing) {
        this.activeInkTarget = "whiteboard";
      }
      return;
    }

    await this.renderPage(this.currentPage);
    const pageEl = this.pageElements.get(this.currentPage);
    if (!pageEl) {
      return;
    }
    const pageRect = pageEl.getBoundingClientRect();
    const scrollRect = this.scrollContainer.getBoundingClientRect();
    const visibleTop = Math.max(0, scrollRect.top - pageRect.top);
    const visibleBottom = Math.min(pageEl.clientHeight, scrollRect.bottom - pageRect.top);
    const visibleHeight = Math.max(180, visibleBottom - visibleTop);
    const margin = 12;
    const width = Math.max(
      240,
      Math.min(pageEl.clientWidth - margin * 2, pageEl.clientWidth * 0.88)
    );
    const height = Math.max(
      180,
      Math.min(pageEl.clientHeight - margin * 2, visibleHeight * 0.58)
    );
    const top = Math.min(
      pageEl.clientHeight - height,
      visibleTop + visibleHeight * 0.4
    );
    const pageIndex = this.currentPage;
    this.whiteboardPageIndex = pageIndex;
    this.whiteboard = new TemporaryWhiteboard({
      host: pageEl,
      initialDraft: this.document?.draftWhiteboards?.find(
        (draft) => (draft.pageIndex ?? pageIndex) === pageIndex
      ),
      pageIndex,
      initialBounds: {
        left: Math.max(0, (pageEl.clientWidth - width) / 2),
        top: Math.max(0, top),
        width,
        height
      },
      getTool: () => this.currentTool,
      getColor: () => this.currentColor,
      getSize: () => this.toolSizes[this.currentTool],
      getEraserSize: () => this.toolSizes.eraser,
      getEraserMode: () => this.eraserMode,
      getShapeKind: () => this.shapeKind,
      getShapeColor: () => this.shapeColor,
      getShapeLineStyle: () => this.shapeLineStyle,
      getShapeStartArrow: () => this.shapeStartArrow,
      getShapeEndArrow: () => this.shapeEndArrow,
      getShapeFillEnabled: () => this.shapeFillEnabled,
      getPressureEnabled: () => this.pressureEnabled,
      onActivate: () => {
        this.activeInkTarget = "whiteboard";
      },
      onChange: (draft) => this.updateWhiteboardDraft(draft),
      onSave: (layer, draft) => this.saveWhiteboardLayer(layer, draft.id),
      onDelete: () => this.deleteWhiteboard(),
      onPencilShortcut: () => this.togglePenAndEraser(),
      onRequestTool: (tool) => this.setTool(tool),
      onClipboardChange: (available) => this.annotationToolbar?.setPasteEnabled(available),
      loadImageAsset: (path) => readImageAsset(this.app, path)
    });
    this.activeInkTarget = "whiteboard";
    this.annotationToolbar?.setWhiteboardActive(true);
  }

  private async beginImageProcessing(): Promise<void> {
    if (!this.pdfDocument || !this.document) return;
    if (this.currentPage > this.pdfDocument.numPages) {
      new Notice(t("空白页没有原始 PDF 图片，请在原 PDF 页面提取图片"));
      return;
    }
    await this.renderPage(this.currentPage);
    const pageEl = this.pageElements.get(this.currentPage);
    if (!pageEl) return;
    new Notice(t("请用 Apple Pencil 在当前 PDF 页框选图片处理区域"), 3000);
    const selection = await this.selectImageRegion(pageEl);
    if (!selection || selection.width < 8 || selection.height < 8) return;

    try {
      const page = await this.pdfDocument.getPage(this.currentPage);
      const baseViewport = page.getViewport({ scale: 1 });
      const maximumScale = Math.sqrt(8_000_000 / Math.max(1, baseViewport.width * baseViewport.height));
      const scale = Math.max(1, Math.min(4, maximumScale));
      const viewport = page.getViewport({ scale });
      const rendered = document.createElement("canvas");
      rendered.width = Math.max(1, Math.round(viewport.width));
      rendered.height = Math.max(1, Math.round(viewport.height));
      const renderedContext = rendered.getContext("2d");
      if (!renderedContext) throw new Error("Unable to create PDF image capture canvas");
      await page.render({ canvasContext: renderedContext, viewport }).promise;

      const normalized = {
        minX: selection.left / Math.max(1, pageEl.clientWidth),
        minY: selection.top / Math.max(1, pageEl.clientHeight),
        maxX: (selection.left + selection.width) / Math.max(1, pageEl.clientWidth),
        maxY: (selection.top + selection.height) / Math.max(1, pageEl.clientHeight),
        pageIndex: this.currentPage
      };
      const sourceX = Math.max(0, Math.round(normalized.minX * rendered.width));
      const sourceY = Math.max(0, Math.round(normalized.minY * rendered.height));
      const sourceWidth = Math.max(1, Math.min(rendered.width - sourceX, Math.round((normalized.maxX - normalized.minX) * rendered.width)));
      const sourceHeight = Math.max(1, Math.min(rendered.height - sourceY, Math.round((normalized.maxY - normalized.minY) * rendered.height)));
      const backgroundColor = estimateBackgroundColor(rendered, {
        x: sourceX,
        y: sourceY,
        width: sourceWidth,
        height: sourceHeight
      });
      const region = document.createElement("canvas");
      region.width = sourceWidth;
      region.height = sourceHeight;
      region.getContext("2d")?.drawImage(rendered, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
      const includeAnnotations = window.confirm(
        t("图片提取默认只使用原始 PDF。\n\n选择“确定”会同时合并当前可见标注；选择“取消”则保持原始底图。")
      );
      if (includeAnnotations) {
        const ink = this.currentDocumentInkCanvas()?.canvas;
        if (ink) {
          const inkX = Math.round(normalized.minX * ink.width);
          const inkY = Math.round(normalized.minY * ink.height);
          const inkWidth = Math.max(1, Math.round((normalized.maxX - normalized.minX) * ink.width));
          const inkHeight = Math.max(1, Math.round((normalized.maxY - normalized.minY) * ink.height));
          region.getContext("2d")?.drawImage(ink, inkX, inkY, inkWidth, inkHeight, 0, 0, sourceWidth, sourceHeight);
        }
      }

      const sourcePng = await canvasPng(region);
      const editor = new ImageProcessingEditor(this.app, region, backgroundColor);
      const result = await editor.openForResult();
      if (!result) return;

      const imageId = generateId();
      const [sourceAssetPath, assetPath] = await Promise.all([
        writeImageAsset(this.app, imageId, "source", sourcePng),
        writeImageAsset(this.app, imageId, "result", result.png)
      ]);
      const normalizedWidth = normalized.maxX - normalized.minX;
      const displayHeight = normalizedWidth * pageEl.clientWidth / Math.max(1, result.width / result.height) / Math.max(1, pageEl.clientHeight);
      const image: AnnotationImage = {
        id: imageId,
        sourceAssetPath,
        assetPath,
        pageIndex: this.currentPage,
        sourceBounds: normalized,
        pixelWidth: result.width,
        pixelHeight: result.height,
        transform: {
          x: normalized.minX,
          y: (normalized.minY + normalized.maxY - displayHeight) / 2,
          width: normalizedWidth,
          height: displayHeight,
          rotation: 0,
          flipX: false,
          flipY: false
        },
        mask: { enabled: result.maskEnabled, color: result.maskColor },
        operations: result.operations
      };
      const inkCanvas = this.currentDocumentInkCanvas();
      inkCanvas?.recordHistory();
      const layer = getActiveLayer(this.document);
      layer.images = [...(layer.images ?? []), image];
      this.handleDocumentChange(this.document);
      new Notice(t("已生成派生图片层；原 PDF 未被修改"), 4000);
    } catch (error) {
      console.error("HandLayers: failed to process image region", error);
      new Notice(t("图片处理失败，请查看开发者控制台"));
    }
  }

  private selectImageRegion(pageEl: HTMLElement): Promise<LocalSelectionRect | null> {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "hand-note-image-region-overlay";
      const box = document.createElement("div");
      box.className = "hand-note-image-region-box";
      overlay.append(box);
      pageEl.append(overlay);
      let pointerId: number | null = null;
      let touchPointerId: number | null = null;
      let touchX = 0;
      let touchY = 0;
      let startX = 0;
      let startY = 0;
      let current: LocalSelectionRect | null = null;
      const cleanup = (result: LocalSelectionRect | null) => {
        overlay.removeEventListener("pointerdown", down);
        overlay.removeEventListener("pointermove", move);
        overlay.removeEventListener("pointerup", up);
        overlay.removeEventListener("pointercancel", cancel);
        window.removeEventListener("keydown", keydown);
        overlay.remove();
        resolve(result);
      };
      const point = (event: PointerEvent) => {
        const rect = pageEl.getBoundingClientRect();
        return {
          x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
          y: Math.max(0, Math.min(rect.height, event.clientY - rect.top))
        };
      };
      const down = (event: PointerEvent) => {
        if (event.pointerType === "touch") {
          touchPointerId = event.pointerId;
          touchX = event.clientX;
          touchY = event.clientY;
          overlay.setPointerCapture(event.pointerId);
          return;
        }
        if (event.pointerType !== "pen") return;
        event.preventDefault();
        event.stopPropagation();
        pointerId = event.pointerId;
        const next = point(event);
        startX = next.x;
        startY = next.y;
        overlay.setPointerCapture(event.pointerId);
      };
      const move = (event: PointerEvent) => {
        if (touchPointerId === event.pointerId) {
          const deltaX = touchX - event.clientX;
          const deltaY = touchY - event.clientY;
          touchX = event.clientX;
          touchY = event.clientY;
          this.scrollContainer.scrollLeft += deltaX;
          this.scrollContainer.scrollTop += deltaY;
          return;
        }
        if (pointerId !== event.pointerId) return;
        event.preventDefault();
        const next = point(event);
        current = {
          left: Math.min(startX, next.x),
          top: Math.min(startY, next.y),
          width: Math.abs(next.x - startX),
          height: Math.abs(next.y - startY)
        };
        box.style.left = `${current.left}px`;
        box.style.top = `${current.top}px`;
        box.style.width = `${current.width}px`;
        box.style.height = `${current.height}px`;
      };
      const up = (event: PointerEvent) => {
        if (touchPointerId === event.pointerId) {
          touchPointerId = null;
          return;
        }
        if (pointerId !== event.pointerId) return;
        event.preventDefault();
        cleanup(current);
      };
      const cancel = (event: PointerEvent) => {
        if (touchPointerId === event.pointerId) {
          touchPointerId = null;
          return;
        }
        cleanup(null);
      };
      const keydown = (event: KeyboardEvent) => {
        if (event.key === "Escape") cleanup(null);
      };
      overlay.addEventListener("pointerdown", down);
      overlay.addEventListener("pointermove", move);
      overlay.addEventListener("pointerup", up);
      overlay.addEventListener("pointercancel", cancel);
      window.addEventListener("keydown", keydown);
    });
  }

  private async editWhiteboardLayer(layerId: string): Promise<void> {
    if (!this.document) {
      return;
    }
    if (this.editingWhiteboardLayerId === layerId && this.whiteboard) {
      this.whiteboard.setEditing(true);
      this.activeInkTarget = "whiteboard";
      this.annotationToolbar?.setWhiteboardActive(true);
      return;
    }
    if (this.whiteboard) {
      if (this.editingWhiteboardLayerId) {
        this.commitEditedWhiteboard(true);
      } else {
        this.updateWhiteboardDraft(this.whiteboard.getDraft());
        this.whiteboard.destroy();
        this.whiteboard = null;
        this.whiteboardPageIndex = null;
      }
    }
    const layer = this.document.layers.find((item) => item.id === layerId);
    if (!layer?.whiteboard) {
      return;
    }
    const pageIndex = layer.whiteboard.bounds.pageIndex ?? this.currentPage;
    await this.renderPage(pageIndex);
    const pageEl = this.pageElements.get(pageIndex);
    if (!pageEl) {
      return;
    }
    const draft = draftFromWhiteboardLayer(layer, pageEl, pageIndex);
    if (!draft) {
      return;
    }
    this.updateCurrentPage(pageIndex);
    pageEl.scrollIntoView({ block: "center" });
    this.editingWhiteboardLayerId = layer.id;
    layer.visible = false;
    this.handleDocumentChange(this.document, true, false);
    this.whiteboardPageIndex = pageIndex;
    this.whiteboard = new TemporaryWhiteboard({
      host: pageEl,
      initialDraft: draft,
      pageIndex,
      initialBounds: draft.bounds,
      getTool: () => this.currentTool,
      getColor: () => this.currentColor,
      getSize: () => this.toolSizes[this.currentTool],
      getEraserSize: () => this.toolSizes.eraser,
      getEraserMode: () => this.eraserMode,
      getShapeKind: () => this.shapeKind,
      getShapeColor: () => this.shapeColor,
      getShapeLineStyle: () => this.shapeLineStyle,
      getShapeStartArrow: () => this.shapeStartArrow,
      getShapeEndArrow: () => this.shapeEndArrow,
      getShapeFillEnabled: () => this.shapeFillEnabled,
      getPressureEnabled: () => this.pressureEnabled,
      onActivate: () => {
        this.activeInkTarget = "whiteboard";
      },
      onChange: (nextDraft) => this.updateWhiteboardDraft(nextDraft),
      onSave: (nextLayer, nextDraft) =>
        this.saveWhiteboardLayer(nextLayer, nextDraft.id),
      onDelete: () => this.deleteWhiteboard(),
      onPencilShortcut: () => this.togglePenAndEraser(),
      onRequestTool: (tool) => this.setTool(tool),
      onClipboardChange: (available) => this.annotationToolbar?.setPasteEnabled(available),
      loadImageAsset: (path) => readImageAsset(this.app, path)
    });
    this.activeInkTarget = "whiteboard";
    this.annotationToolbar?.setWhiteboardActive(true);
  }

  private commitEditedWhiteboard(hide: boolean): void {
    const layerId = this.editingWhiteboardLayerId;
    const whiteboard = this.whiteboard;
    if (!layerId || !whiteboard || !this.document) {
      return;
    }
    const index = this.document.layers.findIndex((layer) => layer.id === layerId);
    if (index < 0) {
      return;
    }
    const previous = this.document.layers[index];
    const draft = whiteboard.getDraft();
    const replacement = whiteboard.createLayer(
      previous.name,
      previous.whiteboard?.bounds.pageIndex
    );
    replacement.id = previous.id;
    replacement.name = previous.name;
    replacement.opacity = previous.opacity;
    replacement.lastNonZeroOpacity = previous.lastNonZeroOpacity;
    replacement.visible = !hide;
    this.document.layers[index] = replacement;
    this.document.draftWhiteboards = (this.document.draftWhiteboards ?? []).filter(
      (item) => item.id !== draft.id
    );
    whiteboard.destroy();
    this.whiteboard = null;
    this.whiteboardPageIndex = null;
    this.editingWhiteboardLayerId = null;
    this.activeInkTarget = "document";
    this.annotationToolbar?.setWhiteboardActive(false);
    this.handleDocumentChange(this.document);
  }

  private deleteWhiteboard(): void {
    const draftId = this.whiteboard?.getDraft().id;
    const editingLayerId = this.editingWhiteboardLayerId;
    this.whiteboard?.destroy();
    this.whiteboard = null;
    this.whiteboardPageIndex = null;
    this.editingWhiteboardLayerId = null;
    if (draftId && this.document) {
      this.document.draftWhiteboards = (this.document.draftWhiteboards ?? []).filter(
        (draft) => draft.id !== draftId
      );
      this.handleDocumentChange(this.document, false);
    }
    if (editingLayerId && this.document) {
      this.document.layers = this.document.layers.filter(
        (layer) => layer.id !== editingLayerId
      );
      getActiveLayer(this.document);
      this.handleDocumentChange(this.document);
    }
    this.activeInkTarget = "document";
    this.annotationToolbar?.setWhiteboardActive(false);
  }

  private updateWhiteboardDraft(draft: ReturnType<TemporaryWhiteboard["getDraft"]>): void {
    if (!this.document) {
      return;
    }
    const drafts = this.document.draftWhiteboards ?? [];
    const index = drafts.findIndex((item) => item.id === draft.id);
    if (index >= 0) {
      drafts[index] = draft;
    } else {
      drafts.push(draft);
    }
    this.document.draftWhiteboards = drafts;
    this.handleDocumentChange(this.document, false, false);
  }

  private saveWhiteboardLayer(
    layer: ReturnType<TemporaryWhiteboard["createLayer"]>,
    draftId: string
  ): void {
    if (!this.document) {
      return;
    }
    this.currentDocumentInkCanvas()?.recordHistory();
    const editingLayerId = this.editingWhiteboardLayerId;
    const existingIndex = editingLayerId
      ? this.document.layers.findIndex((item) => item.id === editingLayerId)
      : -1;
    if (existingIndex >= 0) {
      const existing = this.document.layers[existingIndex];
      layer.id = existing.id;
      layer.name = existing.name;
      layer.opacity = existing.opacity;
      layer.lastNonZeroOpacity = existing.lastNonZeroOpacity;
      layer.visible = true;
      this.document.layers[existingIndex] = layer;
    } else {
      const number =
        this.document.layers.filter((item) => /^白板\d+$/.test(item.name)).length + 1;
      layer.name = `白板${number}`;
      this.document.layers.push(layer);
    }
    getActiveLayer(this.document);
    this.document.draftWhiteboards = (this.document.draftWhiteboards ?? []).filter(
      (draft) => draft.id !== draftId
    );
    this.whiteboard?.destroy();
    this.whiteboard = null;
    this.whiteboardPageIndex = null;
    this.editingWhiteboardLayerId = null;
    this.activeInkTarget = "document";
    this.annotationToolbar?.setWhiteboardActive(false);
    this.handleDocumentChange(this.document);
  }

  togglePenAndEraser(): void {
    if (!this.pencilShortcutEnabled) {
      return;
    }
    this.setTool(
      this.currentTool === "eraser" ? this.previousDrawingTool : "eraser"
    );
  }

  async prepareExport(): Promise<TFile | null> {
    await this.flushSave();
    return this.sourceFile;
  }

  private async exportPdf(): Promise<void> {
    if (!this.sourceFile || !this.document) {
      return;
    }
    try {
      await this.flushSave();
      const exportedDocument = cloneDocument(this.document);
      if (this.editingWhiteboardLayerId) {
        const savedWhiteboard = exportedDocument.layers.find(
          (layer) => layer.id === this.editingWhiteboardLayerId
        );
        if (savedWhiteboard) {
          savedWhiteboard.visible = true;
        }
      }
      const result = await exportAnnotatedPdf(
        this.app,
        this.sourceFile,
        exportedDocument
      );
      const drafts = result.excludedDraftWhiteboards
        ? t("，已排除 {0} 个未保存白板", result.excludedDraftWhiteboards)
        : "";
      new Notice(t("PDF 已导出到 {0}{1}", result.path, drafts), 8000);
    } catch (error) {
      console.error("Hand Note Layers: failed to export annotated PDF", error);
      new Notice(t("带批注 PDF 导出失败，请查看开发者控制台"));
    }
  }

  async exportDocument(mode: "document" | "layers"): Promise<void> {
    if (mode === "document") {
      await this.exportPdf();
      return;
    }
    if (!this.sourceFile || !this.document) {
      return;
    }
    try {
      await this.flushSave();
      const result = await exportLayerPackage(
        this.app,
        this.sourceFile,
        cloneDocument(this.document)
      );
      const drafts = result.excludedDraftWhiteboards
        ? t("，已排除 {0} 个未保存白板", result.excludedDraftWhiteboards)
        : "";
      new Notice(t("图层包已导出到 {0}{1}", result.path, drafts), 8000);
    } catch (error) {
      console.error("Hand Note Layers: failed to export layer package", error);
      new Notice(t("图层包导出失败，请查看开发者控制台"));
    }
  }

  private handleDocumentChange(
    document: AnnotationDocument,
    renderCanvases = true,
    syncLayers = true
  ): void {
    document.blankPages = this.document?.blankPages;
    this.document = document;
    if (syncLayers) {
      this.layerPanel?.setDocument(document);
    }
    if (renderCanvases) {
      for (const inkCanvas of this.inkCanvases.values()) {
        inkCanvas.render();
      }
    }
    this.scheduleSave();
  }

  private scheduleSave(): void {
    this.cancelScheduledSave();
    this.annotationToolbar?.setSaveStatus("saving");
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      if (this.currentInkCanvas()?.isInteracting()) {
        this.scheduleSave();
        return;
      }
      void this.flushSave();
    }, 2000);
  }

  private cancelScheduledSave(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  private async flushSave(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const sourceFile = this.sourceFile;
    const document = this.document;
    if (!sourceFile || !document) {
      return;
    }

    this.annotationToolbar?.setSaveStatus("saving");
    try {
      await saveAnnotation(this.app, sourceFile, document);
      this.annotationToolbar?.setSaveStatus("saved");
    } catch (error) {
      console.error("Hand Note Layers: failed to save PDF annotation", error);
      this.annotationToolbar?.setSaveStatus("error");
    }
  }

  private addLayer(): void {
    if (!this.document) {
      return;
    }
    this.currentDocumentInkCanvas()?.recordHistory();
    const layer = createLayer(nextLayerName(this.document));
    this.document.layers.push(layer);
    this.document.activeLayerId = layer.id;
    this.handleDocumentChange(this.document);
  }

  private deleteLayer(layerId: string): void {
    if (!this.document || this.document.layers.length <= 1) {
      return;
    }
    this.currentDocumentInkCanvas()?.recordHistory();
    this.document.layers = this.document.layers.filter((layer) => layer.id !== layerId);
    if (this.document.activeLayerId === layerId) {
      getActiveLayer(this.document);
    }
    this.handleDocumentChange(this.document);
  }

  private selectLayer(layerId: string): void {
    if (!this.document) {
      return;
    }
    this.commitEditedWhiteboard(true);
    const layer = this.document.layers.find((item) => item.id === layerId);
    if (!layer || layer.whiteboard) {
      return;
    }
    layer.visible = true;
    if (layer.opacity <= 0) {
      layer.opacity = layer.lastNonZeroOpacity ?? 1;
    }
    this.document.activeLayerId = layerId;
    this.handleDocumentChange(this.document);
  }

  private renameLayer(layerId: string, name: string): void {
    const layer = this.document?.layers.find((item) => item.id === layerId);
    if (!layer) {
      return;
    }
    this.currentDocumentInkCanvas()?.recordHistory();
    layer.name = name;
    this.handleDocumentChange(this.document as AnnotationDocument);
  }

  private toggleVisibility(layerId: string): void {
    const layer = this.document?.layers.find((item) => item.id === layerId);
    if (!layer) {
      return;
    }
    if (layer.id === this.editingWhiteboardLayerId) {
      this.commitEditedWhiteboard(true);
      return;
    }
    if (layer.id === this.document?.activeLayerId) {
      layer.visible = true;
      this.layerPanel?.setDocument(this.document as AnnotationDocument);
      return;
    }
    this.currentDocumentInkCanvas()?.recordHistory();
    layer.visible = !layer.visible;
    this.handleDocumentChange(this.document as AnnotationDocument);
  }

  private setLayerOpacity(layerId: string, opacity: number): void {
    const layer = this.document?.layers.find((item) => item.id === layerId);
    if (!layer) {
      return;
    }
    layer.opacity = Math.max(0, Math.min(1, opacity));
    if (layer.opacity > 0) {
      layer.lastNonZeroOpacity = layer.opacity;
    }
    this.handleDocumentChange(this.document as AnnotationDocument, true, false);
  }

  private moveLayer(layerId: string, direction: -1 | 1): void {
    if (!this.document) {
      return;
    }
    const index = this.document.layers.findIndex((layer) => layer.id === layerId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= this.document.layers.length) {
      return;
    }

    this.currentDocumentInkCanvas()?.recordHistory();
    const [layer] = this.document.layers.splice(index, 1);
    this.document.layers.splice(target, 0, layer);
    this.handleDocumentChange(this.document);
  }

  private toggleLayerPanel(open: boolean): void {
    this.layerPanel?.toggle(open);
  }
}
