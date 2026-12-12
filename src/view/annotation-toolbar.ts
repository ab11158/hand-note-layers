import { t } from "../i18n";
import { setIcon } from "obsidian";
import {
  AnnotationTool,
  EraserMode,
  ShapeArrowHead,
  SelectionMode,
  ShapeKind,
  ShapeLineStyle
} from "../model/annotation";
import { FunctionCurve } from "../model/annotation";
import { SOLID_SHAPES } from "../model/geometry";
import { GeometryMenu, FunctionPlotChoice } from "./geometry-menu";
import {
  createIconButton,
  createLabeledSlider,
  createToolbar,
  setControlTooltip
} from "./ui";

export type AnnotationSaveStatus = "saved" | "saving" | "error";

export interface AnnotationToolbarOptions {
  initialTool: AnnotationTool;
  initialColor: string;
  initialPressureEnabled: boolean;
  initialPencilShortcutEnabled: boolean;
  initialEraserMode: EraserMode;
  initialSelectionMode: SelectionMode;
  initialShapeKind: ShapeKind;
  initialShapeColor?: string;
  initialShapeLineStyle: ShapeLineStyle;
  initialShapeStartArrow: ShapeArrowHead;
  initialShapeEndArrow: ShapeArrowHead;
  initialShapeFillEnabled: boolean;
  getSize: (tool: AnnotationTool) => number;
  onToolChange: (tool: AnnotationTool) => void;
  onColorChange: (color: string) => void;
  onSizeChange: (tool: AnnotationTool, size: number) => void;
  onPressureChange: (enabled: boolean) => void;
  onPencilShortcutChange: (enabled: boolean) => void;
  onEraserModeChange: (mode: EraserMode) => void;
  onSelectionModeChange: (mode: SelectionMode) => void;
  onShapeKindChange: (kind: ShapeKind) => void;
  onShapeLineStyleChange: (style: ShapeLineStyle) => void;
  onShapeArrowChange: (position: "start" | "end", arrow: ShapeArrowHead) => void;
  onShapeFillChange: (enabled: boolean) => void;
  onShapeColorChange?: (color: string) => void;
  getFunctionPlots?: () => FunctionPlotChoice[];
  onSelectFunctionCurve?: (plotId:string,curveId:string) => void;
  onFunctionInsert?: (curve: FunctionCurve, targetId?: string) => boolean;
  onPaste: () => void;
  onWhiteboard: () => void;
  onImageProcess?: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onSave: () => void;
  onExport?: (mode: "document" | "layers") => void;
  exportPrimaryLabel?: string;
  onLayers: () => void;
  leadingControls?: HTMLElement[];
  navigationControls?: HTMLElement[];
}

const TOOL_CONFIG: Array<{
  tool: AnnotationTool;
  icon: string;
  label: string;
}> = [
  { tool: "pen", icon: "pen-tool", label: t("钢笔") },
  { tool: "pencil", icon: "pencil", label: t("铅笔") },
  { tool: "highlighter", icon: "highlighter", label: t("荧光笔") },
  { tool: "eraser", icon: "eraser", label: t("橡皮擦") },
  { tool: "select", icon: "lasso-select", label: t("套索选择") }
];

const DEFAULT_COLOR_SLOTS = ["#dc2626", "#2563eb", "#16a34a", "#1f2937"];
const COLOR_PALETTE = [
  "#111827",
  "#64748b",
  "#dc2626",
  "#ea580c",
  "#ca8a04",
  "#16a34a",
  "#0891b2",
  "#2563eb",
  "#7c3aed",
  "#db2777",
  "#ffffff",
  "#000000"
];
const COLOR_STORAGE_KEY = "hand-note-layers-color-slots";

export class AnnotationToolbar {
  readonly element: HTMLDivElement;
  private readonly options: AnnotationToolbarOptions;
  private readonly toolButtons = new Map<AnnotationTool, HTMLButtonElement>();
  private readonly colorButtons: HTMLButtonElement[] = [];
  private readonly colorSlots: string[];
  private readonly colorMenu: HTMLDivElement;
  private activeColorSlot = 0;
  private readonly sizeControl;
  private readonly sizeMenu: HTMLDivElement;
  private readonly sizeButton: HTMLButtonElement;
  private readonly pressureButton: HTMLButtonElement;
  private readonly pencilShortcutButton: HTMLButtonElement;
  private readonly eraserMenu: HTMLDivElement;
  private readonly eraserModeButtons = new Map<EraserMode, HTMLButtonElement>();
  private readonly selectionMenu: HTMLDivElement;
  private readonly selectionModeButtons = new Map<SelectionMode, HTMLButtonElement>();
  private readonly shapeMenu: HTMLDivElement;
  private readonly geometryMenu: GeometryMenu;
  private readonly commonShapeMenu: HTMLDivElement;
  private readonly shapeKindButtons = new Map<ShapeKind, HTMLButtonElement>();
  private readonly shapeLineStyleButtons = new Map<ShapeLineStyle, HTMLButtonElement>();
  private readonly floatingMenuHomes = new Map<HTMLElement, HTMLElement>();
  private activeFloatingMenu: { menu: HTMLElement; anchor: HTMLElement } | null = null;
  private readonly pasteButton: HTMLButtonElement;
  private currentShapeKind: ShapeKind;
  private currentShapeLineStyle: ShapeLineStyle;
  private currentShapeStartArrow: ShapeArrowHead;
  private currentShapeEndArrow: ShapeArrowHead;
  private shapeFillEnabled: boolean;
  private readonly whiteboardButton: HTMLButtonElement;
  private readonly saveButton: HTMLButtonElement;
  private readonly saveStatus: HTMLSpanElement;
  private readonly overflowButton: HTMLButtonElement;
  private readonly toolbarResizeObserver: ResizeObserver | null;
  private currentTool: AnnotationTool;

  constructor(options: AnnotationToolbarOptions) {
    this.options = options;
    this.currentTool = options.initialTool;
    this.currentShapeKind = options.initialShapeKind;
    this.currentShapeLineStyle = options.initialShapeLineStyle;
    this.currentShapeStartArrow = options.initialShapeStartArrow;
    this.currentShapeEndArrow = options.initialShapeEndArrow;
    this.shapeFillEnabled = options.initialShapeFillEnabled;
    this.element = createToolbar();
    this.colorSlots = this.loadColorSlots();
    const initialSlot = this.colorSlots.findIndex(
      (color) => color.toLowerCase() === options.initialColor.toLowerCase()
    );
    this.activeColorSlot = initialSlot >= 0 ? initialSlot : 0;
    this.colorMenu = document.createElement("div");
    this.colorMenu.className = "hand-note-eraser-menu hand-note-color-menu";
    this.selectionMenu = document.createElement("div");
    this.selectionMenu.className = "hand-note-eraser-menu";
    this.selectionMenu.append(
      this.createSelectionModeButton("all", t("全选"), "scan"),
      this.createSelectionModeButton("rectangle", t("框选"), "box-select"),
      this.createSelectionModeButton("free", t("自由套索"), "lasso-select")
    );
    this.geometryMenu = new GeometryMenu({
      kind: this.currentShapeKind, style: this.currentShapeLineStyle, color: options.initialShapeColor ?? options.initialColor,
      onKind: kind => { options.onShapeKindChange(kind); this.setShapeKind(kind); options.onToolChange("shape"); },
      onStyle: style => { options.onShapeLineStyleChange(style); this.setShapeLineStyle(style); },
      onColor: color => options.onShapeColorChange?.(color),
      getTargets: () => options.getFunctionPlots?.() ?? [],
      onSelectCurve: (plot,curve) => options.onSelectFunctionCurve?.(plot,curve),
      onFunction: (curve,target) => {
        options.onToolChange("shape");
        return options.onFunctionInsert?.(curve,target) ?? false;
      }
    });
    this.shapeMenu = this.geometryMenu.element;
    this.shapeMenu.addEventListener("function-inserted", () => this.closeFloatingMenu(this.shapeMenu));
    this.commonShapeMenu = document.createElement("div");
    this.commonShapeMenu.className = "hand-note-eraser-menu hand-note-common-shape-menu";
    this.commonShapeMenu.append(
      this.createShapeKindButton("triangle", t("三角形"), "triangle", this.commonShapeMenu),
      this.createShapeKindButton("right-triangle", t("直角三角形"), "triangle-right", this.commonShapeMenu),
      this.createShapeKindButton("diamond", t("菱形"), "diamond", this.commonShapeMenu),
      this.createShapeKindButton("parallelogram", t("平行四边形"), "panel-top", this.commonShapeMenu),
      this.createShapeKindButton("trapezoid", t("梯形"), "trapezoid", this.commonShapeMenu),
      this.createShapeKindButton("pentagon", t("五边形"), "pentagon", this.commonShapeMenu),
      this.createShapeKindButton("hexagon", t("六边形"), "hexagon", this.commonShapeMenu),
      this.createShapeKindButton("star", t("五角星"), "star", this.commonShapeMenu)
    );

    const toolGroup = this.createGroup();
    for (const config of TOOL_CONFIG) {
      const button = createIconButton(config.icon, config.label);
      button.addEventListener("click", () => {
        if (config.tool === "eraser" && this.currentTool === "eraser") {
          this.toggleFloatingMenu(this.eraserMenu, button);
          return;
        }
        if (config.tool === "select" && this.currentTool === "select") {
          this.toggleFloatingMenu(this.selectionMenu, button);
          return;
        }
        this.closeAllFloatingMenus();
        options.onToolChange(config.tool);
      });
      this.toolButtons.set(config.tool, button);
      if (config.tool === "eraser") {
        const wrapper = document.createElement("div");
        wrapper.className = "hand-note-tool-menu-wrap";
        this.eraserMenu = document.createElement("div");
        this.eraserMenu.className = "hand-note-eraser-menu";
        this.eraserMenu.append(
          this.createEraserModeButton("partial", t("局部擦除"), "eraser"),
          this.createEraserModeButton("stroke", t("整笔擦除"), "delete")
        );
        wrapper.append(button, this.eraserMenu);
        toolGroup.append(wrapper);
      } else if (config.tool === "select") {
        const wrapper = document.createElement("div");
        wrapper.className = "hand-note-tool-menu-wrap";
        wrapper.append(button, this.selectionMenu);
        toolGroup.append(wrapper);
      } else {
        toolGroup.append(button);
      }
    }
    this.pasteButton = createIconButton("clipboard-paste", t("粘贴到当前图层"));
    this.pasteButton.addEventListener("click", options.onPaste);
    toolGroup.append(this.pasteButton);
    this.whiteboardButton = createIconButton("presentation", t("临时白板"));
    this.whiteboardButton.addEventListener("click", options.onWhiteboard);
    toolGroup.append(this.whiteboardButton);

    const historyGroup = this.createGroup();
    const undoButton = createIconButton("undo-2", t("撤回上一步操作"));
    undoButton.addEventListener("click", options.onUndo);
    const redoButton = createIconButton("redo-2", t("重做"));
    redoButton.addEventListener("click", options.onRedo);
    const clearButton = createIconButton("trash-2", t("清除当前图层"));
    clearButton.addEventListener("click", options.onClear);
    historyGroup.append(undoButton, redoButton, clearButton);

    const colorGroup = this.createGroup("hand-note-color-group");
    this.colorSlots.forEach((color, index) => {
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = "hand-note-color-swatch";
      swatch.style.setProperty("--hand-note-swatch", color);
      swatch.style.backgroundColor = color;
      setControlTooltip(swatch, t("颜色位 {0}", index + 1));
      let longPressTimer: number | null = null;
      let longPressed = false;
      let startX = 0;
      let startY = 0;
      const cancelLongPress = () => {
        if (longPressTimer !== null) {
          window.clearTimeout(longPressTimer);
          longPressTimer = null;
        }
      };
      swatch.addEventListener("pointerdown", (event) => {
        longPressed = false;
        startX = event.clientX;
        startY = event.clientY;
        cancelLongPress();
        longPressTimer = window.setTimeout(() => {
          longPressTimer = null;
          longPressed = true;
          this.activeColorSlot = index;
          this.setColor(this.colorSlots[index]);
          this.toggleFloatingMenu(this.colorMenu, swatch);
        }, 480);
      });
      swatch.addEventListener("pointermove", (event) => {
        if (Math.hypot(event.clientX - startX, event.clientY - startY) > 8) {
          cancelLongPress();
        }
      });
      swatch.addEventListener("pointerup", cancelLongPress);
      swatch.addEventListener("pointercancel", cancelLongPress);
      swatch.addEventListener("contextmenu", (event) => event.preventDefault());
      swatch.addEventListener("click", (event) => {
        if (longPressed) {
          longPressed = false;
          event.preventDefault();
          return;
        }
        this.activeColorSlot = index;
        options.onColorChange(this.colorSlots[index]);
        this.setColor(this.colorSlots[index]);
      });
      this.colorButtons.push(swatch);
      colorGroup.append(swatch);
    });
    this.buildColorMenu();
    colorGroup.append(this.colorMenu);

    this.sizeControl = createLabeledSlider(
      t("粗细"),
      1,
      48,
      1,
      options.getSize(options.initialTool),
      (value) => options.onSizeChange(this.currentTool, value)
    );
    this.sizeButton = createIconButton("sliders-horizontal", t("调整粗细或字号"));
    this.sizeMenu = document.createElement("div");
    this.sizeMenu.className = "hand-note-eraser-menu hand-note-size-menu";
    this.sizeMenu.append(this.sizeControl.element);
    this.sizeButton.addEventListener("click", () =>
      this.toggleFloatingMenu(this.sizeMenu, this.sizeButton)
    );
    const sizeWrapper = document.createElement("div");
    sizeWrapper.className = "hand-note-tool-menu-wrap";
    sizeWrapper.append(this.sizeButton, this.sizeMenu);

    const objectGroup = this.createGroup();
    const textButton = createIconButton("type", t("文本框"));
    textButton.addEventListener("click", () => options.onToolChange("text"));
    this.toolButtons.set("text", textButton);
    const shapeButton = createIconButton("shapes", t("图形"));
    shapeButton.addEventListener("click", () => {
      this.geometryMenu.refreshTargets();
      if (this.currentTool !== "shape") {
        options.onToolChange("shape");
      }
      this.toggleFloatingMenu(this.shapeMenu, shapeButton);
    });
    this.toolButtons.set("shape", shapeButton);
    const shapeWrapper = document.createElement("div");
    shapeWrapper.className = "hand-note-tool-menu-wrap";
    shapeWrapper.append(shapeButton, this.shapeMenu);
    const commonShapeButton = createIconButton("blocks", t("常见图形"));
    commonShapeButton.addEventListener("click", () => {
      if (this.currentTool !== "shape") {
        options.onToolChange("shape");
      }
      this.toggleFloatingMenu(this.commonShapeMenu, commonShapeButton);
    });
    const commonShapeWrapper = document.createElement("div");
    commonShapeWrapper.className = "hand-note-tool-menu-wrap";
    commonShapeWrapper.append(commonShapeButton, this.commonShapeMenu);
    objectGroup.append(textButton, shapeWrapper, commonShapeWrapper);
    if (options.onImageProcess) {
      const imageButton = createIconButton("scan-search", t("图片处理"));
      imageButton.addEventListener("click", () => {
        this.closeAllFloatingMenus();
        options.onImageProcess?.();
      });
      objectGroup.append(imageButton);
    }

    this.pressureButton = createIconButton("gauge", t("压感笔宽"));
    this.pressureButton.addEventListener("click", () => {
      options.onPressureChange(!this.pressureButton.classList.contains("is-active"));
    });
    this.pencilShortcutButton = createIconButton(
      "repeat-2",
      t("触控笔快捷键切换钢笔与橡皮擦")
    );
    this.pencilShortcutButton.addEventListener("click", () => {
      options.onPencilShortcutChange(
        !this.pencilShortcutButton.classList.contains("is-active")
      );
    });
    const documentGroup = this.createGroup();
    this.saveButton = createIconButton("save", t("立即保存批注"));
    this.saveButton.addEventListener("click", options.onSave);
    this.saveStatus = document.createElement("span");
    this.saveStatus.className = "hand-note-save-status";
    const layerButton = createIconButton("layers", t("笔记图层"));
    layerButton.addEventListener("click", options.onLayers);
    documentGroup.append(this.saveButton, this.saveStatus);
    if (options.onExport) {
      const exportButton = createIconButton("download", t("导出"));
      const exportMenu = document.createElement("div");
      exportMenu.className = "hand-note-eraser-menu hand-note-export-menu";
      exportMenu.append(
        this.createExportButton("file-down", options.exportPrimaryLabel ?? t("导出当前文件"), () =>
          options.onExport?.("document")
        ),
        this.createExportButton("package", t("所有图层 ZIP"), () =>
          options.onExport?.("layers")
        )
      );
      exportButton.addEventListener("click", () =>
        this.toggleFloatingMenu(exportMenu, exportButton)
      );
      const exportWrapper = document.createElement("div");
      exportWrapper.className = "hand-note-tool-menu-wrap";
      exportWrapper.append(exportButton, exportMenu);
      documentGroup.append(exportWrapper);
    }
    documentGroup.append(layerButton);

    if (options.leadingControls?.length) {
      const leadingGroup = this.createGroup();
      leadingGroup.classList.add("hand-note-toolbar-leading");
      leadingGroup.append(...options.leadingControls);
      this.element.append(leadingGroup, this.createDivider());
    }
    this.element.append(
      toolGroup,
      this.createDivider(),
      colorGroup,
      sizeWrapper,
      this.createDivider(),
      objectGroup,
      this.createDivider(),
      historyGroup
    );
    if (options.navigationControls?.length) {
      const navigationGroup = this.createGroup();
      navigationGroup.append(...options.navigationControls);
      this.element.append(this.createDivider(), navigationGroup);
    }
    this.element.append(this.createDivider(), documentGroup);
    this.overflowButton = createIconButton("chevron-right", t("显示右侧工具"));
    this.overflowButton.classList.add("hand-note-toolbar-overflow");
    this.overflowButton.addEventListener("click", () => {
      this.element.scrollBy({
        left: Math.max(180, this.element.clientWidth * 0.65),
        behavior: "smooth"
      });
    });
    this.element.append(this.overflowButton);

    this.setTool(options.initialTool);
    this.setColor(options.initialColor);
    this.setPressureEnabled(options.initialPressureEnabled);
    this.setPencilShortcutEnabled(options.initialPencilShortcutEnabled);
    this.setEraserMode(options.initialEraserMode);
    this.setSelectionMode(options.initialSelectionMode);
    this.setShapeKind(options.initialShapeKind);
    this.setShapeLineStyle(options.initialShapeLineStyle);
    this.setShapeArrow("start", options.initialShapeStartArrow);
    this.setShapeArrow("end", options.initialShapeEndArrow);
    this.setShapeFillEnabled(options.initialShapeFillEnabled);
    this.setPasteEnabled(false);
    this.setSaveStatus("saved");
    this.element.addEventListener("scroll", this.positionActiveFloatingMenu, {
      passive: true
    });
    this.element.addEventListener("scroll", this.updateOverflowButton, {
      passive: true
    });
    this.toolbarResizeObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(this.updateOverflowButton);
    this.toolbarResizeObserver?.observe(this.element);
    window.requestAnimationFrame(this.updateOverflowButton);
    window.addEventListener("resize", this.positionActiveFloatingMenu);
    window.visualViewport?.addEventListener("resize", this.positionActiveFloatingMenu);
    window.visualViewport?.addEventListener("scroll", this.positionActiveFloatingMenu);
    document.addEventListener("pointerdown", this.handleDocumentPointerDown, true);
  }

  destroy(): void {
    this.closeAllFloatingMenus();
    this.element.removeEventListener("scroll", this.positionActiveFloatingMenu);
    this.element.removeEventListener("scroll", this.updateOverflowButton);
    this.toolbarResizeObserver?.disconnect();
    window.removeEventListener("resize", this.positionActiveFloatingMenu);
    window.visualViewport?.removeEventListener("resize", this.positionActiveFloatingMenu);
    window.visualViewport?.removeEventListener("scroll", this.positionActiveFloatingMenu);
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown, true);
  }

  setTool(tool: AnnotationTool): void {
    this.currentTool = tool;
    if (tool !== "eraser") {
      this.closeFloatingMenu(this.eraserMenu);
    }
    if (tool !== "select") {
      this.closeFloatingMenu(this.selectionMenu);
    }
    if (tool !== "shape") {
      this.closeFloatingMenu(this.shapeMenu);
      this.closeFloatingMenu(this.commonShapeMenu);
    }
    for (const [candidate, button] of this.toolButtons) {
      button.classList.toggle("is-active", candidate === tool);
      button.setAttribute("aria-pressed", String(candidate === tool));
    }

    const isHand = tool === "hand";
    const isSelection = tool === "select";
    const isEraser = tool === "eraser";
    const isHighlighter = tool === "highlighter";
    const isText = tool === "text";
    const isShape = tool === "shape";
    this.sizeControl.setDisabled(isHand || isSelection);
    this.sizeButton.disabled = isHand || isSelection;
    if (this.sizeButton.disabled) {
      this.closeFloatingMenu(this.sizeMenu);
    }
    this.sizeControl.setLabel(isEraser ? t("橡皮") : isText ? t("字号") : t("粗细"));
    this.sizeControl.setRange(
      isEraser ? 8 : isText ? 12 : 1,
      isEraser ? 80 : isText ? 72 : isHighlighter || isShape ? 48 : 48,
      1
    );
    this.sizeControl.setValue(this.options.getSize(tool));
  }

  setColor(color: string): void {
    const matchingSlot = this.colorSlots.findIndex(
      (candidate) => candidate.toLowerCase() === color.toLowerCase()
    );
    if (matchingSlot >= 0) {
      this.activeColorSlot = matchingSlot;
    }
    this.colorButtons.forEach((button, index) => {
      button.classList.toggle("is-active", index === this.activeColorSlot);
    });
  }

  setPressureEnabled(enabled: boolean): void {
    this.setToggle(this.pressureButton, enabled);
  }

  setPencilShortcutEnabled(enabled: boolean): void {
    this.setToggle(this.pencilShortcutButton, enabled);
  }

  setEraserMode(mode: EraserMode): void {
    for (const [candidate, button] of this.eraserModeButtons) {
      button.classList.toggle("is-active", candidate === mode);
      button.setAttribute("aria-pressed", String(candidate === mode));
    }
    const eraserButton = this.toolButtons.get("eraser");
    eraserButton?.setAttribute(
      "aria-label",
      mode === "partial" ? t("橡皮擦：局部擦除") : t("橡皮擦：整笔擦除")
    );
  }

  setSelectionMode(mode: SelectionMode): void {
    for (const [candidate, button] of this.selectionModeButtons) {
      button.classList.toggle("is-active", candidate === mode);
      button.setAttribute("aria-pressed", String(candidate === mode));
    }
  }

  setShapeKind(kind: ShapeKind): void {
    this.geometryMenu.setKind(kind);
    this.currentShapeKind = kind;
    for (const [candidate, button] of this.shapeKindButtons) {
      button.classList.toggle("is-active", candidate === kind);
      button.setAttribute("aria-pressed", String(candidate === kind));
    }
    const shapeButton = this.toolButtons.get("shape");
    if (shapeButton) {
      setIcon(shapeButton, this.shapeKindIcon(kind));
      setControlTooltip(shapeButton, t("图形：{0}", this.shapeKindLabel(kind)));
    }
  }

  setShapeLineStyle(style: ShapeLineStyle): void {
    this.geometryMenu.setStyle(style);
    this.currentShapeLineStyle = style;
    for (const [candidate, button] of this.shapeLineStyleButtons) {
      button.classList.toggle("is-active", candidate === style);
      button.setAttribute("aria-pressed", String(candidate === style));
    }
  }

  setShapeArrow(position: "start" | "end", arrow: ShapeArrowHead): void {
    if (position === "start") {
      this.currentShapeStartArrow = arrow;
    } else {
      this.currentShapeEndArrow = arrow;
    }
  }

  setShapeFillEnabled(enabled: boolean): void {
    this.shapeFillEnabled = enabled;
  }

  setPasteEnabled(enabled: boolean): void {
    this.pasteButton.disabled = !enabled;
  }

  setWhiteboardActive(active: boolean): void {
    this.setToggle(this.whiteboardButton, active);
  }

  setSaveStatus(status: AnnotationSaveStatus): void {
    const labels: Record<AnnotationSaveStatus, string> = {
      saved: t("已保存"),
      saving: t("保存中"),
      error: t("保存失败")
    };
    this.saveStatus.textContent = labels[status];
    this.saveStatus.dataset.status = status;
    setIcon(this.saveButton, status === "error" ? "circle-alert" : "save");
  }

  private createGroup(extraClass?: string): HTMLDivElement {
    const group = document.createElement("div");
    group.className = "hand-note-toolbar-group";
    if (extraClass) {
      group.classList.add(extraClass);
    }
    return group;
  }

  private createDivider(): HTMLSpanElement {
    const divider = document.createElement("span");
    divider.className = "hand-note-toolbar-divider";
    divider.setAttribute("aria-hidden", "true");
    return divider;
  }

  private createMenuHeading(label: string): HTMLSpanElement {
    const heading = document.createElement("span");
    heading.className = "hand-note-menu-heading";
    heading.textContent = label;
    return heading;
  }

  private createEraserModeButton(
    mode: EraserMode,
    label: string,
    icon: string
  ): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hand-note-eraser-option";
    setIcon(button, icon);
    setControlTooltip(button, label);
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      this.options.onEraserModeChange(mode);
      this.setEraserMode(mode);
      this.closeFloatingMenu(this.eraserMenu);
    });
    this.eraserModeButtons.set(mode, button);
    return button;
  }

  private createSelectionModeButton(
    mode: SelectionMode,
    label: string,
    icon: string
  ): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hand-note-eraser-option";
    setIcon(button, icon);
    setControlTooltip(button, label);
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      this.options.onSelectionModeChange(mode);
      this.setSelectionMode(mode);
      this.closeFloatingMenu(this.selectionMenu);
    });
    this.selectionModeButtons.set(mode, button);
    return button;
  }

  private createShapeKindButton(
    kind: ShapeKind,
    label: string,
    icon: string,
    menuToClose: HTMLElement = this.shapeMenu
  ): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hand-note-eraser-option";
    setIcon(button, icon);
    setControlTooltip(button, label);
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      this.options.onShapeKindChange(kind);
      this.setShapeKind(kind);
      this.options.onToolChange("shape");
      this.closeFloatingMenu(menuToClose);
    });
    this.shapeKindButtons.set(kind, button);
    return button;
  }

  private createShapeLineStyleButton(
    style: ShapeLineStyle,
    label: string
  ): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hand-note-eraser-option";
    setControlTooltip(button, label);
    const sample = document.createElement("span");
    sample.className = "hand-note-line-style-sample";
    sample.dataset.lineStyle = style;
    sample.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.textContent = label;
    button.append(sample, text);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      this.options.onShapeLineStyleChange(style);
      this.setShapeLineStyle(style);
      this.options.onToolChange("shape");
      this.closeFloatingMenu(this.shapeMenu);
    });
    this.shapeLineStyleButtons.set(style, button);
    return button;
  }

  private createExportButton(
    icon: string,
    label: string,
    onClick: () => void
  ): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "hand-note-eraser-option";
    setIcon(button, icon);
    setControlTooltip(button, label);
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick();
      const menu = button.closest<HTMLElement>(".hand-note-export-menu");
      if (menu) {
        this.closeFloatingMenu(menu);
      }
    });
    return button;
  }

  private shapeKindLabel(kind: ShapeKind): string {
    const solid = SOLID_SHAPES.find(s => s.kind === kind);
    if (solid) return t(solid.label);
    if (kind === "function") return t("函数");
    if (kind === "free-curve") return t("自由曲线");
    if (kind === "smooth-path") return t("节点曲线");
    if (kind === "point") return t("点");
    return {
      line: t("直线与折线"),
      polyline: t("折线"),
      rectangle: t("矩形"),
      ellipse: t("椭圆"),
      circle: t("圆"),
      curve: t("光滑曲线"),
      triangle: t("三角形"),
      "right-triangle": t("直角三角形"),
      diamond: t("菱形"),
      parallelogram: t("平行四边形"),
      trapezoid: t("梯形"),
      pentagon: t("五边形"),
      hexagon: t("六边形"),
      star: t("五角星"),
      "connector-straight": t("直线连接器"),
      "connector-elbow": t("直角连接器"),
      "connector-curve": t("曲线连接器")
    }[kind];
  }

  private shapeKindIcon(kind: ShapeKind): string {
    const solid = SOLID_SHAPES.find(s => s.kind === kind);
    if (solid) return solid.icon;
    if (kind === "function") return "chart-spline";
    if (kind === "free-curve" || kind === "smooth-path") return "spline";
    if (kind === "point") return "dot";
    return {
      line: "minus",
      polyline: "route",
      rectangle: "square",
      ellipse: "circle",
      circle: "circle-dot",
      curve: "activity",
      triangle: "triangle",
      "right-triangle": "triangle-right",
      diamond: "diamond",
      parallelogram: "panel-top",
      trapezoid: "trapezoid",
      pentagon: "pentagon",
      hexagon: "hexagon",
      star: "star",
      "connector-straight": "arrow-right",
      "connector-elbow": "corner-down-right",
      "connector-curve": "git-branch"
    }[kind];
  }

  private buildColorMenu(): void {
    for (const color of COLOR_PALETTE) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hand-note-palette-swatch";
      button.style.setProperty("--hand-note-swatch", color);
      button.style.backgroundColor = color;
      setControlTooltip(button, t("选择颜色 {0}", color));
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        this.updateActiveColorSlot(color);
      });
      this.colorMenu.append(button);
    }
    const picker = document.createElement("input");
    picker.type = "color";
    picker.className = "hand-note-color-picker";
    picker.setAttribute("aria-label", t("拾色器"));
    picker.addEventListener("input", () => this.updateActiveColorSlot(picker.value));
    this.colorMenu.append(picker);
  }

  private updateActiveColorSlot(color: string): void {
    this.colorSlots[this.activeColorSlot] = color;
    const button = this.colorButtons[this.activeColorSlot];
    button?.style.setProperty("--hand-note-swatch", color);
    if (button) {
      button.style.backgroundColor = color;
    }
    try {
      window.localStorage.setItem(COLOR_STORAGE_KEY, JSON.stringify(this.colorSlots));
    } catch {
      // Color slots still work for the current session when storage is unavailable.
    }
    this.options.onColorChange(color);
    this.setColor(color);
    this.closeFloatingMenu(this.colorMenu);
  }

  private loadColorSlots(): string[] {
    try {
      const value = JSON.parse(window.localStorage.getItem(COLOR_STORAGE_KEY) ?? "null");
      if (
        Array.isArray(value) &&
        value.length === 4 &&
        value.every((color) => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color))
      ) {
        return value;
      }
    } catch {
      // Fall back to the standard four colors.
    }
    return DEFAULT_COLOR_SLOTS.slice();
  }

  private setToggle(button: HTMLButtonElement, enabled: boolean): void {
    button.classList.toggle("is-active", enabled);
    button.setAttribute("aria-pressed", String(enabled));
  }

  private toggleFloatingMenu(menu: HTMLElement, anchor: HTMLElement): void {
    const opening = !menu.classList.contains("is-open");
    this.closeAllFloatingMenus();
    if (!opening) {
      return;
    }
    const home = menu.parentElement;
    if (home && !this.floatingMenuHomes.has(menu)) {
      this.floatingMenuHomes.set(menu, home);
    }
    document.body.append(menu);
    menu.classList.add("is-open");
    this.activeFloatingMenu = { menu, anchor };
    this.positionFloatingMenu(menu, anchor);
    window.requestAnimationFrame(() => {
      if (this.activeFloatingMenu?.menu === menu) {
        this.positionFloatingMenu(menu, anchor);
      }
    });
  }

  private positionFloatingMenu(menu: HTMLElement, anchor: HTMLElement): void {
    if (!menu.classList.contains("is-open") || !anchor.isConnected) {
      return;
    }
    const anchorRect = anchor.getBoundingClientRect();
    const visualViewport = window.visualViewport;
    const viewportLeft = visualViewport?.offsetLeft ?? 0;
    const viewportTop = visualViewport?.offsetTop ?? 0;
    const viewportWidth = visualViewport?.width ?? window.innerWidth;
    const viewportHeight = visualViewport?.height ?? window.innerHeight;
    const viewRect = this.element.closest<HTMLElement>(".hand-note-view")
      ?.getBoundingClientRect();
    const boundaryLeft = Math.max(viewportLeft, viewRect?.left ?? viewportLeft) + 8;
    const boundaryTop = Math.max(viewportTop, viewRect?.top ?? viewportTop) + 8;
    const boundaryRight = Math.min(
      viewportLeft + viewportWidth,
      viewRect?.right ?? viewportLeft + viewportWidth
    ) - 8;
    const boundaryBottom = Math.min(
      viewportTop + viewportHeight,
      viewRect?.bottom ?? viewportTop + viewportHeight
    ) - 8;
    const availableWidth = Math.max(160, boundaryRight - boundaryLeft);
    menu.style.maxWidth = `${availableWidth}px`;
    menu.style.maxHeight = `${Math.max(80, boundaryBottom - boundaryTop)}px`;
    menu.classList.toggle("is-compact", availableWidth < 280);
    const menuRect = menu.getBoundingClientRect();
    const left = Math.max(
      boundaryLeft,
      Math.min(
        boundaryRight - menuRect.width,
        anchorRect.left + anchorRect.width / 2 - menuRect.width / 2
      )
    );
    const above = anchorRect.top - menuRect.height - 6;
    const top = Math.max(
      boundaryTop,
      Math.min(boundaryBottom - menuRect.height, above)
    );
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  private readonly positionActiveFloatingMenu = (): void => {
    const active = this.activeFloatingMenu;
    if (active) {
      this.positionFloatingMenu(active.menu, active.anchor);
    }
  };

  private readonly updateOverflowButton = (): void => {
    const contentWidth = this.element.scrollWidth - this.overflowButton.offsetWidth;
    const hasOverflow = contentWidth > this.element.clientWidth + 4;
    const atEnd = this.element.scrollLeft + this.element.clientWidth >= this.element.scrollWidth - 4;
    this.overflowButton.classList.toggle("is-hidden", !hasOverflow || atEnd);
  };

  private readonly handleDocumentPointerDown = (event: PointerEvent): void => {
    const active = this.activeFloatingMenu;
    const target = event.target;
    if (!active || !(target instanceof Node)) {
      return;
    }
    if (active.menu.contains(target) || active.anchor.contains(target)) {
      return;
    }
    this.closeAllFloatingMenus();
  };

  private closeAllFloatingMenus(): void {
    for (const menu of this.floatingMenuHomes.keys()) {
      this.closeFloatingMenu(menu);
    }
  }

  private closeFloatingMenu(menu: HTMLElement): void {
    menu.classList.remove("is-open");
    menu.classList.remove("is-compact");
    menu.style.removeProperty("left");
    menu.style.removeProperty("top");
    menu.style.removeProperty("max-width");
    menu.style.removeProperty("max-height");
    if (this.activeFloatingMenu?.menu === menu) {
      this.activeFloatingMenu = null;
    }
    const home = this.floatingMenuHomes.get(menu);
    if (home?.isConnected && menu.parentElement !== home) {
      home.append(menu);
    }
  }
}
