// A small strict XML reader for the checks (no dependency): elements, attributes and text, with
// every closing tag matched to its opening one. Throws on anything malformed. Not for production use.

export interface XmlNode { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string }

const unescape = (s: string) => s.replace(/&(lt|gt|amp|quot|apos);/g, (_m, e: string) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e] as string));

function attrsOf(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w:.-]+)="([^"<]*)"/g;
  let rest = raw;
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    if (m[1] in out) throw new Error(`duplicate attribute ${m[1]}`);
    out[m[1]] = unescape(m[2]);
    rest = rest.replace(m[0], '');
  }
  if (rest.trim()) throw new Error(`bad attributes: ${rest.trim().slice(0, 40)}`);
  return out;
}

export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const re = /<\?[^?]*\?>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|([^<]+)|(<)/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[6]) throw new Error(`stray < at ${m.index}`);
    if (m[5] !== undefined) {
      if (/&(?!(lt|gt|amp|quot|apos);)/.test(m[5])) throw new Error(`bare & at ${m.index}`);
      stack[stack.length - 1].text += unescape(m[5]);
      continue;
    }
    if (!m[2]) continue;
    if (m[1]) {
      const open = stack.pop();
      if (!open || open.name !== m[2]) throw new Error(`</${m[2]}> closes <${open?.name}>`);
      continue;
    }
    const node: XmlNode = { name: m[2], attrs: attrsOf(m[3] ?? ''), children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!m[4]) stack.push(node);
  }
  if (stack.length !== 1) throw new Error(`<${stack[stack.length - 1].name}> never closed`);
  const elements = root.children;
  if (elements.length !== 1) throw new Error('one root element expected');
  if (root.text.trim()) throw new Error('text outside the root');
  return elements[0];
}

/** Every descendant (depth first) named `name`. */
export function all(node: XmlNode, name: string): XmlNode[] {
  return node.children.flatMap((c) => [...(c.name === name ? [c] : []), ...all(c, name)]);
}
export const child = (node: XmlNode, name: string): XmlNode | undefined => node.children.find((c) => c.name === name);
export const textOf = (node: XmlNode, name: string): string => (child(node, name)?.text ?? '').trim();
