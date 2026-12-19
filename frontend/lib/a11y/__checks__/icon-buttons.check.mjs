// Run (from frontend/): node lib/a11y/__checks__/icon-buttons.check.mjs
// Every <button> on the non-studio screens needs a name a screen reader can
// read: visible text, aria-label, aria-labelledby or title. An icon-only
// button with none of those is announced as just "button" (WCAG 4.1.2).
// The studio (components/studio, app/studio) is covered by its own pass.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOTS = [
  'components/tape',
  'components/landing',
  'app',
];
const SKIP = [/^app\/studio\//, /^app\/egress\//, /^app\/export-layer\//, /__checks__/];
const NAME_ATTRS = new Set(['aria-label', 'aria-labelledby', 'title']);

function files(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return p.endsWith('.tsx') ? [p] : [];
  });
}

/** True when an expression inside the button could render readable text. */
function exprHasText(e) {
  if (!e) return false;
  if (ts.isParenthesizedExpression(e)) return exprHasText(e.expression);
  if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e) || ts.isJsxFragment(e)) return nodeHasText(e);
  if (ts.isConditionalExpression(e)) return exprHasText(e.whenTrue) || exprHasText(e.whenFalse);
  if (ts.isBinaryExpression(e)) {
    const k = e.operatorToken.kind;
    if (k === ts.SyntaxKind.AmpersandAmpersandToken) return exprHasText(e.right);
    if (k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken) return exprHasText(e.left) || exprHasText(e.right);
    return true;
  }
  if (e.kind === ts.SyntaxKind.NullKeyword || e.kind === ts.SyntaxKind.FalseKeyword || e.kind === ts.SyntaxKind.TrueKeyword) return false;
  if (ts.isIdentifier(e) && e.text === 'undefined') return false;
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text.trim().length > 0;
  // Identifiers, calls and property reads: text unless the name says icon.
  return !/icon|glyph|svg/i.test(e.getText());
}

function nodeHasText(n) {
  if (ts.isJsxText(n)) return n.text.trim().length > 0;
  if (ts.isJsxExpression(n)) return exprHasText(n.expression);
  if (ts.isJsxSelfClosingElement(n)) return false;
  if (ts.isJsxElement(n)) {
    const tag = n.openingElement.tagName.getText();
    if (tag === 'svg') return false;
    if (hasNameAttr(n.openingElement.attributes)) return true;
    return n.children.some(nodeHasText);
  }
  if (ts.isJsxFragment(n)) return n.children.some(nodeHasText);
  return false;
}

function hasNameAttr(attrs) {
  return attrs.properties.some((p) => {
    if (ts.isJsxSpreadAttribute(p)) return true;
    return NAME_ATTRS.has(p.name.getText()) && p.initializer !== undefined;
  });
}

function scan(file) {
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const bad = [];
  const visit = (n) => {
    const opening = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (opening && opening.tagName.getText() === 'button' && !hasNameAttr(opening.attributes)) {
      const named = ts.isJsxElement(n) && n.children.some(nodeHasText);
      if (!named) bad.push(`${file}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return bad;
}

const all = ROOTS.flatMap((r) => files(r)).filter((f) => !SKIP.some((s) => s.test(f)));
const bad = all.flatMap(scan);
for (const b of bad) console.log('FAIL icon-only button without a name  ' + b);
console.log(`${bad.length ? 'FAIL' : 'ok  '} ${all.length} files scanned, ${bad.length} unnamed buttons`);
console.log(bad.length ? `\n${bad.length} FAILED` : '\nALL PASS');
process.exit(bad.length ? 1 : 0);
