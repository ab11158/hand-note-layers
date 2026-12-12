import { t } from "../i18n";
import { setIcon } from "obsidian";
import { FunctionCurve, FunctionKind, ShapeKind, ShapeLineStyle } from "../model/annotation";
import { FUNCTION_PRESETS, SOLID_SHAPES, validateFunction } from "../model/geometry";
import { setControlTooltip } from "./ui";

export interface FunctionPlotChoice { id:string;label:string;curves?:Array<{id:string;label:string}>;activeCurveId?:string }
interface GeometryMenuOptions {
  kind: ShapeKind;
  style: ShapeLineStyle;
  color: string;
  onKind: (kind: ShapeKind) => void;
  onStyle: (style: ShapeLineStyle) => void;
  onColor: (color: string) => void;
  getTargets: () => FunctionPlotChoice[];
  onSelectCurve?: (plotId:string,curveId:string) => void;
  onFunction: (curve: FunctionCurve, targetId?: string) => boolean;
}

const PLANAR:Array<[ShapeKind,string,string]>=[
  ["point",t("点"),"dot"],["line",t("线 / 折线"),"minus"],["triangle",t("三角形"),"triangle"],
  ["rectangle",t("矩形"),"square"],["parallelogram",t("平行四边形"),"panel-top"],
  ["diamond",t("菱形"),"diamond"],["trapezoid",t("梯形"),"trapezoid"],
  ["pentagon",t("五边形"),"pentagon"],["hexagon",t("六边形"),"hexagon"],
  ["circle",t("圆"),"circle"],["ellipse",t("椭圆"),"circle-dot"],["free-curve",t("自由曲线"),"spline"]
];

export class GeometryMenu {
  readonly element=document.createElement("div");
  private readonly styles=new Map<ShapeLineStyle,HTMLButtonElement>();
  private readonly target=document.createElement("select");
  private readonly curveTarget=document.createElement("select");
  private readonly status=document.createElement("div");
  private readonly picker=document.createElement("input");
  private readonly kindSelect=document.createElement("select");
  private readonly paramFields=document.createElement("div");
  private readonly formula=document.createElement("div");
  private params:Record<string,number>={...FUNCTION_PRESETS.quadratic.params};
  private functionKind:FunctionKind="quadratic";
  private mode:"new"|"append"="new";
  private style:ShapeLineStyle;

  constructor(private readonly options:GeometryMenuOptions) {
    this.style=options.style;
    this.element.className="hand-note-eraser-menu hand-note-geometry-menu";
    const tabs=document.createElement("div"); tabs.className="hand-note-geometry-tabs"; tabs.setAttribute("role","tablist");
    const planes=document.createElement("div"),solids=document.createElement("div"),functions=document.createElement("div");
    const pages=[planes,solids,functions];
    pages.forEach(page=>page.className="hand-note-geometry-page");
    [t("平面图"),t("立体图"),t("函数")].forEach((name,index)=>{
      const button=this.button(name,["shapes","box","chart-spline"][index],()=>{
        pages.forEach((page,i)=>page.hidden=i!==index);
        Array.from(tabs.children).forEach((tab,i)=>tab.setAttribute("aria-selected",String(i===index)));
        this.refreshTargets();
      });
      button.setAttribute("role","tab"); button.setAttribute("aria-selected",String(index===0)); tabs.append(button);
    });
    solids.hidden=functions.hidden=true;
    const grid=document.createElement("div"); grid.className="hand-note-geometry-grid";
    PLANAR.forEach(([kind,label,icon])=>grid.append(this.shapeButton(kind,label,icon)));
    planes.append(this.heading(t("形状")),grid);
    const bend=document.createElement("div"); bend.className="hand-note-geometry-row";
    bend.append(this.shapeButton("line",t("直线 / 折线"),"minus"),this.shapeButton("curve",t("节点曲线"),"spline"),this.shapeButton("free-curve",t("自由曲线"),"pencil-line"));
    planes.append(this.heading(t("直曲")),bend);
    const solidGrid=document.createElement("div"); solidGrid.className="hand-note-geometry-grid";
    SOLID_SHAPES.forEach(({kind,label,icon})=>solidGrid.append(this.shapeButton(kind,label,icon)));
    solids.append(this.heading(t("形状")),solidGrid);
    this.buildFunctions(functions);
    const styleRow=document.createElement("div"); styleRow.className="hand-note-geometry-row";
    ([ ["solid",t("实线")],["dotted",t("点线")],["dashed",t("虚线")] ] as Array<[ShapeLineStyle,string]>).forEach(([style,label])=>{
      const button=this.button(label,"",()=>{this.setStyle(style);options.onStyle(style);});
      const sample=document.createElement("span"); sample.className="hand-note-line-style-sample"; sample.dataset.lineStyle=style;
      button.prepend(sample); styleRow.append(button); this.styles.set(style,button);
    });
    const colors=document.createElement("div"); colors.className="hand-note-geometry-row hand-note-geometry-colors";
    for(const color of ["#1f2937","#dc2626","#2563eb","#16a34a","#7c3aed"]) {
      const swatch=this.button(t("线条颜色 {0}", color),"",()=>{this.picker.value=color;options.onColor(color);});
      swatch.textContent="";swatch.style.backgroundColor=color;swatch.className="hand-note-geometry-swatch";colors.append(swatch);
    }
    this.picker.type="color";this.picker.value=options.color;this.picker.setAttribute("aria-label",t("图形与新函数颜色"));
    this.picker.addEventListener("input",()=>options.onColor(this.picker.value));colors.append(this.picker);
    this.element.append(tabs,...pages,this.heading(t("虚实")),styleRow,this.heading(t("颜色")),colors);
    this.setKind(options.kind);this.setStyle(options.style);
  }

  setKind(kind:ShapeKind):void {this.element.querySelectorAll<HTMLElement>("[data-shape-kind]").forEach(button=>button.classList.toggle("is-active",button.dataset.shapeKind===kind));}
  setStyle(style:ShapeLineStyle):void {this.style=style;this.styles.forEach((button,key)=>button.classList.toggle("is-active",key===style));}
  refreshTargets():void {
    const selected=this.target.value;this.target.replaceChildren();
    const targets=this.options.getTargets();
    for(const item of targets){const option=document.createElement("option");option.value=item.id;option.textContent=item.label;this.target.append(option);}
    if(targets.some(t=>t.id===selected)) this.target.value=selected;
    this.target.disabled=this.mode!=="append";
    this.refreshCurveTarget();
  }

  private refreshCurveTarget():void {
    const plot=this.options.getTargets().find(p=>p.id===this.target.value);
    this.curveTarget.replaceChildren();this.curveTarget.hidden=this.mode!=="append";
    for(const curve of plot?.curves??[]) {
      const option=document.createElement("option");option.value=curve.id;option.textContent=t("控制点：{0}", curve.label);this.curveTarget.append(option);
    }
    this.curveTarget.value=plot?.activeCurveId ?? plot?.curves?.[plot.curves.length-1]?.id ?? "";
  }

  private buildFunctions(page:HTMLElement):void {
    const modeRow=document.createElement("div");modeRow.className="hand-note-geometry-row";
    const modes:Array<["new"|"append",string]>=[["new",t("新增坐标图")],["append",t("添加到原图")]];
    modes.forEach(([mode,label])=>{
      const button=this.button(label,mode==="new"?"square-plus":"list-plus",()=>{
        this.mode=mode;Array.from(modeRow.children).forEach((child,i)=>child.classList.toggle("is-active",modes[i][0]===mode));this.refreshTargets();
      });button.classList.toggle("is-active",mode===this.mode);modeRow.append(button);
    });
    for(const [kind,preset] of Object.entries(FUNCTION_PRESETS)) {const option=document.createElement("option");option.value=kind;option.textContent=t(preset.label);this.kindSelect.append(option);}
    this.kindSelect.value=this.functionKind;this.kindSelect.setAttribute("aria-label",t("函数类型"));
    this.kindSelect.addEventListener("change",()=>{this.functionKind=this.kindSelect.value as FunctionKind;this.params={...FUNCTION_PRESETS[this.functionKind].params};this.renderParameters();});
    this.target.setAttribute("aria-label",t("目标坐标图"));
    this.target.addEventListener("change",()=>{this.refreshCurveTarget();if(this.curveTarget.value)this.options.onSelectCurve?.(this.target.value,this.curveTarget.value);});
    this.curveTarget.setAttribute("aria-label",t("调整已有函数"));
    this.curveTarget.addEventListener("change",()=>this.options.onSelectCurve?.(this.target.value,this.curveTarget.value));
    this.paramFields.className="hand-note-function-params";this.formula.className="hand-note-function-formula";
    this.status.className="hand-note-function-status";this.status.setAttribute("role","status");
    const add=this.button(t("添加函数"),"plus",()=>{
      const curve:FunctionCurve={id:"",kind:this.functionKind,params:{...this.params},color:this.picker.value,lineStyle:this.style};
      if(!validateFunction(curve)){this.status.textContent=t("参数无效：底数须大于 0 且不等于 1；频率 0.05–20；幂次为非零整数（±12 内）。");return;}
      if(this.mode==="append" && !this.target.value){this.status.textContent=t("当前页面没有可添加的坐标图");return;}
      if(this.options.onFunction(curve,this.mode==="append"?this.target.value:undefined)) {
        this.status.textContent="";this.element.dispatchEvent(new CustomEvent("function-inserted"));this.refreshTargets();
      }
    });
    page.append(modeRow,this.kindSelect,this.target,this.curveTarget,this.formula,this.paramFields,add,this.status);this.renderParameters();
  }

  private renderParameters():void {
    this.formula.textContent=FUNCTION_PRESETS[this.functionKind].formula;this.paramFields.replaceChildren();this.status.textContent="";
    for(const [key,value] of Object.entries(this.params)) {
      const label=document.createElement("label");label.textContent=key;
      const input=document.createElement("input");input.type="number";input.step=key==="n"?"1":"0.1";input.value=String(value);input.setAttribute("aria-label",t("函数参数 {0}", key));
      input.addEventListener("input",()=>{this.params[key]=input.value===""?NaN:Number(input.value);});label.append(input);this.paramFields.append(label);
    }
  }

  private heading(text:string):HTMLElement {const label=document.createElement("div");label.className="hand-note-geometry-heading";label.textContent=text;return label;}
  private shapeButton(kind:ShapeKind,label:string,icon:string):HTMLButtonElement {
    const button=this.button(label,icon,()=>{this.setKind(kind);this.options.onKind(kind);});button.dataset.shapeKind=kind;return button;
  }
  private button(label:string,icon:string,action:()=>void):HTMLButtonElement {
    label=t(label);
    const button=document.createElement("button");button.type="button";if(icon)setIcon(button,icon);
    const text=document.createElement("span");text.textContent=label;button.append(text);setControlTooltip(button,label);
    button.addEventListener("click",event=>{event.stopPropagation();action();});return button;
  }
}
