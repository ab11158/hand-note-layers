const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");
const { PDFDocument, rgb } = require("pdf-lib");
const root = path.resolve(__dirname,"..");

async function main() {
  const built = await esbuild.build({entryPoints:[path.join(root,"src/model/note-pages.ts")],bundle:true,write:false,format:"cjs",platform:"node"});
  const m={exports:{}};new Function("module","exports",built.outputFiles[0].text)(m,m.exports);
  const model=m.exports, doc={layers:[]};
  const a=model.insertBlankPage(doc,2,1,600,800);
  const b=model.insertBlankPage(doc,2,a.pageIndex,600,800);
  const c=model.insertBlankPage(doc,2,1,600,800);
  assert.deepEqual(model.notePageOrder(doc,2),[1,c.pageIndex,a.pageIndex,b.pageIndex,2]);
  assert.equal(model.insertBlankPage(doc,2,999,600,800),null);
  assert.deepEqual(model.readBlankPages([{pageIndex:3,afterPageIndex:1,width:-1,height:1}]),[]);
  assert.equal(model.readBlankPages([...doc.blankPages,doc.blankPages[0]]).length,3);
  assert.deepEqual(model.notePageOrder({blankPages:[]},2),[1,2]);

  const keys=JSON.parse(fs.readFileSync(path.join(root,"src/i18n/messages.json"),"utf8"));
  keys.push("图层 {0}","白板 {0}");
  const english=JSON.parse(fs.readFileSync(path.join(root,"src/i18n/en.json"),"utf8"));
  assert(keys.every(key=>english[key]),"English fallback covers every message");
  const tokens=value=>[...value.matchAll(/\{\d+\}/g)].map(m=>m[0]).sort();
  let catalogCount=0,translated=0;
  for(const file of fs.readdirSync(path.join(root,"src/i18n")).filter(file=>file.endsWith(".json")&&!["messages.json","coverage.json"].includes(file))) {
    catalogCount++;
    const catalog=JSON.parse(fs.readFileSync(path.join(root,"src/i18n",file),"utf8"));
    for(const [key,value] of Object.entries(catalog)) {
      assert(keys.includes(key),`${file}: known key`);
      assert.equal(typeof value,"string");assert(value.trim(),`${file}: nonempty`);
      assert.deepEqual(tokens(value),tokens(key),`${file}: interpolation preserved for ${key}`);
      assert(!/^[\[【(（]?\s*0\d{3}/.test(value),`${file}: no batch marker`);
      translated++;
    }
  }
  console.log(`PASS: stable page IDs/order/validation; ${catalogCount} catalogs, ${translated} translations, complete English fallback`);
  if(!process.argv.includes("--browser")) return;

  const sourcePdf=await PDFDocument.create();
  sourcePdf.addPage([600,800]).drawRectangle({x:0,y:0,width:600,height:800,color:rgb(1,.95,.9)});
  sourcePdf.addPage([700,900]);
  const original=Buffer.from(await sourcePdf.save());
  const stub=`export function getLanguage(){return window.testLanguage || 'zh';}
export function setIcon(el,name){el.dataset.icon=name;}
export function normalizePath(path){return path;}
export class Notice{constructor(text){(window.notices ||= []).push(text);}}
export const Platform={isMobile:false,isIosApp:false};
export class TFile{constructor(){this.path='sample.pdf';this.extension='pdf';this.basename='Sample';this.name='sample.pdf';}}
export class Plugin{constructor(app){this.app=app;}}
export class MarkdownView{getMode(){return 'preview';}}
export class Modal{};export const MarkdownRenderer={};
export class ItemView {
  constructor(leaf){this.leaf=leaf;this.app=leaf.app;this.containerEl=document.createElement('section');this.containerEl.className='workspace-leaf-content';this.containerEl.innerHTML='<header class="view-header"><div class="view-header-title-container"><span class="view-header-title"></span></div></header><div class="view-content"></div>';this.contentEl=this.containerEl.lastElementChild;document.body.append(this.containerEl);}
  async setState(){this.containerEl.querySelector('.view-header-title').textContent=this.getDisplayText();}
  registerEvent(){} register(){} }
export class App{};`;
  const pdfStub=`export const GlobalWorkerOptions={};export function getDocument(){return {promise:Promise.resolve({numPages:2,async getPage(id){if(id<1||id>2)throw Error('Invalid original page '+id);return {getViewport({scale}){return {width:(id===1?600:700)*scale,height:(id===1?800:900)*scale};},render({canvasContext,viewport}){canvasContext.fillStyle=id===1?'#fff2e6':'#ffffff';canvasContext.fillRect(0,0,viewport.width,viewport.height);return {promise:Promise.resolve()};}};},async destroy(){}})}};`;
  const result=await esbuild.build({stdin:{contents:`import {PdfAnnotationView} from './src/view/pdf-annotation-view';import {LayerPanel} from './src/view/layer-panel';import {exportAnnotatedPdf} from './src/export/annotation-export';import {PDFDocument} from 'pdf-lib';import {TFile,MarkdownView} from 'obsidian';import Plugin from './src/main';import {t,resolveLocale,layerDisplayName} from './src/i18n';window.api={PdfAnnotationView,LayerPanel,exportAnnotatedPdf,PDFDocument,TFile,MarkdownView,Plugin,t,resolveLocale,layerDisplayName};`,resolveDir:root,loader:"ts"},bundle:true,write:false,format:"iife",platform:"browser",plugins:[{name:"test-double",setup(build){
    build.onResolve({filter:/^obsidian$/},()=>({path:"obsidian",namespace:"stub"}));
    build.onResolve({filter:/^pdfjs-dist$/},()=>({path:"pdfjs",namespace:"stub"}));
    build.onResolve({filter:/worker-dataurl/},()=>({path:"worker",namespace:"stub"}));
    build.onLoad({filter:/.*/,namespace:"stub"},args=>({contents:args.path==="obsidian"?stub:args.path==="pdfjs"?pdfStub:'export default "data:text/javascript;base64,Ow==";',loader:"js"}));
  }}]});
  const {chromium}=require("playwright");
  const browser=await chromium.launch({executablePath:process.env.EDGE_PATH||"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",headless:true});
  try {
    for(const width of [1024,360]) {
      const page=await browser.newPage({viewport:{width,height:820}}),errors=[];
      page.on("pageerror",error=>errors.push(String(error)));
      await page.setContent(`<style>:root{--background-primary:#fff;--background-secondary:#f3f3f3;--background-modifier-border:#bbb;--text-normal:#222;--text-muted:#555;--interactive-accent:#2563eb;--text-on-accent:#fff;}*{box-sizing:border-box}body{margin:0;font:14px Arial}.workspace-leaf-content{height:100vh;display:flex;flex-direction:column}.view-header{height:36px;flex:0 0 auto;display:flex;align-items:center;padding:0 10px}.view-header-title-container{display:flex;align-items:center}.view-content{flex:1;min-height:0;}button{font:inherit;}button[data-icon]{min-width:28px;min-height:28px}</style>`);
      await page.addStyleTag({content:fs.readFileSync(path.join(root,"styles.css"),"utf8")});
      await page.addScriptTag({content:result.outputFiles[0].text});
      await page.evaluate(async original=>{
        HTMLElement.prototype.empty=function(){this.replaceChildren();};
        HTMLElement.prototype.setCssStyles=function(styles){Object.assign(this.style,styles);};
        HTMLElement.prototype.createEl=function(tag,options={}){const el=document.createElement(tag);el.textContent=options.text||'';this.append(el);return el;};
        const disk=new Map(),binary=new Map(),file=new api.TFile();
        const source=Uint8Array.from(atob(original),c=>c.charCodeAt(0));
        const app={vault:{getAbstractFileByPath:path=>path===file.path?file:null,readBinary:async()=>source.slice().buffer,adapter:{exists:async path=>disk.has(path),mkdir:async path=>disk.set(path,''),write:async(path,data)=>disk.set(path,data),read:async path=>disk.get(path),writeBinary:async(path,data)=>binary.set(path,data),readBinary:async path=>binary.get(path)}},workspace:{}};
        window.fixture={disk,binary,file,app,source};window.view=new api.PdfAnnotationView({app});
        await view.onOpen();await view.setState({file:file.path},{});
        const plugin = new api.Plugin(app), parent={}, events=[];
        const reading={parent,view:new api.MarkdownView(),getViewState:()=>({state:{file:file.path}}),detach:()=>events.push('detached')};
        const editing={parent,view:new api.MarkdownView(),getViewState:()=>({state:{file:file.path}}),detach:()=>events.push('editor detached')};
        editing.view.getMode=()=> 'source';
        const annotation={parent,getViewState:()=>({state:{file:file.path}})};
        app.workspace={getLeavesOfType:type=>type==='hand-note-pdf-annotation'?[annotation]:type==='markdown'?[reading,editing]:[],getMostRecentLeaf:()=>reading,revealLeaf:async()=>events.push('revealed'),getLeaf:()=>({setViewState:async state=>events.push(state.type)})};
        plugin.mergeReadingTabs();
        if(events.join(',')!=='revealed,detached')throw Error('Source editor/tab consolidation regression');
        events.length=0;plugin.openAnnotation(file);
        if(events.join(',')!=='revealed')throw Error('Existing annotation was not reused');
        app.workspace.getLeavesOfType=()=>[];events.length=0;plugin.openAnnotation(file);
        if(events.join(',')!=='hand-note-pdf-annotation')throw Error('Current tab not reused');
      },original.toString("base64"));
      assert(await page.locator(".hand-note-title-layers").isHidden(),"single layer has no dropdown");
      await page.evaluate(async()=>{
        const originalName=fixture.file.path;
        view.document.layers[0].strokes.push({id:'original-second-page',tool:'pen',color:'#ff0000',size:3,pageIndex:2,points:[{x:.2,y:.2,pressure:.5}]});
        await view.addBlankPage();
        if(view.currentPage!==3)throw Error('Blank page ID not stable');
        if([...view.pageElements.keys()].join(',')!=='1,3,2')throw Error('Wrong scroll order');
        view.setTool('pen');
        const ink=view.inkCanvases.get(3),rect=ink.canvas.getBoundingClientRect();
        for(const [type,x] of [['pointerdown',30],['pointermove',75],['pointerup',95]]) {
          ink.canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'pen',pointerId:3,isPrimary:true,buttons:type==='pointerup'?0:1,pressure:type==='pointerup'?0:.5,clientX:rect.left+x,clientY:rect.top+40}));
        }
        if(!view.document.layers[0].strokes.some(s=>s.pageIndex===3))throw Error('Pencil could not write on blank page');
        view.document.layers[0].strokes.push({id:'blank-mark',tool:'pen',color:'#0000ff',size:3,pageIndex:3,points:[{x:.3,y:.3,pressure:.5}]});
        await view.addBlankPage();
        if([...view.pageElements.keys()].join(',')!=='1,3,4,2')throw Error('Wrong second insertion');
        view.addLayer();
        if(view.document.layers[0].strokes.find(s=>s.id==='original-second-page').pageIndex!==2)throw Error('Original ink moved');
        const result=await api.exportAnnotatedPdf(fixture.app,fixture.file,view.document);
        const exported=await api.PDFDocument.load(fixture.binary.get(result.path));
        if(exported.getPageCount()!==4)throw Error('Blank pages missing from PDF export');
        const sizes=exported.getPages().map(p=>[p.getWidth(),p.getHeight()]);
        if(JSON.stringify(sizes)!==JSON.stringify([[600,800],[600,800],[600,800],[700,900]]))throw Error('Export page sizes/order wrong');
        if(fixture.source.byteLength===0 || fixture.file.path!==originalName)throw Error('Source changed');
        await view.flushSave();
      });
      await page.locator(".hand-note-title-layers").click();
      assert(await page.locator(".hand-note-layer-panel.is-title-menu.is-open").isVisible());
      const menu=await page.locator(".hand-note-layer-panel").boundingBox();
      assert(menu.x>=0&&menu.x+menu.width<=width+1,`title menu inside viewport: ${JSON.stringify(menu)}`);
      await page.locator(".hand-note-layer-row").last().locator('[data-icon="circle"]').click();
      assert.equal(await page.locator('.hand-note-layer-row.is-active .hand-note-layer-name').textContent(),"图层1");
      await page.keyboard.press("Escape");
      await page.locator('.hand-note-toolbar [data-icon="layers"]').click();
      assert.equal(await page.locator('.hand-note-layer-row.is-active .hand-note-layer-name').textContent(),"图层1","toolbar shares title selection");
      await page.locator('.hand-note-layer-row').first().locator('[data-icon="eye"]').click();
      assert(await page.locator('.hand-note-layer-row').first().evaluate(el=>el.classList.contains('is-hidden')));
      await page.keyboard.press("Escape");
      await page.evaluate(async()=>{
        await view.onClose();view.containerEl.remove();
        window.view=new api.PdfAnnotationView({app:fixture.app});await view.onOpen();await view.setState({file:fixture.file.path},{});
        if([...view.pageElements.keys()].join(',')!=='1,3,4,2')throw Error('Reopen lost blank pages');
        if(view.document.layers[0].strokes.find(s=>s.id==='blank-mark').pageIndex!==3)throw Error('Reopen lost blank ink');
        if(view.document.layers[1].visible)throw Error('Reopen lost layer visibility');
        const tabs=document.createElement('div');tabs.className='workspace-tabs';tabs.innerHTML='<div class="workspace-tab-header-container"><div class="workspace-tab-header"><div class="workspace-tab-header-inner"></div></div></div><div class="workspace-tab-container"><div class="workspace-leaf"></div></div>';
        document.body.append(tabs);tabs.querySelector('.workspace-leaf').append(view.containerEl);
        view.layerPanel.attachTitle(view.containerEl);
        if(!tabs.querySelector('.workspace-tab-header .hand-note-title-layers'))throw Error('Dropdown not attached to original note tab');
      });
      const folder=path.join(root,"work/page-checks");fs.mkdirSync(folder,{recursive:true});
      await page.locator('.hand-note-title-layers').click();
      await page.screenshot({path:path.join(folder,`pages-${width}.png`)});
      assert.deepEqual(errors,[],"no browser errors");
      await page.close();
    }
    for(const language of ["en","de","fr","ja","ar","zh-TW","xx-unknown"]) {
      const page=await browser.newPage();await page.setContent('<html></html>');
      await page.evaluate(language=>window.testLanguage=language,language);await page.addScriptTag({content:result.outputFiles[0].text});
      const sample=await page.evaluate(()=>({value:api.t('新增空白页'),slot:api.t('颜色位 {0}',4),name:api.layerDisplayName('图层2'),custom:api.layerDisplayName('My custom layer')}));
      assert(sample.value&&sample.slot.includes('4')&&!sample.slot.includes('{0}'));
      assert.equal(sample.custom,'My custom layer');
      if(language==='en'||language==='xx-unknown')assert.equal(sample.value,'Insert blank page');
      await page.close();
    }
    console.log('PASS: actual PDF view insert/scroll/reopen/export, original ink IDs, shared title/toolbar selection and visibility, mobile bounds, locale fallback');
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
