// Development-only catalog extraction. Never reads or transmits note contents.
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
const hasHan = text => /[\u3400-\u9fff]/.test(text);
const keys = new Set();
const files = fs.readdirSync(path.join(root, "src/view")).filter(name => name.endsWith(".ts"))
  .map(name => `src/view/${name}`).concat("src/main.ts");
for (const file of files) {
  const full = path.join(root, file), source = fs.readFileSync(full, "utf8");
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const edits = [];
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === "t") {
      if (ts.isStringLiteral(node.arguments[0])) keys.add(node.arguments[0].text);
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (hasHan(node.text) && !["图层1", "图层$1"].includes(node.text)) {
        keys.add(node.text);
        edits.push([node.getStart(ast), node.end, `t(${JSON.stringify(node.text)})`]);
      }
      return;
    }
    if (ts.isTemplateExpression(node)) {
      let key = node.head.text;
      for (let i = 0; i < node.templateSpans.length; i++) key += `{${i}}${node.templateSpans[i].literal.text}`;
      if (hasHan(key) && !/^白板\{/.test(key)) {
        keys.add(key);
        edits.push([node.getStart(ast), node.end, `t(${JSON.stringify(key)}, ${node.templateSpans.map(span => span.expression.getText(ast)).join(", ")})`]);
        return;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  if (process.argv.includes("--rewrite") && edits.length) {
    let result = source;
    for (const [start, end, replacement] of edits.sort((a,b) => b[0]-a[0])) result = result.slice(0,start) + replacement + result.slice(end);
    if (!/import \{[^}]*\bt\b[^}]*\} from/.test(result)) result = `import { t } from "${file === "src/main.ts" ? "./i18n" : "../i18n"}";\n` + result;
    fs.writeFileSync(full, result);
  }
}
const geometrySource = ts.createSourceFile("geometry.ts", fs.readFileSync(path.join(root, "src/model/geometry.ts"), "utf8"), 99, true);
function geometryLabels(node) {
  if (ts.isStringLiteral(node) && hasHan(node.text)) keys.add(node.text);
  ts.forEachChild(node, geometryLabels);
}
geometryLabels(geometrySource);
const directory = path.join(root, "src/i18n");
fs.mkdirSync(directory, {recursive:true});
fs.writeFileSync(path.join(directory,"messages.json"), JSON.stringify([...keys].sort(), null, 2) + "\n");
console.log(`${keys.size} UI messages extracted; persistent names and source data unchanged.`);
