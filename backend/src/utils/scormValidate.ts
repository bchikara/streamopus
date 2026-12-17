import { NS, SCHEMA_VERSION } from './scormManifest';
import type { ScormVersion } from './lmsRules';

/**
 * A SCORM package checker (adv-scorm-lms), pure, used by the checks on every
 * manifest Cue writes. It follows the content-package rules of the ADL
 * conformance test suite and the import errors SCORM Cloud reports:
 * well-formed XML; the CP and ADLCP namespaces of the version; metadata
 * schema "ADL SCORM" and the version's schemaversion; a default organization
 * that exists; every item titled and pointing at a resource that exists;
 * identifiers unique and valid xsd:ID; resources typed webcontent with the
 * version's scormtype attribute (case matters); every href relative, inside
 * the package and present in it; the launch file listed; masteryscore 0-100
 * (1.2) and completionThreshold 0-1 (2004).
 *
 * The XML reader below is deliberately small: elements, attributes, text,
 * the XML declaration and comments. Anything else (DOCTYPE, CDATA,
 * processing instructions) is refused, which also keeps entity tricks out.
 */

export interface XmlNode { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string }

const NAME = /^[A-Za-z_][\w.:-]*$/;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function unescape(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) => {
    if (e.startsWith('#x')) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCodePoint(parseInt(e.slice(1), 10));
    if (e in ENTITIES) return ENTITIES[e];
    throw new Error(`Unknown entity ${m}`);
  });
}

function readAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /\s*([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/gy;
  let m: RegExpExecArray | null;
  let at = 0;
  while ((m = re.exec(raw)) !== null) {
    if (!NAME.test(m[1])) throw new Error(`Bad attribute name ${m[1]}`);
    if (m[1] in attrs) throw new Error(`Attribute ${m[1]} given twice`);
    attrs[m[1]] = unescape(m[3] ?? m[4] ?? '');
    at = re.lastIndex;
  }
  if (raw.slice(at).trim()) throw new Error(`Bad attributes: ${raw.slice(at, at + 40)}`);
  return attrs;
}

/** Parses a small XML document; throws on anything not well-formed. */
export function parseXml(xml: string): XmlNode {
  let s = xml.replace(/^﻿/, '');
  s = s.replace(/^<\?xml\s[^?]*\?>/, '');
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const re = /<!--[\s\S]*?-->|<(\/?)([^\s/>]+)([^>]*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  let consumed = 0;
  while ((m = re.exec(s)) !== null) {
    if (m.index !== consumed) throw new Error('Stray markup');
    consumed = re.lastIndex;
    if (m[0].startsWith('<!--')) continue;
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) { top.text += unescape(m[5]); continue; }
    const [, close, name, rest, selfClose] = m;
    if (!NAME.test(name)) throw new Error(`Bad element name ${name}`);
    if (close) {
      if (rest.trim() || top.name !== name) throw new Error(`Unexpected </${name}>`);
      stack.pop();
      continue;
    }
    const node: XmlNode = { name, attrs: readAttrs(rest), children: [], text: '' };
    top.children.push(node);
    if (!selfClose) stack.push(node);
  }
  if (consumed !== s.length) throw new Error('Stray markup');
  if (stack.length !== 1) throw new Error(`Unclosed <${stack[stack.length - 1].name}>`);
  const elements = root.children;
  if (elements.length !== 1 || root.text.trim()) throw new Error('A document has exactly one root element');
  return elements[0];
}

const kids = (n: XmlNode, name: string): XmlNode[] => n.children.filter((c) => c.name === name);
const kid = (n: XmlNode, name: string): XmlNode | undefined => n.children.find((c) => c.name === name);
const ID = /^[A-Za-z_][A-Za-z0-9._-]*$/;

/** A package-relative path: no scheme, no leading '/', no '..', no backslash, no empty part. */
export function safeHref(href: string): boolean {
  if (!href || href.length > 500 || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('/') || href.includes('\\')) return false;
  return href.split('/').every((p) => p && p !== '.' && p !== '..');
}

function walkItems(n: XmlNode, out: XmlNode[]): void {
  for (const item of kids(n, 'item')) { out.push(item); walkItems(item, out); }
}

function checkHeader(m: XmlNode, version: ScormVersion, errs: string[]): void {
  const ns = NS[version];
  if (m.name !== 'manifest') errs.push('The root element must be <manifest>.');
  if (m.attrs.xmlns !== ns.cp) errs.push(`The manifest namespace must be ${ns.cp}.`);
  if (m.attrs['xmlns:adlcp'] !== ns.adlcp) errs.push(`The adlcp namespace must be ${ns.adlcp}.`);
  const meta = kid(m, 'metadata');
  if (kid(meta ?? m, 'schema')?.text.trim() !== 'ADL SCORM') errs.push('metadata/schema must be "ADL SCORM".');
  if (kid(meta ?? m, 'schemaversion')?.text.trim() !== SCHEMA_VERSION[version]) errs.push(`metadata/schemaversion must be "${SCHEMA_VERSION[version]}".`);
}

function checkItem(item: XmlNode, version: ScormVersion, resIds: Set<string>, errs: string[]): void {
  if (!kid(item, 'title')?.text.trim()) errs.push(`Item ${item.attrs.identifier} has no title.`);
  const ref = item.attrs.identifierref;
  const leaf = kids(item, 'item').length === 0;
  if (leaf && !ref) errs.push(`Leaf item ${item.attrs.identifier} must point at a resource.`);
  if (ref && !resIds.has(ref)) errs.push(`Item ${item.attrs.identifier} points at a resource that does not exist (${ref}).`);
  const mastery = kid(item, 'adlcp:masteryscore');
  if (mastery && (version !== 'scorm12' || !/^\d{1,3}$/.test(mastery.text.trim()) || Number(mastery.text) > 100)) errs.push('adlcp:masteryscore must be a whole number from 0 to 100 (SCORM 1.2 only).');
  const threshold = kid(item, 'adlcp:completionThreshold');
  if (threshold) {
    const v = Number(threshold.attrs.minProgressMeasure);
    if (version !== 'scorm2004' || !(v >= 0 && v <= 1)) errs.push('adlcp:completionThreshold minProgressMeasure must be from 0 to 1 (SCORM 2004 only).');
  }
}

function checkResources(m: XmlNode, version: ScormVersion, files: Set<string>, errs: string[]): Set<string> {
  const listed = new Set<string>();
  const res = kids(kid(m, 'resources') ?? m, 'resource');
  if (res.length === 0) errs.push('There are no resources.');
  const typeAttr = version === 'scorm12' ? 'adlcp:scormtype' : 'adlcp:scormType';
  for (const r of res) {
    const t = r.attrs[typeAttr];
    if (r.attrs.type !== 'webcontent') errs.push(`Resource ${r.attrs.identifier} must have type="webcontent".`);
    if (t !== 'sco' && t !== 'asset') errs.push(`Resource ${r.attrs.identifier} needs ${typeAttr}="sco" or "asset".`);
    const hrefs = kids(r, 'file').map((f) => f.attrs.href ?? '');
    if (t === 'sco' && !r.attrs.href) errs.push(`SCO ${r.attrs.identifier} has no launch href.`);
    if (r.attrs.href && !hrefs.includes(r.attrs.href)) errs.push(`The launch file ${r.attrs.href} is not listed in its resource.`);
    for (const h of r.attrs.href ? [r.attrs.href, ...hrefs] : hrefs) {
      if (!safeHref(h)) errs.push(`Unsafe file path in the manifest: ${JSON.stringify(h)}.`);
      else if (!files.has(h)) errs.push(`The manifest lists ${h}, which is not in the package.`);
      listed.add(h);
    }
  }
  return listed;
}

export interface Validation { ok: boolean; errors: string[]; warnings: string[] }

/**
 * Checks a manifest against the package's file list (every path in the zip
 * except imsmanifest.xml). Warnings: files in the zip the manifest does not list.
 */
export function validateScorm(xml: string, version: ScormVersion, packageFiles: string[]): Validation {
  const errs: string[] = [];
  let m: XmlNode;
  try { m = parseXml(xml); } catch (e) { return { ok: false, errors: [`Not well-formed XML: ${(e as Error).message}`], warnings: [] }; }
  checkHeader(m, version, errs);
  const ids = new Map<string, number>();
  const count = (n: XmlNode): void => { if (n.attrs.identifier !== undefined) ids.set(n.attrs.identifier, (ids.get(n.attrs.identifier) ?? 0) + 1); n.children.forEach(count); };
  count(m);
  for (const [id, n] of ids) {
    if (!ID.test(id)) errs.push(`Identifier ${JSON.stringify(id)} is not a valid xsd:ID.`);
    if (n > 1) errs.push(`Identifier ${id} is used ${n} times.`);
  }
  const resIds = new Set(kids(kid(m, 'resources') ?? m, 'resource').map((r) => r.attrs.identifier));
  const orgs = kid(m, 'organizations');
  const orgList = orgs ? kids(orgs, 'organization') : [];
  if (!orgs || orgList.length === 0) errs.push('There is no organization.');
  else if (!orgList.some((o) => o.attrs.identifier === orgs.attrs.default)) errs.push('organizations/@default does not name an organization.');
  for (const org of orgList) {
    if (!kid(org, 'title')?.text.trim()) errs.push(`Organization ${org.attrs.identifier} has no title.`);
    const items: XmlNode[] = [];
    walkItems(org, items);
    if (items.length === 0) errs.push(`Organization ${org.attrs.identifier} has no items.`);
    items.forEach((it) => checkItem(it, version, resIds, errs));
  }
  const files = new Set(packageFiles);
  const listed = checkResources(m, version, files, errs);
  const warnings = packageFiles.filter((f) => !listed.has(f)).map((f) => `${f} is in the package but not listed in the manifest.`);
  return { ok: errs.length === 0, errors: errs, warnings };
}
