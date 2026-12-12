// Maintainer-only, opt-in machine translation bootstrap. Plugin runtime is offline.
// Sends only public UI messages, never source code, credentials, or note data.
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const run = promisify(execFile);
const root = path.resolve(__dirname, "..");
const directory = path.join(root, "src/i18n");
const deadline = Date.now() + 4 * 60 * 1000;
const messages = JSON.parse(fs.readFileSync(path.join(directory,"messages.json"),"utf8"));
messages.push("图层 {0}", "白板 {0}");
const locales = "zh-TW de fr es ja ko it pt-BR ru ar af am az be bg bn ca cs da dv el eo eu fa fi ga gl he hi hr hu id ka kab km kn ky la lt lv ml ms nan-TW ne nl nn no oc or pl pt ro sa si sk sl sq sr sv sw ta te th tl tr tt uk ur uz vi".split(" ");
const targets = {};
const englishCorrections = {
  "复制":"Duplicate", "拷贝":"Copy", "剪切":"Cut", "粘贴":"Paste", "删除":"Delete",
  "钢笔":"Pen", "铅笔":"Pencil", "荧光笔":"Highlighter", "橡皮擦":"Eraser", "橡皮":"Eraser",
  "三棱锥":"Triangular pyramid", "四棱锥":"Quadrilateral pyramid", "三棱柱":"Triangular prism", "四棱柱":"Quadrilateral prism",
  "圆台":"Frustum", "幂函数":"Power function", "反比例函数":"Reciprocal function", "常数函数":"Constant function",
  "一次函数":"Linear function", "二次函数":"Quadratic function", "根式函数":"Radical function",
  "线 / 折线":"Line / polyline", "直线 / 折线":"Line / polyline", "直线与折线":"Line / polyline",
  "直曲":"Path", "虚实":"Line style", "实线":"Solid", "点线":"Dotted", "虚线":"Dashed",
  "节点曲线":"Node curve", "自由曲线":"Freehand curve", "遮挡色":"Mask background", "受控除噪":"Selective denoise",
  "笔记层":"Layers", "笔记图层":"Note layers", "新增笔记层":"Add layer", "新增空白页":"Insert blank page",
  "图层 {0}":"Layer {0}", "白板 {0}":"Whiteboard {0}",
  "平移 / 顶点":"Position / vertex", "斜率 / 开口 / 底数":"Slope / curvature / base",
  "，已排除 {0} 个未保存白板":", excluding {0} unsaved whiteboards"
};
const placeholders = text => [...text.matchAll(/\{\d+\}/g)].map(m=>m[0]).sort().join("|");
async function translate(batch, language) {
  const q = batch.map(([key,text],i)=>`[${String(i).padStart(4,"0")}] ${text.replace(/\n/g," ")}`).join("\n");
  const url = "https://translate.google.com/translate_a/single?client=gtx&sl=" + (language === "en" ? "zh-CN" : "en") + "&tl=" + encodeURIComponent(targets[language] ?? language) + "&dt=t&q=" + encodeURIComponent(q);
  const { stdout } = await run("curl.exe", ["--ssl-revoke-best-effort","--http1.1","--connect-timeout","3","--max-time","8","--retry","1","--retry-all-errors","-sS",url], {encoding:"utf8",maxBuffer:4*1024*1024,windowsHide:true});
  const response = JSON.parse(stdout);
  const result = {};
  const pieces = new Map();
  let current = -1;
  for (const row of response[0]) {
    if ([...(row[1] ?? "").matchAll(/\[\s*\d{4}\s*\]/g)].length > 1) { current=-1; continue; }
    const marker = /\[\s*(\d{4})\s*\]/.exec(row[1] ?? "");
    if (marker) current = Number(marker[1]);
    if (current < 0 || !batch[current]) continue;
    pieces.set(current, (pieces.get(current) ?? "") + (row[0] ?? "").replace(/\[\s*\d{4}\s*\]\s*/g,""));
  }
  for (const [index,translated] of pieces) {
    const item=batch[index],value=translated.trim().replace(/^[\[【(（]?\s*0\d{3}\s*[\]】)）.:-]?\s*/,"").replace(/\{\s*(\d+)\s*\}/g,"{$1}");
    if (value && placeholders(value) === placeholders(item[1])) result[item[0]] = value;
  }
  return result;
}
async function catalog(language, base) {
  const file = path.join(directory,`${language.toLowerCase()}.json`);
  const result = fs.existsSync(file) && !(language !== "en" && process.argv.includes("--fresh")) ? JSON.parse(fs.readFileSync(file,"utf8")) : {};
  const entries = messages.filter(key=>!result[key]).map(key=>[key,base?.[key] ?? key]);
  for (let i=0;i<entries.length && Date.now() < deadline;) {
    const batch=[];let length=0;
    while(i<entries.length && (length<1400 || !batch.length)) {
      const item=entries[i++];batch.push(item);length+=encodeURIComponent(item[1]).length+25;
    }
    try { Object.assign(result,await translate(batch,language)); }
    catch { /* Missing entries retain the complete English fallback. */ }
    fs.writeFileSync(file, JSON.stringify(result,null,2)+"\n");
  }
  if (language === "en") Object.assign(result,englishCorrections);
  fs.writeFileSync(file, JSON.stringify(result,null,2)+"\n");
  return result;
}
async function main() {
  const english = process.argv.includes("--bundle-only")
    ? JSON.parse(fs.readFileSync(path.join(directory,"en.json"),"utf8")) : await catalog("en");
  const missing = messages.filter(key=>!english[key]);
  if (missing.length) throw new Error(`English translations missing: ${missing.join("; ")}`);
  const queue=[...locales], failures=[];
  async function worker() {
    while(queue.length) {
      const locale=queue.shift();
      try { await catalog(locale,english); }
      catch(error) { failures.push(locale); console.error(`Translation unavailable for ${locale}: ${error.code ?? error.message.slice(0,80)}; English fallback retained.`); }
    }
  }
  if (!process.argv.includes("--bundle-only")) await Promise.all([worker(),worker(),worker()]);
  const imports = [], rows = [];
  for(const locale of ["en",...locales]) {
    const key = locale.toLowerCase(),file=path.join(directory,`${key}.json`);
    if (!fs.existsSync(file)) continue;
    const catalog=JSON.parse(fs.readFileSync(file,"utf8"));
    for(const message of Object.keys(catalog)) catalog[message]=catalog[message].replace(/^[\[【(（]?\s*0\d{3}\s*[\]】)）.:-]?\s*/,"");
    fs.writeFileSync(file,JSON.stringify(catalog,null,2)+"\n");
    const variable = `locale${rows.length}`;
    imports.push(`import ${variable} from "./${key}.json";`);
    rows.push(`  ${JSON.stringify(key)}: ${variable}`);
  }
  fs.writeFileSync(path.join(directory,"catalogs.ts"),`${imports.join("\n")}\n\nexport const catalogs: Record<string, Record<string, string>> = {\n${rows.join(",\n")}\n};\n`);
  const coverage = Object.fromEntries(["en",...locales].map(locale => {
    const file=path.join(directory,`${locale.toLowerCase()}.json`);
    return [locale.toLowerCase(),fs.existsSync(file) ? Object.keys(JSON.parse(fs.readFileSync(file,"utf8"))).length : 0];
  }));
  fs.writeFileSync(path.join(directory,"coverage.json"),JSON.stringify({messageCount:messages.length,sourceLocale:"zh",machineTranslated:true,coverage},null,2)+"\n");
  console.log(`Bundled ${rows.length} offline language catalogs (${messages.length} messages); unavailable: ${failures.join(", ") || "none"}.`);
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
