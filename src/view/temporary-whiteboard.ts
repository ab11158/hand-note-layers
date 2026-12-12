import { t } from "../i18n";
import { App, Notice, setIcon } from "obsidian";
import {
  AnnotationDocument,
  AnnotationLayer,
  AnnotationImage,
  AnnotationTool,
  EraserMode,
  ShapeArrowHead,
  ShapeKind,
  ShapeLineStyle,
  WhiteboardDraft,
  createEmptyDocument,
  generateId,
  getActiveLayer
} from "../model/annotation";
import { InkCanvas, InkCanvasViewport } from "./ink-canvas";
import { ImageProcessingEditor } from "./image-processing-editor";
import { writeImageAsset } from "../storage/image-asset-store";

export interface WhiteboardBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TemporaryWhiteboardOptions {
  host: HTMLElement;
  initialBounds: WhiteboardBounds;
  initialDraft?: WhiteboardDraft;
  pageIndex?: number;
  getTool: () => AnnotationTool;
  getColor: () => string;
  getSize: () => number;
  getEraserSize: () => number;
  getEraserMode: () => EraserMode;
  getShapeKind: () => ShapeKind;
  getShapeColor?: () => string;
  getShapeLineStyle: () => ShapeLineStyle;
  getShapeStartArrow: () => ShapeArrowHead;
  getShapeEndArrow: () => ShapeArrowHead;
  getShapeFillEnabled: () => boolean;
  getPressureEnabled: () => boolean;
  onActivate: () => void;
  onChange?: (draft: WhiteboardDraft) => void;
  onSave?: (layer: AnnotationLayer, draft: WhiteboardDraft) => void;
  onDelete: () => void;
  onPencilShortcut?: () => void;
  onRequestTool?: (tool: AnnotationTool) => void;
  onClipboardChange?: (available: boolean) => void;
  loadImageAsset?: (path: string) => Promise<ArrayBuffer>;
}

export function draftFromWhiteboardLayer(
  layer: AnnotationLayer,
  host: HTMLElement,
  pageIndex?: number
): WhiteboardDraft | null {
  if (!layer.whiteboard) {
    return null;
  }
  const hostWidth = Math.max(1, host.clientWidth);
  const hostHeight = Math.max(1, host.scrollHeight);
  const bounds = layer.whiteboard.bounds;
  const left = bounds.minX * hostWidth;
  const top = bounds.minY * hostHeight;
  const width = Math.max(1, (bounds.maxX - bounds.minX) * hostWidth);
  const height = Math.max(1, (bounds.maxY - bounds.minY) * hostHeight);
  return {
    id: generateId(),
    name: layer.name,
    bounds: { left, top, width, height },
    hostWidth,
    hostHeight,
    virtualWidth: width,
    virtualHeight: height,
    panX: 0,
    panY: 0,
    pageIndex: pageIndex ?? bounds.pageIndex,
    strokes: layer.strokes.map((stroke) => ({
      ...stroke,
      functionPlot: stroke.functionPlot ? JSON.parse(JSON.stringify(stroke.functionPlot)) : undefined,
      points: stroke.points.map((point) => ({
        ...point,
        x: (point.x * hostWidth - left) / width,
        y: (point.y * hostHeight - top) / height
      }))
    })),
    updatedAt: Date.now()
  };
}

type ResizeHandle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

export class TemporaryWhiteboard {
  readonly element: HTMLDivElement;
  readonly inkCanvas: InkCanvas;
  private readonly options: TemporaryWhiteboardOptions;
  private readonly content: HTMLDivElement;
  private readonly innerSurface: HTMLDivElement;
  private document: AnnotationDocument;
  private bounds: WhiteboardBounds;
  private virtualWidth: number;
  private virtualHeight: number;
  private panX: number;
  private panY: number;
  private viewportFrame: number | null = null;
  private readonly draftId: string;
  private readonly draftName: string;
  private readonly pageIndex?: number;
  private manipulation:
    | {
        pointerId: number;
        startX: number;
        startY: number;
        startBounds: WhiteboardBounds;
        handle: ResizeHandle | "move";
        captureTarget: Element | null;
      }
    | null = null;

  constructor(options: TemporaryWhiteboardOptions) {
    this.options = options;
    const draft = options.initialDraft;
    this.draftId = draft?.id ?? generateId();
    this.draftName = draft?.name ?? t("临时白板");
    this.pageIndex = options.pageIndex ?? draft?.pageIndex;
    const hostWidth = Math.max(1, options.host.clientWidth);
    const hostHeight = Math.max(1, options.host.scrollHeight);
    const restoredBounds = draft
      ? {
          left: (draft.bounds.left / draft.hostWidth) * hostWidth,
          top: (draft.bounds.top / draft.hostHeight) * hostHeight,
          width: (draft.bounds.width / draft.hostWidth) * hostWidth,
          height: (draft.bounds.height / draft.hostHeight) * hostHeight
        }
      : options.initialBounds;
    this.bounds = this.clampBounds(restoredBounds);
    this.virtualWidth = draft?.virtualWidth ?? Math.max(1600, Math.round(this.bounds.width * 3));
    this.virtualHeight = draft?.virtualHeight ?? Math.max(2200, Math.round(this.bounds.height * 3));
    this.panX = draft?.panX ?? Math.max(0, (this.virtualWidth - this.bounds.width) / 2);
    this.panY = draft?.panY ?? Math.max(0, (this.virtualHeight - this.bounds.height) / 2);
    this.document = createEmptyDocument("temporary-whiteboard");
    if (draft) {
      this.document.layers[0].strokes = draft.strokes;
      this.document.layers[0].images = draft.images ?? [];
    }

    this.element = document.createElement("div");
    this.element.className = "hand-note-whiteboard is-editing";

    this.content = document.createElement("div");
    this.content.className = "hand-note-whiteboard-content";
    this.innerSurface = document.createElement("div");
    this.innerSurface.className = "hand-note-whiteboard-surface";
    this.innerSurface.style.width = `${this.virtualWidth}px`;
    this.innerSurface.style.height = `${this.virtualHeight}px`;
    this.content.append(this.innerSurface);
    this.element.append(this.content, this.createControls());
    this.createHandles();
    options.host.append(this.element);

    this.inkCanvas = new InkCanvas({
      getDocument: () => this.document,
      getTool: options.getTool,
      getColor: options.getColor,
      getSize: options.getSize,
      getEraserSize: options.getEraserSize,
      getEraserMode: options.getEraserMode,
      getShapeKind: options.getShapeKind,
      getShapeColor: options.getShapeColor,
      getShapeLineStyle: options.getShapeLineStyle,
      getShapeStartArrow: options.getShapeStartArrow,
      getShapeEndArrow: options.getShapeEndArrow,
      getShapeFillEnabled: options.getShapeFillEnabled,
      getPressureEnabled: options.getPressureEnabled,
      onDocumentChange: (next) => {
        this.document = next;
        this.options.onChange?.(this.getDraft());
      },
      onActivate: options.onActivate,
      onFingerPan: (deltaX, deltaY) => {
        options.onActivate();
        this.panBy(deltaX, deltaY);
      },
      onPencilShortcut: options.onPencilShortcut,
      onRequestTool: options.onRequestTool,
      onClipboardChange: options.onClipboardChange,
      loadImageAsset: options.loadImageAsset
    });
    this.innerSurface.append(
      this.inkCanvas.canvas,
      this.inkCanvas.liveCanvas,
      this.inkCanvas.shapeControls
    );
    this.applyBounds();
    this.updateViewport();
  }

  destroy(): void {
    this.inkCanvas.destroy();
    if (this.viewportFrame !== null) {
      window.cancelAnimationFrame(this.viewportFrame);
    }
    window.removeEventListener("pointermove", this.handleManipulationMove);
    window.removeEventListener("pointerup", this.handleManipulationEnd);
    window.removeEventListener("pointercancel", this.handleManipulationEnd);
    this.element.remove();
  }

  setEditing(editing: boolean): void {
    this.element.classList.toggle("is-editing", editing);
    if (editing) {
      this.options.onActivate();
    }
  }

  isEditing(): boolean {
    return this.element.classList.contains("is-editing");
  }

  updateInputMode(): void {
    this.inkCanvas.updateInputMode();
  }

  resetPan(): void {
    this.panX = Math.max(0, (this.virtualWidth - this.bounds.width) / 2);
    this.panY = Math.max(0, (this.virtualHeight - this.bounds.height) / 2);
    this.scheduleViewportUpdate();
  }

  getDraft(pageIndex = this.pageIndex): WhiteboardDraft {
    return {
      id: this.draftId,
      name: this.draftName,
      bounds: { ...this.bounds },
      hostWidth: Math.max(1, this.options.host.clientWidth),
      hostHeight: Math.max(1, this.options.host.scrollHeight),
      virtualWidth: this.virtualWidth,
      virtualHeight: this.virtualHeight,
      panX: this.panX,
      panY: this.panY,
      pageIndex,
      strokes: this.document.layers[0].strokes,
      images: this.document.layers[0].images,
      updatedAt: Date.now()
    };
  }

  createLayer(name: string, pageIndex?: number): AnnotationLayer {
    const hostWidth = Math.max(1, this.options.host.clientWidth);
    const hostHeight = Math.max(1, this.options.host.scrollHeight);
    const bounds = {
      minX: this.bounds.left / hostWidth,
      minY: this.bounds.top / hostHeight,
      maxX: (this.bounds.left + this.bounds.width) / hostWidth,
      maxY: (this.bounds.top + this.bounds.height) / hostHeight,
      pageIndex
    };
    const sourceStrokes = this.document.layers[0].strokes;
    const idMap = new Map(sourceStrokes.map((stroke) => [stroke.id, generateId()]));
    const groupMap = new Map<string, string>();
    sourceStrokes.forEach((stroke) => {
      if (stroke.groupId && !groupMap.has(stroke.groupId)) {
        groupMap.set(stroke.groupId, generateId());
      }
    });
    const strokes = sourceStrokes.map((stroke) => ({
      ...stroke,
      functionPlot: stroke.functionPlot ? JSON.parse(JSON.stringify(stroke.functionPlot)) : undefined,
      id: idMap.get(stroke.id) ?? generateId(),
      pageIndex,
      groupId: stroke.groupId ? groupMap.get(stroke.groupId) : undefined,
      startConnection: stroke.startConnection && idMap.has(stroke.startConnection.strokeId)
        ? { ...stroke.startConnection, strokeId: idMap.get(stroke.startConnection.strokeId) as string }
        : undefined,
      endConnection: stroke.endConnection && idMap.has(stroke.endConnection.strokeId)
        ? { ...stroke.endConnection, strokeId: idMap.get(stroke.endConnection.strokeId) as string }
        : undefined,
      points: stroke.points.map((point) => ({
        ...point,
        x: (this.bounds.left + point.x * this.virtualWidth - this.panX) / hostWidth,
        y: (this.bounds.top + point.y * this.virtualHeight - this.panY) / hostHeight
      }))
    }));
    const images = (this.document.layers[0].images ?? []).map((image) => ({
      ...image,
      pageIndex,
      sourceBounds: {
        minX: (this.bounds.left + image.sourceBounds.minX * this.virtualWidth - this.panX) / hostWidth,
        minY: (this.bounds.top + image.sourceBounds.minY * this.virtualHeight - this.panY) / hostHeight,
        maxX: (this.bounds.left + image.sourceBounds.maxX * this.virtualWidth - this.panX) / hostWidth,
        maxY: (this.bounds.top + image.sourceBounds.maxY * this.virtualHeight - this.panY) / hostHeight,
        pageIndex
      },
      transform: {
        ...image.transform,
        x: (this.bounds.left + image.transform.x * this.virtualWidth - this.panX) / hostWidth,
        y: (this.bounds.top + image.transform.y * this.virtualHeight - this.panY) / hostHeight,
        width: image.transform.width * this.virtualWidth / hostWidth,
        height: image.transform.height * this.virtualHeight / hostHeight
      }
    }));
    return {
      id: generateId(),
      name,
      visible: true,
      opacity: 1,
      strokes,
      images,
      whiteboard: { bounds, background: "#ffffff" }
    };
  }

  async beginImageProcessing(app: App): Promise<void> {
    if (!this.isEditing()) return;
    new Notice(t("在白板可见区域拖动框选需要处理的内容"), 3000);
    const selection = await this.selectRegion();
    if (!selection || selection.width < 8 || selection.height < 8) return;
    const canvas = this.inkCanvas.canvas;
    const canvasRect = canvas.getBoundingClientRect();
    const contentRect = this.content.getBoundingClientRect();
    const ratioX = canvas.width / Math.max(1, canvasRect.width);
    const ratioY = canvas.height / Math.max(1, canvasRect.height);
    const localCanvasLeft = canvasRect.left - contentRect.left;
    const localCanvasTop = canvasRect.top - contentRect.top;
    const sourceX = Math.max(0, Math.round((selection.left - localCanvasLeft) * ratioX));
    const sourceY = Math.max(0, Math.round((selection.top - localCanvasTop) * ratioY));
    const sourceWidth = Math.max(1, Math.min(canvas.width - sourceX, Math.round(selection.width * ratioX)));
    const sourceHeight = Math.max(1, Math.min(canvas.height - sourceY, Math.round(selection.height * ratioY)));
    const region = document.createElement("canvas");
    region.width = sourceWidth;
    region.height = sourceHeight;
    const context = region.getContext("2d");
    if (!context) return;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, sourceWidth, sourceHeight);
    context.drawImage(canvas, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
    const sourcePng = await new Promise<ArrayBuffer>((resolve, reject) => {
      region.toBlob((blob) => blob ? void blob.arrayBuffer().then(resolve, reject) : reject(new Error("Unable to encode whiteboard region")), "image/png");
    });
    const result = await new ImageProcessingEditor(app, region).openForResult();
    if (!result) return;
    const imageId = generateId();
    const [sourceAssetPath, assetPath] = await Promise.all([
      writeImageAsset(app, imageId, "source", sourcePng),
      writeImageAsset(app, imageId, "result", result.png)
    ]);
    const sourceBounds = {
      minX: (this.panX + selection.left) / this.virtualWidth,
      minY: (this.panY + selection.top) / this.virtualHeight,
      maxX: (this.panX + selection.left + selection.width) / this.virtualWidth,
      maxY: (this.panY + selection.top + selection.height) / this.virtualHeight,
      pageIndex: this.pageIndex
    };
    const normalizedWidth = sourceBounds.maxX - sourceBounds.minX;
    const displayHeight = normalizedWidth * this.virtualWidth / Math.max(1, result.width / result.height) / this.virtualHeight;
    const image: AnnotationImage = {
      id: imageId,
      sourceAssetPath,
      assetPath,
      pageIndex: this.pageIndex,
      sourceBounds,
      pixelWidth: result.width,
      pixelHeight: result.height,
      transform: {
        x: sourceBounds.minX,
        y: (sourceBounds.minY + sourceBounds.maxY - displayHeight) / 2,
        width: normalizedWidth,
        height: displayHeight,
        rotation: 0,
        flipX: false,
        flipY: false
      },
      mask: { enabled: result.maskEnabled, color: result.maskColor },
      operations: result.operations
    };
    this.inkCanvas.recordHistory();
    const layer = getActiveLayer(this.document);
    layer.images = [...(layer.images ?? []), image];
    this.inkCanvas.render();
    this.options.onChange?.(this.getDraft());
    new Notice(t("已生成白板派生图片；原内容仍保留在下方"), 4000);
  }

  private selectRegion(): Promise<{ left: number; top: number; width: number; height: number } | null> {
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "hand-note-image-region-overlay";
      const box = document.createElement("div");
      box.className = "hand-note-image-region-box";
      overlay.append(box);
      this.content.append(overlay);
      let pointerId: number | null = null;
      let startX = 0;
      let startY = 0;
      let result: { left: number; top: number; width: number; height: number } | null = null;
      const finish = (value: typeof result) => {
        overlay.remove();
        resolve(value);
      };
      const local = (event: PointerEvent) => {
        const rect = this.content.getBoundingClientRect();
        return { x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)), y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)) };
      };
      overlay.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        pointerId = event.pointerId;
        const point = local(event);
        startX = point.x;
        startY = point.y;
        overlay.setPointerCapture(event.pointerId);
      });
      overlay.addEventListener("pointermove", (event) => {
        if (event.pointerId !== pointerId) return;
        const point = local(event);
        result = { left: Math.min(startX, point.x), top: Math.min(startY, point.y), width: Math.abs(point.x - startX), height: Math.abs(point.y - startY) };
        box.style.left = `${result.left}px`;
        box.style.top = `${result.top}px`;
        box.style.width = `${result.width}px`;
        box.style.height = `${result.height}px`;
      });
      overlay.addEventListener("pointerup", (event) => {
        if (event.pointerId === pointerId) finish(result);
      });
      overlay.addEventListener("pointercancel", () => finish(null));
    });
  }

  private createControls(): HTMLDivElement {
    const controls = document.createElement("div");
    controls.className = "hand-note-whiteboard-controls";

    const moveButton = this.createControlButton("grip-horizontal", t("移动临时白板"));
    moveButton.classList.add("hand-note-whiteboard-move");
    moveButton.addEventListener("pointerdown", (event) =>
      this.beginManipulation(event, "move")
    );
    const resetButton = this.createControlButton("locate-fixed", t("回到白板中心"));
    resetButton.addEventListener("click", () => this.resetPan());
    const saveButton = this.createControlButton("save", t("保存为白板图层"));
    saveButton.addEventListener("click", () => {
      const draft = this.getDraft();
      this.options.onSave?.(this.createLayer(draft.name, draft.pageIndex), draft);
    });
    const deleteButton = this.createControlButton("trash-2", t("删除临时白板"));
    deleteButton.addEventListener("click", this.options.onDelete);
    controls.append(moveButton, resetButton, saveButton, deleteButton);
    return controls;
  }

  private createControlButton(icon: string, label: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "clickable-icon hand-note-tool";
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
    setIcon(button, icon);
    return button;
  }

  private createHandles(): void {
    const handles: ResizeHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
    for (const handle of handles) {
      const element = document.createElement("button");
      element.type = "button";
      element.className = `hand-note-whiteboard-handle is-${handle}`;
      element.setAttribute("aria-label", t("调整白板 {0}", handle));
      element.addEventListener("pointerdown", (event) =>
        this.beginManipulation(event, handle)
      );
      this.element.append(element);
    }
  }

  private beginManipulation(
    event: PointerEvent,
    handle: ResizeHandle | "move"
  ): void {
    event.preventDefault();
    event.stopPropagation();
    this.options.onActivate();
    const captureTarget =
      event.currentTarget instanceof Element ? event.currentTarget : null;
    try {
      captureTarget?.setPointerCapture(event.pointerId);
    } catch {
      // Window listeners still complete the manipulation when capture is unavailable.
    }
    this.manipulation = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startBounds: { ...this.bounds },
      handle,
      captureTarget
    };
    window.addEventListener("pointermove", this.handleManipulationMove, {
      passive: false
    });
    window.addEventListener("pointerup", this.handleManipulationEnd);
    window.addEventListener("pointercancel", this.handleManipulationEnd);
  }

  private handleManipulationMove = (event: PointerEvent): void => {
    const state = this.manipulation;
    if (!state || state.pointerId !== event.pointerId) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    const next = { ...state.startBounds };
    if (state.handle === "move") {
      next.left += dx;
      next.top += dy;
    } else {
      if (state.handle.includes("w")) {
        next.left += dx;
        next.width -= dx;
      }
      if (state.handle.includes("e")) {
        next.width += dx;
      }
      if (state.handle.includes("n")) {
        next.top += dy;
        next.height -= dy;
      }
      if (state.handle.includes("s")) {
        next.height += dy;
      }
    }
    this.bounds = this.clampBounds(next);
    this.applyBounds();
  };

  private handleManipulationEnd = (event: PointerEvent): void => {
    if (!this.manipulation || this.manipulation.pointerId !== event.pointerId) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const captureTarget = this.manipulation.captureTarget;
    try {
      if (captureTarget?.hasPointerCapture(event.pointerId)) {
        captureTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // The pointer may already have been released by the platform.
    }
    this.manipulation = null;
    window.removeEventListener("pointermove", this.handleManipulationMove);
    window.removeEventListener("pointerup", this.handleManipulationEnd);
    window.removeEventListener("pointercancel", this.handleManipulationEnd);
    this.scheduleViewportUpdate();
    this.options.onChange?.(this.getDraft());
  };

  private panBy(deltaX: number, deltaY: number): void {
    const visibleWidth = Math.max(1, this.content.clientWidth || this.bounds.width);
    const visibleHeight = Math.max(1, this.content.clientHeight || this.bounds.height);
    this.panX = Math.max(
      0,
      Math.min(this.virtualWidth - visibleWidth, this.panX + deltaX)
    );
    this.panY = Math.max(
      0,
      Math.min(this.virtualHeight - visibleHeight, this.panY + deltaY)
    );
    this.scheduleViewportUpdate();
  }

  private scheduleViewportUpdate(): void {
    if (this.viewportFrame !== null) {
      return;
    }
    this.viewportFrame = window.requestAnimationFrame(() => {
      this.viewportFrame = null;
      this.updateViewport();
    });
  }

  private updateViewport(): void {
    const width = Math.max(1, this.content.clientWidth || this.bounds.width);
    const height = Math.max(1, this.content.clientHeight || this.bounds.height);
    this.panX = Math.max(0, Math.min(this.virtualWidth - width, this.panX));
    this.panY = Math.max(0, Math.min(this.virtualHeight - height, this.panY));
    this.innerSurface.style.transform = `translate(${-this.panX}px, ${-this.panY}px)`;
    const viewport: InkCanvasViewport = {
      documentWidth: this.virtualWidth,
      documentHeight: this.virtualHeight,
      offsetX: this.panX,
      offsetY: this.panY,
      width,
      height
    };
    this.inkCanvas.setViewport(viewport);
    this.options.onChange?.(this.getDraft());
  }

  private applyBounds(): void {
    this.element.style.left = `${this.bounds.left}px`;
    this.element.style.top = `${this.bounds.top}px`;
    this.element.style.width = `${this.bounds.width}px`;
    this.element.style.height = `${this.bounds.height}px`;
  }

  private clampBounds(bounds: WhiteboardBounds): WhiteboardBounds {
    const hostWidth = Math.max(320, this.options.host.clientWidth);
    const hostHeight = Math.max(240, this.options.host.scrollHeight);
    const minWidth = Math.min(240, hostWidth);
    const minHeight = Math.min(180, hostHeight);
    const width = Math.max(minWidth, Math.min(hostWidth, bounds.width));
    const height = Math.max(minHeight, Math.min(hostHeight, bounds.height));
    return {
      left: Math.max(0, Math.min(hostWidth - width, bounds.left)),
      top: Math.max(0, Math.min(hostHeight - height, bounds.top)),
      width,
      height
    };
  }
}
