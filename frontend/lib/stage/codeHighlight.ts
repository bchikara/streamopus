import type { CodeLang } from './liveSources';

/**
 * A small syntax highlighter for the code source (tracker live-presentation-misc).
 * No dependency: the project carried none, and the stream renderer needs only
 * colour, not parsing (Carbon, ray.so and OBS code overlays show the same few
 * classes: keywords, strings, comments, numbers, functions, types). One
 * scanner reads C-like, Python-like, shell and SQL text from a table per
 * language; HTML, CSS, JSON, YAML and Markdown have their own short rules.
 * Tokens become React text nodes, never HTML, so typed code cannot inject
 * markup into the stream. Pure: checked by lib/stage/__checks__/live-sources.check.mjs.
 */

export type TokenKind = 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'literal' | 'type' | 'fn' | 'tag' | 'attr' | 'property' | 'punct';
export interface Token { k: TokenKind; v: string }

interface LangDef { line: string[]; block: Array<[string, string]>; quotes: string[]; multi: string[]; keywords: Set<string>; literals: Set<string>; caseless?: boolean; vars?: boolean }

const words = (s: string): Set<string> => new Set(s.split(' '));
const C_BLOCK: Array<[string, string]> = [['/*', '*/']];
const JS_KW = 'async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield as';
const TS_KW = `${JS_KW} abstract declare enum implements interface keyof namespace private protected public readonly type satisfies is infer unique`;
const C_LIT = words('true false null undefined NaN Infinity');

const DEFS: Partial<Record<CodeLang, LangDef>> = {
  javascript: { line: ['//'], block: C_BLOCK, quotes: ['"', "'", '`'], multi: ['`'], keywords: words(JS_KW), literals: C_LIT },
  typescript: { line: ['//'], block: C_BLOCK, quotes: ['"', "'", '`'], multi: ['`'], keywords: words(TS_KW), literals: C_LIT },
  python: { line: ['#'], block: [['"""', '"""'], ["'''", "'''"]], quotes: ['"', "'"], multi: [], keywords: words('and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case self print'), literals: words('True False None') },
  go: { line: ['//'], block: C_BLOCK, quotes: ['"', "'", '`'], multi: ['`'], keywords: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'), literals: words('true false nil iota') },
  rust: { line: ['//'], block: C_BLOCK, quotes: ['"'], multi: ['"'], keywords: words('as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while'), literals: words('true false None Some Ok Err') },
  java: { line: ['//'], block: C_BLOCK, quotes: ['"', "'"], multi: [], keywords: words('abstract assert break case catch class const continue default do else enum extends final finally for if implements import instanceof interface native new package private protected public return static super switch synchronized this throw throws try var void volatile while record'), literals: words('true false null') },
  c: { line: ['//'], block: C_BLOCK, quotes: ['"', "'"], multi: [], keywords: words('auto break case char const continue default do double else enum extern float for goto if include define inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while'), literals: words('true false NULL') },
  csharp: { line: ['//'], block: C_BLOCK, quotes: ['"', "'"], multi: [], keywords: words('abstract as async await base bool break case catch class const continue default delegate do else enum event explicit extern finally fixed for foreach if implicit in int interface internal is lock namespace new operator out override params private protected public readonly ref return sealed static string struct switch this throw try typeof using var virtual void while'), literals: words('true false null') },
  ruby: { line: ['#'], block: [['=begin', '=end']], quotes: ['"', "'"], multi: [], keywords: words('alias and begin break case class def defined? do else elsif end ensure for if in module next not or redo rescue retry return self super then unless until when while yield puts require attr_accessor'), literals: words('true false nil') },
  php: { line: ['//', '#'], block: C_BLOCK, quotes: ['"', "'"], multi: [], keywords: words('abstract and array as break case catch class const continue declare default do echo else elseif extends final finally fn for foreach function global if implements include interface namespace new or private protected public require return static switch throw trait try use var while yield'), literals: words('true false null TRUE FALSE NULL'), vars: true },
  swift: { line: ['//'], block: C_BLOCK, quotes: ['"'], multi: [], keywords: words('as associatedtype break case catch class continue default defer do else enum extension fallthrough for func guard if import in init inout internal is let operator private protocol public repeat return self static struct subscript super switch throw throws try typealias var where while async await'), literals: words('true false nil') },
  kotlin: { line: ['//'], block: C_BLOCK, quotes: ['"', "'"], multi: [], keywords: words('as break class continue do else for fun if in interface is object package return super this throw try typealias val var when while by companion data enum import init override private protected public sealed suspend'), literals: words('true false null') },
  bash: { line: ['#'], block: [], quotes: ['"', "'"], multi: ['"', "'"], keywords: words('if then else elif fi for while until do done case esac in function return exit export local readonly source echo cd set unset shift'), literals: words('true false'), vars: true },
  sql: { line: ['--'], block: C_BLOCK, quotes: ["'", '"'], multi: [], keywords: words('select from where and or not insert into values update set delete create table alter drop index on join left right inner outer full group by order having limit offset as distinct union all case when then else end primary key foreign references default unique with returning in is like between exists count sum avg min max'), literals: words('null true false'), caseless: true },
};
DEFS.cpp = { ...(DEFS.c as LangDef), keywords: words(`${[...(DEFS.c as LangDef).keywords].join(' ')} class namespace template typename public private protected virtual new delete this using std auto constexpr nullptr override`), literals: words('true false nullptr NULL') };

/** Past these, the code is drawn as plain text: a line this long is not code to read on a stream, and no rule can be slow. */
export const HIGHLIGHT_LIMITS = { lineChars: 500, codeChars: 8000 } as const;
const PLAIN_RUN = /^(?:[ \t]+|[\w-]+)/;

const NUMBER = /^(0x[\da-f_]+|0b[01_]+|\d[\d_]*(\.\d[\d_]*)?(e[+-]?\d+)?|\.\d+)[a-z]*/i;
const IDENT = /^[A-Za-z_$][\w$]*[?!]?/;

/** Index just past a string starting at `i` with quote `q`; a quote not allowed to span lines stops at the line end. */
function endOfString(src: string, i: number, q: string, multi: boolean): number {
  let j = i + q.length;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '\\') { j += 2; continue; }
    if (src.startsWith(q, j)) return j + q.length;
    if (ch === '\n' && !multi) return j;
    j++;
  }
  return src.length;
}

/** Kind of a word: keyword, literal, a Capitalised type, a call, else plain. */
function wordKind(def: LangDef, w: string, after: string): TokenKind {
  const key = def.caseless ? w.toLowerCase() : w;
  if (def.keywords.has(key)) return 'keyword';
  if (def.literals.has(key)) return 'literal';
  if (/^\s*\(/.test(after)) return 'fn';
  if (/^[A-Z][a-z0-9]\w*/.test(w)) return 'type';
  return 'plain';
}

/** One token at `i`, or null to emit one character as punctuation. */
function scanAt(src: string, i: number, def: LangDef): Token | null {
  const rest = src.slice(i, i + 3);
  for (const [open, close] of def.block) {
    if (src.startsWith(open, i)) { const e = src.indexOf(close, i + open.length); return { k: open.startsWith('"') || open.startsWith("'") ? 'string' : 'comment', v: src.slice(i, e < 0 ? src.length : e + close.length) }; }
  }
  for (const l of def.line) {
    if (src.startsWith(l, i) && !(l === '#' && def.vars && src[i - 1] === '$')) { const e = src.indexOf('\n', i); return { k: 'comment', v: src.slice(i, e < 0 ? src.length : e) }; }
  }
  const q = def.quotes.find((x) => rest.startsWith(x));
  if (q) return { k: 'string', v: src.slice(i, endOfString(src, i, q, def.multi.includes(q))) };
  if (def.vars && src[i] === '$') { const m = /^\$(\{[^}\n]{0,120}\}|[\w@#?*]{1,120})/.exec(src.slice(i, i + 200)); if (m) return { k: 'type', v: m[0] }; }
  const ws = /^\s+/.exec(src.slice(i, i + 200));
  if (ws) return { k: 'plain', v: ws[0] };
  const num = /\d|\./.test(src[i]) && !/[\w$]/.test(src[i - 1] ?? '') ? NUMBER.exec(src.slice(i, i + 64)) : null;
  if (num) return { k: 'number', v: num[0] };
  const id = IDENT.exec(src.slice(i, i + 200));
  if (id) return { k: wordKind(def, id[0], src.slice(i + id[0].length, i + id[0].length + 40)), v: id[0] };
  return null;
}

function scanGeneric(src: string, def: LangDef): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const t = scanAt(src, i, def) ?? { k: 'punct' as const, v: src[i] };
    out.push(t);
    i += t.v.length || 1;
  }
  return out;
}

/** Tokens of a line-based language from (regex, kinds of its groups) rules, the rest plain. */
function scanRules(src: string, rules: Array<[RegExp, TokenKind[]]>): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    let hit: { m: RegExpExecArray; kinds: TokenKind[] } | null = null;
    for (const [re, kinds] of rules) {
      re.lastIndex = i;
      const m = re.exec(src);
      if (m && m.index === i && m[0].length) { hit = { m, kinds }; break; }
    }
    // No rule here: a run of blanks or word characters is plain at once, so no rule is tried again inside it.
    if (!hit) { const v = PLAIN_RUN.exec(src.slice(i, i + 200))?.[0] ?? src[i]; out.push({ k: 'plain', v }); i += v.length; continue; }
    hit.kinds.forEach((k, g) => { const v = hit?.m[g + 1]; if (v) out.push({ k, v }); });
    i += hit.m[0].length;
  }
  return out;
}

const RULES: Partial<Record<CodeLang, Array<[RegExp, TokenKind[]]>>> = {
  html: [
    [/(<!--[\s\S]*?(?:-->|$))/y, ['comment']],
    [/(<\/?)([\w:-]+)/y, ['punct', 'tag']],
    // An attribute is a name right before "="; blanks before it are plain runs (no rule spans them).
    [/([\w:@.-]+)(?==)/y, ['attr']],
    [/("[^"]*"|'[^']*')/y, ['string']],
    [/(\/?>)/y, ['punct']],
    [/(&[\w#]+;)/y, ['literal']],
  ],
  css: [
    [/(\/\*[\s\S]*?(?:\*\/|$))/y, ['comment']],
    [/("[^"\n]*"|'[^'\n]*')/y, ['string']],
    [/(@[\w-]+)/y, ['keyword']],
    [/([\w-]+)([ \t]*:)(?![^{\n]*\{)/y, ['property', 'punct']],
    [/(#[\da-fA-F]{3,8}\b|-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?)/y, ['number']],
    [/([.#][\w-]+)/y, ['type']],
    [/([\w-]+)(?=\s*\()/y, ['fn']],
    [/([{}();,>+~])/y, ['punct']],
  ],
  json: [
    [/("(?:[^"\\\n]|\\.)*")([ \t]*:)/y, ['property', 'punct']],
    [/("(?:[^"\\\n]|\\.)*")/y, ['string']],
    [/(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/y, ['number']],
    [/(true|false|null)\b/y, ['literal']],
    [/([{}[\],:])/y, ['punct']],
  ],
  yaml: [
    [/(#.*)/y, ['comment']],
    // Indent, an optional "- ", a key that starts with no blank, then ":". No two parts can take the same characters.
    [/(^|\n)([ \t]*(?:- )?)([^:\n#\s][^:\n#]{0,79}?)(:)(?=\s|$)/y, ['plain', 'plain', 'property', 'punct']],
    [/("(?:[^"\\\n]|\\.)*"|'[^'\n]*')/y, ['string']],
    [/(\b(?:true|false|null|yes|no|on|off)\b)/y, ['literal']],
    [/(-?\b\d+(?:\.\d+)?\b)/y, ['number']],
    [/(---|\.\.\.|[-|>[\]{},])/y, ['punct']],
  ],
  markdown: [
    [/((?:^|\n)```[^\n]*\n[\s\S]*?(?:\n```|$))/y, ['string']],
    [/((?:^|\n)#{1,6} [^\n]*)/y, ['keyword']],
    [/(`[^`\n]+`)/y, ['string']],
    [/(\*\*[^*\n]+\*\*|__[^_\n]+__)/y, ['keyword']],
    [/(\[[^\]\n]+\])(\([^)\n]+\))/y, ['fn', 'attr']],
    [/((?:^|\n)[ \t]*(?:[-*+]|\d{1,9}\.) )/y, ['punct']],
    [/((?:^|\n)> [^\n]*)/y, ['comment']],
  ],
};

/** Adjacent tokens of one kind joined, so a line holds few spans. */
function merge(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of tokens) {
    const last = out[out.length - 1];
    if (last && last.k === t.k) last.v += t.v;
    else out.push({ ...t });
  }
  return out;
}

/** The code as lines of tokens (a token spanning lines is split at each line break). */
export function highlight(code: string, lang: CodeLang): Token[][] {
  if (code.length > HIGHLIGHT_LIMITS.codeChars || code.split('\n').some((l) => l.length > HIGHLIGHT_LIMITS.lineChars)) return code.split('\n').map((l) => (l ? [{ k: 'plain' as const, v: l }] : []));
  const def = DEFS[lang];
  const rules = RULES[lang];
  const tokens = merge(def ? scanGeneric(code, def) : rules ? scanRules(code, rules) : [{ k: 'plain', v: code }]);
  const lines: Token[][] = [[]];
  for (const t of tokens) {
    t.v.split('\n').forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ k: t.k, v: part });
    });
  }
  return lines;
}

/** Colours per theme: calm, readable on a stream; the brand lime carries keywords on dark, a dark olive on light. */
export const CODE_THEME: Record<'dark' | 'light', Record<TokenKind | 'bg' | 'gutter' | 'hlBg' | 'hlBar', string>> = {
  dark: {
    bg: '#111317', plain: '#E8EAED', gutter: '#6B7280', comment: '#8A919B', string: '#FFB36B', number: '#7CC8FF', keyword: '#C7F000', literal: '#FF8FA3',
    type: '#5FD7C5', fn: '#C4B5FD', tag: '#FF7A6B', attr: '#FFD479', property: '#7CC8FF', punct: '#AAB0B8', hlBg: 'rgba(199,240,0,0.14)', hlBar: '#C7F000',
  },
  light: {
    bg: '#FFFFFF', plain: '#0A0A0A', gutter: '#8A8F98', comment: '#6B7280', string: '#B3470B', number: '#0B62C4', keyword: '#4D5E00', literal: '#B4235A',
    type: '#0E7C6B', fn: '#6B3FD4', tag: '#C4281A', attr: '#8A5A00', property: '#0B62C4', punct: '#4A4E55', hlBg: 'rgba(199,240,0,0.32)', hlBar: '#0A0A0A',
  },
};
