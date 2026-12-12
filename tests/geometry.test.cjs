const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
let stub = `export function getLanguage() { return 'zh'; }
export class Notice { constructor(message) { window.notices ||= []; window.notices.push(message); } }
export const Platform = { isMobile: false, isIosApp: false };
export function setIcon(element, name) { element.dataset.icon = name; }
export function normalizePath(path) { return path.replace(/\\\\/g, '/'); }
export class TFile {};
export class App {};`;
const plugin = {
  name: "obsidian-test-double",
  setup(build) {
    build.onResolve({filter:/^obsidian$/}, () => ({path:"obsidian",namespace:"test-double"}));
    build.onLoad({filter:/.*/,namespace:"test-double"},()=>({contents:stub,loader:"js"}));
    build.onLoad({filter:/annotation-export\.ts$/},args=>({contents:fs.readFileSync(args.path,"utf8")+"\nexport { strokeSvg, drawCanvasStroke };",loader:"ts"}));
  }
};

async function main() {
  const geometryBuild = await esbuild.build({entryPoints:[path.join(root,"src/model/geometry.ts")],bundle:true,format:"cjs",platform:"node",write:false});
  const m={exports:{}};new Function("module","exports",geometryBuild.outputFiles[0].text)(m,m.exports);
  const g=m.exports;
  const point=(x,y)=>({x,y,pressure:0.5});
  const plot=kind=>({id:"plot",tool:"shape",shape:"function",size:2,color:"#2563eb",points:[point(.1,.1),point(.9,.1),point(.9,.9),point(.1,.9)],functionPlot:{range:{xmin:-8,xmax:8,ymin:-5,ymax:5},curves:[{id:kind,kind,params:{...g.FUNCTION_PRESETS[kind].params},color:"#2563eb",lineStyle:"solid"}]}});
  for(const kind of Object.keys(g.FUNCTION_PRESETS)) {
    const s=plot(kind),c=s.functionPlot.curves[0];
    assert(g.validateFunction(c),kind);
    assert(g.geometryPaths(s).some(p=>p.color===c.color && p.points.length>2),`${kind} renders`);
    for(const handle of g.functionHandles(s)) {
      const index=g.functionHandles(s).findIndex(h=>h.role===handle.role);
      const before=JSON.stringify(c.params),q=g.plotCoordinates(s,g.functionHandles(s)[index].point);
      const dest=handle.role==="period"?g.plotPoint(s,q.x+.3,q.y):g.plotPoint(s,q.x+.2,q.y+.4);
      assert(g.dragFunctionHandle(s,index,dest),`${kind} ${handle.role}`);
      assert.notEqual(JSON.stringify(c.params),before,`${kind} ${handle.role} changes parameters`);
      assert(g.validateFunction(c));
    }
    s.functionPlot.activeCurveId=c.id;
    const saved=g.readFunctionPlot(JSON.parse(JSON.stringify(s.functionPlot)));
    assert.deepEqual(saved,s.functionPlot,`${kind} round-trip`);
    assert.notEqual(saved.curves[0].params,s.functionPlot.curves[0].params);
  }
  const reciprocal=plot("reciprocal");
  const curvePaths=g.geometryPaths(reciprocal).filter(p=>p.color==="#2563eb");
  assert.equal(curvePaths.length,2,"reciprocal has two separate branches");
  for(const p of curvePaths) {const xs=p.points.map(p=>g.plotCoordinates(reciprocal,p).x);assert(Math.min(...xs)>0 || Math.max(...xs)<0,"no pole bridge");}
  for(const kind of ["logarithm","radical"]) {
    const s=plot(kind);
    for(const path of g.geometryPaths(s).filter(p=>p.color==="#2563eb")) for(const p of path.points) assert(g.plotCoordinates(s,p).x>=-1e-8);
  }
  const tangent=plot("tangent");
  for(const path of g.geometryPaths(tangent).filter(p=>p.color==="#2563eb")) {
    const buckets=path.points.map(p=>Math.floor((g.plotCoordinates(tangent,p).x+Math.PI/2)/Math.PI));
    assert(buckets.every(b=>b===buckets[0]),"tangent pole gaps");
  }
  assert(!g.readFunctionPlot({range:{xmin:0,xmax:0,ymin:0,ymax:1},curves:[]}));
  assert(!g.validateFunction({...plot("logarithm").functionPlot.curves[0],params:{b:1,h:0,k:0}}));
  for(const {kind} of g.SOLID_SHAPES) {
    const s={tool:"shape",shape:kind,points:g.solidPoints(kind,point(.1,.1),point(.8,.8))};
    assert(g.geometryPaths(s).every(p=>p.points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))),kind);
    const before=JSON.stringify(g.geometryPaths(s));s.points[0]=point(.2,.2);
    assert.notEqual(JSON.stringify(g.geometryPaths(s)),before,`${kind} vertex edit`);
  }
  const closed=g.smoothPoints([point(0,0),point(1,0),point(1,1)],true);
  assert.deepEqual(closed[0],closed[closed.length-1]);
  console.log("PASS: 12 functions, semantic handles, domains, poles, persistence, 8 solids, smooth closure");

  if(!process.argv.includes("--browser")) return;
  const lucide=require("lucide").icons,icons={};
  for(const file of ["annotation-toolbar.ts","geometry-menu.ts","selection-overlay.ts"]) {
    const source=fs.readFileSync(path.join(root,"src/view",file),"utf8");
    for(const match of source.matchAll(/"([a-z][a-z0-9-]+)"/g)) {
      const name=match[1],key=name.split("-").map(s=>s[0].toUpperCase()+s.slice(1)).join("");
      if(lucide[key]) icons[name]=lucide[key];
    }
  }
  stub=stub.replace('element.dataset.icon = name;',`element.dataset.icon = name;const nodes=(${JSON.stringify(icons)})[name];if(!nodes)return;const ns='http://www.w3.org/2000/svg';const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','2');for(const [tag,attrs] of nodes){const node=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);svg.append(node);}element.replaceChildren(svg);`);
  const { chromium }=require("playwright");
  const result=await esbuild.build({stdin:{contents:`import * as geometry from './src/model/geometry';
import {InkCanvas} from './src/view/ink-canvas'; import {AnnotationToolbar} from './src/view/annotation-toolbar';
import {loadAnnotation,saveAnnotation} from './src/storage/annotation-store';
import {strokeSvg,drawCanvasStroke} from './src/export/annotation-export';
window.api={...geometry,InkCanvas,AnnotationToolbar,loadAnnotation,saveAnnotation,strokeSvg,drawCanvasStroke};`,resolveDir:root,loader:"ts"},bundle:true,format:"iife",platform:"browser",target:"es2020",write:false,plugins:[plugin]});
  const browser=await chromium.launch({executablePath:process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",headless:true});
  const page=await browser.newPage({viewport:{width:1024,height:820}});
  const errors=[];page.on("pageerror",e=>errors.push(String(e)));
  await page.setContent(`<style>:root{--background-primary:#fff;--background-secondary:#f5f5f5;--text-normal:#222;--text-muted:#666;--interactive-accent:#2563eb;--text-on-accent:#fff;--background-modifier-border:#bbb;--font-ui-small:12px;--text-error:#b91c1c;}*{box-sizing:border-box}body{margin:0;background:#f0f1f3;font:14px Arial}button,input,select{font:inherit}button{border:1px solid #ccc;background:#fff;color:#222;display:inline-flex;align-items:center;justify-content:center}button svg{width:16px;height:16px}.hand-note-view{height:100vh;display:flex;flex-direction:column}.test-surface{position:relative;flex:1;min-height:0;background:white}.hand-note-toolbar{position:relative;flex-shrink:0}</style><div class="hand-note-view"><div class="test-surface"></div></div>`);
  await page.addStyleTag({content:fs.readFileSync(path.join(root,"styles.css"),"utf8")});
  await page.addScriptTag({content:result.outputFiles[0].text});
  await page.evaluate(()=>{
    HTMLElement.prototype.setCssStyles=function(styles){Object.assign(this.style,styles);};
    window.doc={schemaVersion:2,sourcePath:"fixture.md",activeLayerId:"layer1",updatedAt:0,layers:[{id:"layer1",name:"图层1",visible:true,opacity:1,strokes:[]}]};
    window.tool="shape";window.kind="triangle";window.shapeColor="#1f2937";window.lineStyle="solid";window.pans=0;
    window.ink=new api.InkCanvas({getDocument:()=>doc,getTool:()=>tool,getColor:()=>"#dc2626",getShapeColor:()=>shapeColor,getSize:()=>2,getEraserSize:()=>20,getEraserMode:()=>"stroke",getShapeKind:()=>kind,getShapeLineStyle:()=>lineStyle,getPressureEnabled:()=>true,onFingerPan:()=>pans++,onRequestTool:t=>{tool=t;ink.updateInputMode();},onDocumentChange:d=>{window.doc=d;ink.render();}});
    const surface=document.querySelector(".test-surface");surface.append(ink.canvas,ink.liveCanvas);ink.render();
    window.toolbar=new api.AnnotationToolbar({initialTool:tool,initialColor:"#dc2626",initialShapeKind:kind,initialShapeLineStyle:"solid",initialShapeStartArrow:"none",initialShapeEndArrow:"none",initialShapeFillEnabled:false,initialPressureEnabled:true,initialPencilShortcutEnabled:true,initialEraserMode:"stroke",initialSelectionMode:"free",getSize:()=>2,onToolChange:t=>{tool=t;ink.updateInputMode();toolbar.setTool(t);},onColorChange:()=>{},onSizeChange:()=>{},onPressureChange:()=>{},onPencilShortcutChange:()=>{},onEraserModeChange:()=>{},onSelectionModeChange:()=>{},onShapeKindChange:k=>kind=k,onShapeLineStyleChange:s=>lineStyle=s,onShapeArrowChange:()=>{},onShapeFillChange:()=>{},onShapeColorChange:c=>shapeColor=c,getFunctionPlots:()=>ink.getFunctionPlots(),onFunctionInsert:(c,t)=>ink.insertFunction(c,t),onPaste:()=>ink.pasteClipboardAtViewportCenter(),onWhiteboard:()=>{},onUndo:()=>ink.undo(),onRedo:()=>ink.redo(),onClear:()=>{},onSave:()=>{},onLayers:()=>{}});
    document.querySelector(".hand-note-view").append(toolbar.element);ink.render();
    window.pen=(type,x,y,id=7,target=ink.canvas)=>target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:"pen",pointerId:id,isPrimary:true,buttons:type==="pointerup"?0:1,pressure:type==="pointerup"?0:.5,clientX:x,clientY:y}));
    window.draw=(points)=>{pen("pointerdown",...points[0]);for(const p of points.slice(1))pen("pointermove",...p);pen("pointerup",...points.at(-1));};
  });
  await page.evaluate(()=>draw([[160,160],[380,360]]));
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes[0].shape),"triangle");
  assert.equal(await page.locator(".hand-note-shape-anchor.is-visible").count(),3);
  await page.evaluate(()=>{const h=document.querySelector(".hand-note-shape-anchor");const r=h.getBoundingClientRect();pen("pointerdown",r.x+14,r.y+14,9,h);pen("pointermove",220,180,9,window);pen("pointerup",220,180,9,window);});
  const edited=await page.evaluate(()=>doc.layers[0].strokes[0].points[0].x);
  await page.evaluate(()=>ink.undo());assert.notEqual(await page.evaluate(()=>doc.layers[0].strokes[0].points[0].x),edited);
  await page.evaluate(()=>ink.redo());assert.equal(await page.evaluate(()=>doc.layers[0].strokes[0].points[0].x),edited);
  await page.evaluate(()=>draw([[850,90],[851,91]]));
  assert.equal(await page.locator(".hand-note-shape-anchor.is-visible").count(),0,"blank deselect");
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.length),1,"deselect does not draw a dot");
  await page.evaluate(()=>{ink.insertFunction({id:"",kind:"quadratic",params:{a:.5,h:0,k:-1},color:"#2563eb",lineStyle:"solid"});window.plotId=doc.layers[0].strokes.at(-1).id;});
  assert.equal(await page.locator(".is-function-parameter").count(),2);
  const beforeParam=await page.evaluate(()=>doc.layers[0].strokes.at(-1).functionPlot.curves[0].params.a);
  await page.evaluate(()=>{const h=document.querySelectorAll(".is-function-parameter")[1],r=h.getBoundingClientRect();pen("pointerdown",r.x+14,r.y+14,10,h);pen("pointermove",r.x+14,r.y-15,10,window);pen("pointerup",r.x+14,r.y-15,10,window);});
  assert.notEqual(await page.evaluate(()=>doc.layers[0].strokes.at(-1).functionPlot.curves[0].params.a),beforeParam,"actual canvas parameter drag");
  await page.evaluate(()=>ink.undo());assert.equal(await page.evaluate(()=>doc.layers[0].strokes.at(-1).functionPlot.curves[0].params.a),beforeParam);
  await page.evaluate(()=>ink.redo());
  await page.evaluate(()=>ink.insertFunction({id:"",kind:"sine",params:{a:1,w:1,h:0,k:0},color:"#dc2626",lineStyle:"dashed"},plotId));
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.at(-1).functionPlot.curves.length),2,"append shares existing axes");
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.length),2);
  await page.evaluate(()=>{const plot=doc.layers[0].strokes.at(-1);ink.selectFunctionCurve(plot.id,plot.functionPlot.curves[0].id);});
  assert.equal(await page.locator(".is-function-parameter").count(),2,"select which curve owns the controls");
  await page.evaluate(async()=>{
    window.saved={};const app={vault:{adapter:{exists:async()=>true,write:async(p,s)=>saved[p]=s,read:async p=>saved[p]}}};
    await api.saveAnnotation(app,{path:"fixture.md"},doc);window.reloaded=await api.loadAnnotation(app,{path:"fixture.md"});
  });
  assert.deepEqual(await page.evaluate(()=>reloaded.layers[0].strokes.at(-1).functionPlot),await page.evaluate(()=>doc.layers[0].strokes.at(-1).functionPlot),"real storage round-trip");
  const exportCheck=await page.evaluate(()=>{
    const s=doc.layers[0].strokes.at(-1),svg=api.strokeSvg([s],1);const c=document.createElement("canvas");c.width=1000;c.height=700;api.drawCanvasStroke(c.getContext("2d"),s,1000,700,1);
    return {svg:svg.includes("#dc2626")&&svg.includes("stroke-dasharray"),pixels:c.getContext("2d").getImageData(0,0,1000,700).data.some((v,i)=>i%4===3&&v>0)};
  });assert(exportCheck.svg && exportCheck.pixels,"SVG and PDF raster renderer");
  await page.evaluate(()=>{ink.copySelection();ink.pasteClipboardAtViewportCenter();});
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.at(-1).functionPlot.curves.length),2,"clipboard preserves formulas");
  await page.evaluate(()=>{const s=doc.layers[0].strokes.at(-1);s.functionPlot.curves[0].params.a=7;});
  assert.notEqual(await page.evaluate(()=>doc.layers[0].strokes.find(s=>s.id===plotId).functionPlot.curves[0].params.a),7,"clipboard deep copy");
  const crossNote=await page.evaluate(()=>{
    let target={schemaVersion:2,sourcePath:"other.pdf",activeLayerId:"other",updatedAt:0,layers:[{id:"other",name:"图层1",visible:true,opacity:1,strokes:[]}]};
    const other=new api.InkCanvas({getDocument:()=>target,getTool:()=>"shape",getColor:()=>"#000000",getSize:()=>2,getEraserSize:()=>20,getEraserMode:()=>"stroke",getPressureEnabled:()=>true,pageIndex:2,onDocumentChange:d=>target=d});
    const host=document.createElement("div");host.style.cssText="position:fixed;width:600px;height:500px;left:0;top:0";document.body.append(host);host.append(other.canvas,other.liveCanvas);other.render();other.pasteClipboardAtViewportCenter();
    const result={page:target.layers[0].strokes[0].pageIndex,curves:target.layers[0].strokes[0].functionPlot.curves.length};other.destroy();host.remove();return result;
  });assert.deepEqual(crossNote,{page:2,curves:2},"cross-note PDF page paste");
  await page.evaluate(()=>{tool="shape";kind="rectangle";ink.cancelSelection();});
  await page.waitForTimeout(650);
  const cdp=await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:80,y:80,id:21}]});
  await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:100,y:120,id:21}]});
  await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.length),3,"finger never creates a shape");
  assert(await page.evaluate(()=>pans>0),"finger pans");
  await page.evaluate(()=>{doc.layers[0].strokes=[];ink.cancelSelection();ink.render();tool="shape";kind="line";pen("pointerdown",120,120);pen("pointermove",340,120);});
  await page.waitForTimeout(3100);
  assert.equal(await page.locator(".hand-note-shape-dwell-anchor.is-visible").count(),1,"3-second dwell marker");
  await page.evaluate(()=>{pen("pointermove",340,300);pen("pointerup",340,300);});
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes[0].points.length),3,"polyline corner retained");
  await page.evaluate(()=>{api.InkCanvas.SHAPE_DWELL_MS=25;ink.cancelSelection();kind="line";pen("pointerdown",450,120);pen("pointermove",600,120);});
  await page.waitForTimeout(40);
  await page.evaluate(()=>{pen("pointermove",700,137);pen("pointerup",700,137);});
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.at(-1).points.length),2,"under 15 degrees discards candidate");
  await page.evaluate(()=>{ink.cancelSelection();kind="curve";pen("pointerdown",120,400);pen("pointermove",240,450);});
  await page.waitForTimeout(40);
  await page.evaluate(()=>pen("pointermove",360,400));await page.waitForTimeout(40);
  await page.evaluate(()=>{pen("pointermove",480,450);pen("pointerup",480,450);});
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.at(-1).shape),"smooth-path");
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.at(-1).points.length),4,"smooth path keeps multiple dwell nodes");
  await page.evaluate(()=>{ink.cancelSelection();kind="line";pen("pointerdown",120,520);pen("pointermove",260,520);});
  await page.waitForTimeout(40);await page.evaluate(()=>pen("pointermove",260,650));await page.waitForTimeout(40);
  await page.evaluate(()=>{pen("pointermove",125,525);pen("pointerup",125,525);});
  assert(await page.evaluate(()=>doc.layers[0].strokes.at(-1).closed),"endpoints close current path");
  await page.evaluate(()=>{ink.cancelSelection();kind="circle";draw([[600,400],[700,400],[700,500],[600,500],[600,400]]);});
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.at(-1).shape),"circle","closed sketch generates circular template from trace bounds");
  const round=await page.evaluate(()=>{const s=doc.layers[0].strokes.at(-1),r=ink.canvas.getBoundingClientRect();return {x:Math.abs(s.points[1].x-s.points[3].x)*r.width,y:Math.abs(s.points[2].y-s.points[0].y)*r.height};});
  assert(Math.abs(round.x-round.y)<.01,"circle remains round in screen pixels");
  await page.evaluate(()=>{ink.cancelSelection();kind="free-curve";draw([[600,570],[640,540],[680,600],[720,570]]);});
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.at(-1).shape),"free-curve","free curves do not require dwell");
  await page.evaluate(()=>{ink.cancelSelection();tool="pen";ink.updateInputMode();draw([[500,150],[510,160],[520,165],[530,180]]);});
  assert.equal(await page.evaluate(()=>doc.layers[0].strokes.at(-1).tool),"pen","Pencil writing still works");
  assert((await page.evaluate(()=>doc.layers[0].strokes.at(-1).points.length))>=4,"ink points retained");
  await page.evaluate(()=>{tool="shape";ink.updateInputMode();ink.insertFunction({id:"",kind:"quadratic",params:{a:.5,h:0,k:-1},color:"#2563eb",lineStyle:"solid"});});
  const artifactDir=path.join(root,"work","geometry-checks");fs.mkdirSync(artifactDir,{recursive:true});
  for(const [width,height] of [[1024,820],[768,1024],[360,740]]) {
    await page.setViewportSize({width,height});await page.evaluate(()=>{ink.render();toolbar.element.scrollLeft=150;});
    await page.locator('button[aria-label^="图形："]').click();
    await page.locator('.hand-note-geometry-tabs button').nth(2).click();
    const bounds=await page.locator('.hand-note-geometry-menu').boundingBox();
    assert(bounds.x>=0 && bounds.y>=0 && bounds.x+bounds.width<=width+1 && bounds.y+bounds.height<=height+1,`menu fits ${width}`);
    const overflows=await page.locator('.hand-note-geometry-menu button').evaluateAll(buttons=>buttons.filter(b=>b.scrollWidth>b.clientWidth+2).map(b=>b.textContent));
    assert.deepEqual(overflows,[],`button labels fit ${width}`);
    await page.screenshot({path:path.join(artifactDir,`functions-${width}.png`)});
    await page.locator('button[aria-label^="图形："]').click();
  }
  const canvasPixels=await page.evaluate(()=>ink.canvas.getContext('2d').getImageData(0,0,ink.canvas.width,ink.canvas.height).data.filter((v,i)=>i%4===3&&v>0).length);
  assert(canvasPixels>300,"canvas is nonblank");assert.deepEqual(errors,[]);
  await page.evaluate(()=>{toolbar.destroy();ink.destroy();});
  await browser.close();
  console.log("PASS: actual editor handles, undo/redo, append/new, storage, clipboard, export, touch pan, 3s/15deg dwell, multi-node curves, closure, round sketch, Pencil, responsive screenshots");
}
main().catch(error=>{console.error(error);process.exit(1);});
