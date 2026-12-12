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

  doc.layers=[{id:'ink',name:'Ink',visible:true,opacity:1,strokes:[{id:'keep',pageIndex:2},{id:'remove',pageIndex:a.pageIndex}],
    images:[{id:'keep-image',pageIndex:2},{id:'remove-image',sourceBounds:{pageIndex:a.pageIndex}}]},
    {id:'whiteboard',whiteboard:{bounds:{pageIndex:a.pageIndex}},strokes:[]}];
  doc.activeLayerId='ink';doc.draftWhiteboards=[{pageIndex:a.pageIndex},{pageIndex:2}];
  const before=JSON.stringify(doc);
  assert.equal(model.deleteBlankPage(doc,2,1),false);
  assert.equal(model.deleteBlankPage(doc,2,99),false);
  assert.equal(JSON.stringify(doc),before,'original/unknown page deletion never mutates data');
  assert(model.deleteBlankPage(doc,2,a.pageIndex));
  assert.deepEqual(model.notePageOrder(doc,2),[1,c.pageIndex,b.pageIndex,2],'descendants retain display order');
  assert.deepEqual(doc.layers.map(l=>l.id),['ink']);
  assert.deepEqual(doc.layers[0].strokes.map(s=>s.id),['keep']);
  assert.deepEqual(doc.layers[0].images.map(i=>i.id),['keep-image']);
  assert.deepEqual(doc.draftWhiteboards,[{pageIndex:2}]);
  const next=model.insertBlankPage(doc,2,c.pageIndex,600,800);
  assert.deepEqual(model.notePageOrder(doc,2),[1,c.pageIndex,next.pageIndex,b.pageIndex,2]);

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
  let stub=`export function getLanguage(){return window.testLanguage || 'zh';}
export function setIcon(el,name){el.dataset.icon=name;}
export function normalizePath(path){return path;}
export class Notice{constructor(text){(window.notices ||= []).push(text);}}
export const Platform={isMobile:false,isIosApp:false};
export class TFile{constructor(){this.path='sample.pdf';this.extension='pdf';this.basename='Sample';this.name='sample.pdf';}}
export class Plugin{constructor(app){this.app=app;}}
export class MarkdownView{getMode(){return 'preview';}}
export class Modal {
  constructor(app){this.app=app;this.containerEl=document.createElement('div');this.containerEl.className='modal-container';this.titleEl=document.createElement('h2');this.contentEl=document.createElement('div');this.containerEl.append(this.titleEl,this.contentEl);}
  open(){document.body.append(this.containerEl);this.onOpen?.();}
  close(){this.containerEl.remove();this.onClose?.();}
}
export class Menu {
  constructor(){this.element=document.createElement('div');this.element.className='test-page-menu';}
  addItem(cb){const button=document.createElement('button');const item={setTitle(text){button.textContent=text;return item;},setIcon(icon){button.dataset.icon=icon;return item;},onClick:fn=>{button.onclick=()=>{this.hide();fn();};return item;}};cb(item);this.element.append(button);return this;}
  onHide(callback){this.callback=callback;}
  showAtPosition({x,y}){this.element.style.cssText='position:fixed;z-index:2000;left:'+x+'px;top:'+y+'px;background:white';document.body.append(this.element);return this;}
  hide(){this.element.remove();this.callback?.();return this;}
}
export const MarkdownRenderer={async render(app,text,host){const p=document.createElement('p');p.textContent=text;host.append(p);}};
export class ItemView {
  constructor(leaf){this.leaf=leaf;this.app=leaf.app;this.containerEl=document.createElement('section');this.containerEl.className='workspace-leaf-content';this.containerEl.innerHTML='<header class="view-header"><div class="view-header-title-container"><span class="view-header-title"></span></div></header><div class="view-content"></div>';this.contentEl=this.containerEl.lastElementChild;document.body.append(this.containerEl);}
  async setState(){this.containerEl.querySelector('.view-header-title').textContent=this.getDisplayText();}
  addAction(icon,label,cb){const button=document.createElement('button');button.setAttribute('aria-label',label);button.onclick=cb;this.containerEl.querySelector('.view-header').append(button);return button;}
  registerEvent(){} register(){} }
export class App{};`;
  const lucide=require('lucide').icons,icons={};
  for(const file of ['annotation-toolbar.ts','geometry-menu.ts','pdf-annotation-view.ts','layer-panel.ts']) {
    for(const match of fs.readFileSync(path.join(root,'src/view',file),'utf8').matchAll(/"([a-z][a-z0-9-]+)"/g)) {
      const name=match[1],key=name.split('-').map(s=>s[0].toUpperCase()+s.slice(1)).join('');
      if(lucide[key])icons[name]=lucide[key];
    }
  }
  stub=stub.replace('el.dataset.icon=name;',`el.dataset.icon=name;const nodes=(${JSON.stringify(icons)})[name];if(!nodes)return;const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');for(const [key,value] of Object.entries({viewBox:'0 0 24 24',width:'16',height:'16',fill:'none',stroke:'currentColor','stroke-width':'2'}))svg.setAttribute(key,value);for(const [tag,attrs] of nodes){const node=document.createElementNS(ns,tag);for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);svg.append(node);}el.replaceChildren(svg);`);
  const pdfStub=`export const GlobalWorkerOptions={};export function getDocument(){return {promise:Promise.resolve({numPages:2,async getPage(id){if(id<1||id>2)throw Error('Invalid original page '+id);return {getViewport({scale}){return {width:(id===1?600:700)*scale,height:(id===1?800:900)*scale};},render({canvasContext,viewport}){canvasContext.fillStyle=id===1?'#fff2e6':'#ffffff';canvasContext.fillRect(0,0,viewport.width,viewport.height);return {promise:Promise.resolve()};}};},async destroy(){}})}};`;
  const result=await esbuild.build({stdin:{contents:`import {PdfAnnotationView} from './src/view/pdf-annotation-view';import {MarkdownAnnotationView} from './src/view/markdown-annotation-view';import {LayerPanel} from './src/view/layer-panel';import {exportAnnotatedPdf,exportCurrentAnnotation,exportLayerPackage} from './src/export/annotation-export';import {PDFDocument} from 'pdf-lib';import {TFile,MarkdownView} from 'obsidian';import Plugin from './src/main';import {t,resolveLocale,layerDisplayName} from './src/i18n';window.api={PdfAnnotationView,MarkdownAnnotationView,LayerPanel,exportAnnotatedPdf,exportCurrentAnnotation,exportLayerPackage,PDFDocument,TFile,MarkdownView,Plugin,t,resolveLocale,layerDisplayName};`,resolveDir:root,loader:"ts"},bundle:true,write:false,format:"iife",platform:"browser",plugins:[{name:"test-double",setup(build){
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
      await page.addStyleTag({content:'.workspace-tab-header-container-inner {display:flex;gap:12px}.workspace-tab-header-inner {display:flex;align-items:center;gap:4px}'});
      await page.addScriptTag({content:result.outputFiles[0].text});
      await page.evaluate(async original=>{
        HTMLElement.prototype.empty=function(){this.replaceChildren();};
        HTMLElement.prototype.setCssStyles=function(styles){Object.assign(this.style,styles);};
        HTMLElement.prototype.createEl=function(tag,options={}){const el=document.createElement(tag);el.textContent=options.text||'';el.className=options.cls||'';this.append(el);return el;};
        HTMLElement.prototype.createDiv=function(options={}){return this.createEl('div',options);};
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
      assert.equal(await page.locator('.hand-note-toolbar button').first().getAttribute('data-icon'),'file-plus-2','insert page is first');
      await page.evaluate(()=>{const toolbar=document.querySelector('.hand-note-toolbar');toolbar.scrollLeft=toolbar.scrollWidth;});
      assert(await page.locator('.hand-note-toolbar [data-icon="file-plus-2"]').evaluate(button=>{
        const r=button.getBoundingClientRect(),bar=button.closest('.hand-note-toolbar').getBoundingClientRect();
        return r.left>=bar.left&&r.right<=bar.right&&button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }),'insert page stays visible and clickable after scrolling to the end');
      await page.evaluate(()=>document.querySelector('.hand-note-toolbar').scrollLeft=0);
      await page.evaluate(()=>document.body.classList.add('is-mobile'));
      await page.addStyleTag({content:'.is-mobile button:not(.clickable-icon) { min-width: 48px; min-height: 44px; padding: 6px 12px; } .modal-container {position:fixed;inset:10%;z-index:3000;background:white;padding:20px}'});
      const swatches=await page.locator('.hand-note-color-swatch').evaluateAll(elements=>elements.map(el=>el.getBoundingClientRect().width));
      assert.equal(swatches.length,4,'four quick colors retained');
      assert(swatches.every(w=>w<=26),'theme min-width does not stretch quick colors');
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
        const tabs=document.createElement('div');tabs.className='workspace-tabs';tabs.innerHTML='<div class="workspace-tab-header-container"><div class="workspace-tab-header-container-inner"><div class="workspace-tab-header"><div class="workspace-tab-header-inner"><span class="workspace-tab-header-inner-title">Old</span></div></div><div class="workspace-tab-header"><div class="workspace-tab-header-inner"><span class="workspace-tab-header-inner-title">Old second</span></div></div></div></div><div class="workspace-tab-container"><div class="tablet-wrapper"><div class="workspace-leaf"></div><div class="workspace-leaf"></div></div></div>';
        document.body.append(tabs);tabs.querySelector('.workspace-leaf').append(view.containerEl);
        const other=document.createElement('section');other.className='workspace-leaf-content';other.innerHTML='<header class="view-header"><div class="view-header-title-container"><span class="view-header-title">Wrong title</span></div></header>';
        tabs.querySelectorAll('.workspace-leaf')[1].append(other);
        window.otherPanel=new api.LayerPanel(JSON.parse(JSON.stringify(view.document)),{...view.layerPanel.callbacks,onReveal:async()=>{}});
        other.append(otherPanel.element);otherPanel.attachTitle(other,()=> 'Second note');
        // Do not call attachTitle again: the first view was mounted after setState.
        window.tabs=tabs;
      });
      await page.waitForFunction(()=>tabs.querySelectorAll('.workspace-tab-header .hand-note-title-layers').length===2);
      assert.deepEqual(await page.locator('.workspace-tab-header-inner-title').allTextContents(),['Sample（.pdf）','Second note']);
      assert.deepEqual(await page.locator('.workspace-tab-header .hand-note-title-layers').evaluateAll(els=>els.map(el=>el.dataset.count)),['2','2']);
      await page.evaluate(()=>{tabs.querySelector('.workspace-tab-header-container').innerHTML='<div class="workspace-tab-header-container-inner">'+[0,1].map(()=>'<div class="workspace-tab-header"><div class="workspace-tab-header-inner"><span class="workspace-tab-header-inner-title">Rebuilt</span></div></div>').join('')+'</div>';});
      await page.waitForFunction(()=>tabs.querySelectorAll('.workspace-tab-header .hand-note-title-layers').length===2);
      assert.deepEqual(await page.locator('.workspace-tab-header-inner-title').allTextContents(),['Sample（.pdf）','Second note']);
      await page.locator('.workspace-tab-header .hand-note-title-layers').nth(1).click();
      assert(await page.locator('.hand-note-layer-panel.is-title-menu.is-open').isVisible());
      await page.evaluate(()=>{
        tabs.style.cssText='margin:20px 18px;width:calc(100% - 36px);transform:translate(7px,11px);overflow:hidden';
        window.dispatchEvent(new Event('resize'));
      });
      const assertAnchored=async()=>{
        const result=await page.locator('.hand-note-layer-panel.is-title-menu.is-open').evaluate(menu=>{
          const panel=menu.getBoundingClientRect(),anchor=otherPanel.titleButton.getBoundingClientRect();
          return {portal:menu.parentElement===document.body,x:panel.left,y:panel.top,width:panel.width,
            anchorX:anchor.left,anchorBottom:anchor.bottom};
        });
        assert(result.portal,'title menu escapes transformed/clipped view ancestors');
        assert(Math.abs(result.y-result.anchorBottom-4)<1,'menu begins directly below the arrow');
        assert(Math.abs(result.x-Math.max(8,Math.min(result.anchorX,width-result.width-8)))<1,'menu aligns with arrow and stays inside screen');
      };
      await assertAnchored();
      await page.evaluate(()=>{
        tabs.style.marginTop='45px';
        tabs.querySelector('.workspace-tab-header-container').dispatchEvent(new Event('scroll'));
      });
      await assertAnchored();
      await page.keyboard.press('Escape');
      assert(await page.evaluate(()=>otherPanel.element.parentElement===otherPanel.titleContainer),'closing restores the docked panel');
      await page.evaluate(()=>tabs.removeAttribute('style'));
      await page.waitForTimeout(180);
      const folder=path.join(root,"work/page-checks");fs.mkdirSync(folder,{recursive:true});
      await page.screenshot({path:path.join(folder,`titles-${width}.png`)});
      await page.evaluate(()=>{otherPanel.openTitleMenu();otherPanel.destroy();if(document.body.contains(otherPanel.element)&&otherPanel.element.parentElement===document.body)throw Error('Destroyed title menu leaked');tabs.querySelectorAll('.workspace-leaf')[1].remove();tabs.querySelectorAll('.workspace-tab-header')[1].remove();});
      await page.locator('.hand-note-title-layers').click();
      await page.screenshot({path:path.join(folder,`pages-${width}.png`)});
      await page.keyboard.press('Escape');

      await page.evaluate(()=>{
        view.pageElements.get(1).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:20,clientY:60}));
      });
      assert.equal(await page.locator('.test-page-menu button').count(),1,'original PDF page has no delete action');
      await page.evaluate(()=>view.pageMenu.hide());
      await page.evaluate(()=>{
        window.deletion=view.removeBlankPage(3);
      });
      await page.locator('.modal-button-container button').first().click();
      await page.evaluate(async()=>{await deletion;if(view.pageOrder().join(',')!=='1,3,4,2')throw Error('Cancelled deletion changed pages');});

      await page.evaluate(async()=>{view.currentPage=3;await view.renderPageWindow(3);view.pageElements.get(3).scrollIntoView({block:'center'});});
      await page.waitForTimeout(150);
      const touch=await page.context().newCDPSession(page);
      const point=await page.locator('.hand-note-pdf-page[data-page="3"]').evaluate(el=>{const r=el.getBoundingClientRect(),sc=view.scrollContainer.getBoundingClientRect();return {x:r.left+40,y:Math.max(sc.top+60,r.top+65)};});
      assert(await page.evaluate(point=>Boolean(document.elementFromPoint(point.x,point.y)?.closest('.hand-note-pdf-page[data-page="3"]')),point),'touch point is inside the page, not the toolbar');
      await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...point,id:23}]});
      await page.waitForTimeout(720);
      assert.equal(await page.locator('.test-page-menu').count(),1,'stationary finger opens page menu');
      await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      assert(await page.evaluate(()=>view.pageOrder().join(',')==='1,3,4,2'),'lifting the menu-opening finger never activates an action');
      await page.evaluate(()=>view.pageMenu?.hide());
      await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...point,id:24}]});
      await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:point.x+20,y:point.y-35,id:24}]});
      await page.waitForTimeout(720);
      assert.equal(await page.locator('.test-page-menu').count(),0,'moving finger cancels page menu');
      await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await page.evaluate(()=>{
        const before=view.document.layers.reduce((n,l)=>n+l.strokes.length,0);
        const ink=view.inkCanvases.get(3),rect=ink.canvas.getBoundingClientRect();
        ink.canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerType:'mouse',button:2,buttons:2,pointerId:27,clientX:rect.left+50,clientY:rect.top+50}));
        ink.canvas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,cancelable:true,pointerType:'mouse',button:2,buttons:0,pointerId:27,clientX:rect.left+50,clientY:rect.top+50}));
        if(view.document.layers.reduce((n,l)=>n+l.strokes.length,0)!==before)throw Error('Right click drew ink');
        view.pageElements.get(3).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:20,clientY:60}));
      });
      await page.locator('.test-page-menu button[data-icon="trash-2"]').click();
      await page.locator('.modal-button-container .mod-warning').click();
      await page.waitForFunction(()=>!view.insertingPage);
      await page.evaluate(async()=>{
        if(view.pageOrder().join(',')!=='1,4,2')throw Error('Deleted page or descendants misplaced: '+view.pageOrder().join(',')+'; '+JSON.stringify(window.notices));
        if(view.document.layers.some(l=>l.strokes.some(s=>s.pageIndex===3)))throw Error('Deleted page ink retained');
        if(view.document.layers[0].strokes.find(s=>s.id==='original-second-page')?.pageIndex!==2)throw Error('Original ink changed');
        if(view.pageHistories.size || [...view.inkCanvases.values()].some(ink=>ink.getHistoryState().undoStack.length))throw Error('Deleted content could return through undo');
        const result=await api.exportAnnotatedPdf(fixture.app,fixture.file,view.document);
        if((await api.PDFDocument.load(fixture.binary.get(result.path))).getPageCount()!==3)throw Error('Deleted page still exported');
        const write=fixture.app.vault.adapter.write;
        fixture.app.vault.adapter.write=async()=>{throw Error('simulated disk failure');};
        window.restoreWrite=()=>fixture.app.vault.adapter.write=write;
        window.deletion=view.removeBlankPage(4);
      });
      await page.locator('.modal-button-container .mod-warning').click();
      await page.evaluate(async()=>{await deletion;restoreWrite();if(view.pageOrder().join(',')!=='1,4,2')throw Error('Failed save lost page');});
      assert(await page.evaluate(()=>notices.some(text=>text.includes('删除新增页失败'))));
      await page.evaluate(async()=>{
        await view.onClose();view.containerEl.remove();
        window.view=new api.PdfAnnotationView({app:fixture.app});await view.onOpen();await view.setState({file:fixture.file.path},{});
        if(view.pageOrder().join(',')!=='1,4,2')throw Error('Deleted page returned on reopen');
        if(view.document.layers[0].strokes.find(s=>s.id==='original-second-page')?.pageIndex!==2)throw Error('Reopen changed original page ink');
      });
      await page.evaluate(async()=>{
        const tabs=document.createElement('div');tabs.className='workspace-tabs';tabs.id='native-tabs';
        tabs.innerHTML='<div class="workspace-tab-header-container"><div class="workspace-tab-header-container-inner">'+[0,1].map(()=>'<div class="workspace-tab-header"><div class="workspace-tab-header-inner"></div></div>').join('')+'</div></div><div class="workspace-tab-container">'+[0,1].map(()=>'<div class="workspace-leaf"><div class="workspace-leaf-content"></div></div>').join('')+'</div>';
        document.body.prepend(tabs);
        const other=new api.TFile();other.path='other.pdf';other.basename='Other';
        fixture.disk.set('.hand-note-layers/other.pdf.json',JSON.stringify({...view.document,sourcePath:other.path}));
        fixture.app.vault.getAbstractFileByPath=path=>path===other.path?other:path===fixture.file.path?fixture.file:null;
        window.nativePlugin=new api.Plugin(fixture.app);window.nativeEvents=[];
        const nativeViews=[new api.MarkdownView(),new api.MarkdownView()];nativeViews[1].getMode=()=> 'source';
        window.nativeLeaves=nativeViews.map((source,index)=>{source.containerEl=tabs.querySelectorAll('.workspace-leaf-content')[index];return {view:source,getViewState:()=>({state:{file:index?other.path:fixture.file.path}}),setViewState:async()=>{throw Error('Existing annotation/source editor should not be replaced');}};});
        const annotation={view,getViewState:()=>({state:{file:fixture.file.path}})};
        fixture.app.workspace={getLeavesOfType:type=>type==='markdown'?nativeLeaves:type==='hand-note-pdf-annotation'?[annotation]:[],revealLeaf:async target=>nativeEvents.push(target===annotation?'reused':'opened'),getLeaf:newTab=>{nativeEvents.push(newTab?'new-tab':'replaced');return {setViewState:async state=>nativeEvents.push(state.state.file)};}};
        await nativePlugin.refreshNativeLayerTitles();
      });
      assert.equal(await page.locator('#native-tabs .hand-note-title-layers').count(),2,'saved layers appear on ordinary note tabs too');
      await page.locator('#native-tabs .hand-note-title-layers').first().click();
      await page.waitForFunction(()=>nativeEvents.includes('reused'));
      assert(await page.locator('.hand-note-layer-panel.is-title-menu.is-open').isVisible(),'native title opens the live annotation menu');
      await page.keyboard.press('Escape');
      await page.locator('#native-tabs .hand-note-title-layers').nth(1).click();
      await page.waitForFunction(()=>nativeEvents.includes('other.pdf'));
      assert(await page.evaluate(()=>nativeEvents.includes('new-tab')&&!nativeEvents.includes('replaced')),'source editor is protected');
      await page.evaluate(async()=>{
        const single=JSON.parse(fixture.disk.get('.hand-note-layers/other.pdf.json'));single.layers=single.layers.slice(0,1);
        fixture.disk.set('.hand-note-layers/other.pdf.json',JSON.stringify(single));await nativePlugin.refreshNativeLayerTitles();
      });
      assert.equal(await page.locator('#native-tabs .hand-note-title-layers').count(),1,'native single-layer note hides its arrow');
      await page.evaluate(async()=>{nativeLeaves=[];await nativePlugin.refreshNativeLayerTitles();});
      assert.equal(await page.locator('#native-tabs .hand-note-title-layers').count(),0,'closed source tabs release their controls');
      await page.evaluate(async()=>{
        await view.onClose();document.querySelectorAll('.workspace-tabs,.workspace-leaf-content').forEach(el=>el.remove());
        window.mdFile=new api.TFile();mdFile.path='lesson.md';mdFile.name='lesson.md';mdFile.extension='md';mdFile.basename='Lesson';
        window.mdText='# Original Markdown\nUnchanged text and image reference';window.mdStates=[];
        fixture.app.vault.getAbstractFileByPath=path=>path===mdFile.path?mdFile:null;
        fixture.app.vault.on=()=>({});fixture.app.vault.read=async()=>mdText;
        fixture.app.vault.readBinary=async()=>new TextEncoder().encode(mdText).buffer;
        fixture.app.workspace={revealLeaf:async()=>{}};
        window.mdLeaf={app:fixture.app,setViewState:async state=>mdStates.push(state)};
        window.md=new api.MarkdownAnnotationView(mdLeaf);await md.onOpen();await md.setState({file:mdFile.path},{});
        window.drawMd=(ink,id)=>{const r=ink.canvas.getBoundingClientRect();for(const [type,x] of [['pointerdown',60],['pointermove',100],['pointerup',130]])ink.canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerType:'pen',pointerId:id,buttons:type==='pointerup'?0:1,pressure:type==='pointerup'?0:.5,clientX:r.left+x,clientY:r.top+90}));};
        drawMd(md.inkCanvas,80);await md.flushSave();
      });
      assert.equal(await page.locator('.view-header-title').textContent(),'Lesson（.md）');
      const add=page.locator('.hand-note-toolbar [data-icon="file-plus-2"]');
      await add.click();
      assert.deepEqual(await page.locator('.modal-button-container button').allTextContents(),['编辑原文','新增空白页','取消']);
      await page.screenshot({path:path.join(folder,`markdown-prompt-${width}.png`)});
      await page.locator('.modal-button-container button').nth(2).click();
      await page.waitForFunction(()=>!md.changingPages);
      assert.equal(await page.locator('.hand-note-markdown-blank-page').count(),0,'cancel creates nothing');
      await add.click();await page.locator('.modal-button-container button').first().click();
      await page.waitForFunction(()=>!md.changingPages);
      assert(await page.evaluate(()=>mdStates.length===1&&mdStates[0].type==='markdown'&&mdStates[0].state.mode==='source'),'edit choice opens original editor');
      for(let n=0;n<2;n++){
        await add.click();assert.equal(await page.locator('.modal-container').count(),1,'prompt appears every time');
        await page.locator('.modal-button-container button').nth(1).click();
        await page.waitForFunction(()=>!md.changingPages);
      }
      assert.equal(await page.locator('.hand-note-markdown-blank-page').count(),2);
      await page.evaluate(async()=>{
        md.mountBlankCanvas(3);drawMd(md.blankCanvases.get(3),81);await md.flushSave();
        if(md.document.layers.length!==3||md.document.layers[2].blankPageIndex!==3)throw Error('No dedicated page layer');
        if(!md.document.layers[0].strokes.some(s=>s.pageIndex===undefined))throw Error('Original ink lost');
        if(!md.document.layers[2].strokes.some(s=>s.pageIndex===3))throw Error('Blank page Pencil ink missing');
        const ink=md.blankCanvases.get(3),before=md.document.layers[2].strokes.length;
        ink.undo();if(md.document.layers[2].strokes.length!==before-1)throw Error('Blank page undo failed');
        ink.redo();if(md.document.layers[2].strokes.length!==before)throw Error('Blank page redo failed');
        const root=md.inkCanvas;root.selectAll();if(root.selectedStrokeIds.size!==0)throw Error('Body selection includes page ink');
        md.document.activeLayerId=md.document.layers[0].id;root.selectAll();if(root.selectedStrokeIds.size!==1)throw Error('Original body ink not selectable');
        root.cancelSelection();
        md.document.activeLayerId=md.document.layers[2].id;
        md.blankCanvases.get(3).selectAll();if(md.blankCanvases.get(3).selectedStrokeIds.size!==1)throw Error('Page selection isolation failed');
        md.blankCanvases.get(3).cancelSelection();
        const saved=await md.flushSave();if(!saved)throw Error('Save failed');
        const exported=await api.exportCurrentAnnotation(fixture.app,mdFile);
        const pdfEntry=[...fixture.binary].find(([path])=>path.startsWith(exported.directory+'/新增空白页/'));
        if(!pdfEntry||(await api.PDFDocument.load(pdfEntry[1])).getPageCount()!==2)throw Error('Markdown added pages not exported as PDF');
        if(![...fixture.disk.keys()].some(path=>path.startsWith(exported.directory+'/可见图层/')&&path.endsWith('第2页.svg')))throw Error('Empty page missing from export');
        const zip=await api.exportLayerPackage(fixture.app,mdFile,md.document),data=new Uint8Array(fixture.binary.get(zip.path)),dv=new DataView(data.buffer);
        const entries=new Map();let pos=0;while(dv.getUint32(pos,true)===0x04034b50){const len=dv.getUint32(pos+18,true),nameLen=dv.getUint16(pos+26,true),extra=dv.getUint16(pos+28,true),start=pos+30+nameLen+extra;entries.set(new TextDecoder().decode(data.slice(pos+30,pos+30+nameLen)),data.slice(start,start+len));pos=start+len;}
        if((await api.PDFDocument.load(entries.get('新增空白页.pdf'))).getPageCount()!==2)throw Error('ZIP missing page PDF');
        if(JSON.parse(new TextDecoder().decode(entries.get('图层数据/annotation.json'))).blankPages.length!==2)throw Error('ZIP missing page metadata');
        await md.onClose();md.containerEl.remove();window.md=new api.MarkdownAnnotationView(mdLeaf);await md.onOpen();await md.setState({file:mdFile.path},{});
        if(md.document.blankPages.length!==2||md.document.layers[2].blankPageIndex!==3)throw Error('Reopen lost page/layer association: '+JSON.stringify({pages:md.document.blankPages,layers:md.document.layers.map(l=>({id:l.id,page:l.blankPageIndex,ink:l.strokes.length}))}));
        md.selectLayer(md.document.layers[2].id);
        if(md.activeBlankPage!==3)throw Error('Layer selection did not target page');
      });
      const mdTouch=await page.evaluate(()=>{const r=md.blankPageElements.get(3).getBoundingClientRect(),bar=md.scrollContainer.getBoundingClientRect();return {x:r.left+40,y:Math.max(r.top+80,bar.top+80)};});
      const inkCount=await page.evaluate(()=>md.document.layers[2].strokes.length);
      await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...mdTouch,id:91}]});
      await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      assert.equal(await page.evaluate(()=>md.document.layers[2].strokes.length),inkCount,'finger does not draw on Markdown blank page');
      await page.locator('.hand-note-title-layers').click();
      assert.equal(await page.locator('.hand-note-layer-source').textContent(),'编辑原文');
      assert(await page.locator('.hand-note-layer-source').evaluate(el=>el.clientWidth>200&&el.scrollWidth<=el.clientWidth),'original-edit button fits on one line');
      await page.screenshot({path:path.join(folder,`markdown-menu-${width}.png`)});
      await page.locator('.hand-note-layer-source').click();
      await page.waitForFunction(()=>mdStates.length===2);
      await page.evaluate(()=>{window.mdDeletion=md.removeBlankPage(2);});
      await page.locator('.modal-button-container button').first().click();await page.evaluate(()=>mdDeletion);
      assert.equal(await page.locator('.hand-note-markdown-blank-page').count(),2);
      await page.evaluate(()=>{window.mdDeletion=md.removeBlankPage(2);});
      await page.locator('.modal-button-container .mod-warning').click();await page.evaluate(()=>mdDeletion);
      assert.equal(await page.locator('.hand-note-markdown-blank-page').count(),1);
      await page.evaluate(async()=>{
        const write=fixture.app.vault.adapter.write;fixture.app.vault.adapter.write=async()=>{throw Error('simulated failure');};window.mdRestore=()=>fixture.app.vault.adapter.write=write;
      });
      await page.evaluate(()=>{window.mdDeletion=md.removeBlankPage(3);});
      await page.locator('.modal-button-container .mod-warning').click();await page.evaluate(()=>mdDeletion);
      assert.equal(await page.locator('.hand-note-markdown-blank-page').count(),1,'failed deletion retains page');
      await add.click();await page.locator('.modal-button-container button').nth(1).click();await page.waitForFunction(()=>!md.changingPages);
      assert.equal(await page.locator('.hand-note-markdown-blank-page').count(),1,'failed insertion keeps existing pages');
      await page.evaluate(async()=>{mdRestore();await md.flushSave();if(mdText!=='# Original Markdown\nUnchanged text and image reference')throw Error('Original Markdown mutated');});
      await page.screenshot({path:path.join(folder,`markdown-${width}.png`)});
      await page.evaluate(()=>md.onClose());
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
    console.log('PASS: PDF and Markdown pages; repeated three-choice prompt; original editor; page/layer persistence; Pencil/undo/redo/touch isolation; delete/cancel/save failure; PDF/ZIP export; compact colors; nested/rebuilt/native titles; locale fallback');
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
