import { createRequire } from 'node:module';

/**
 * @xmldom/xmldom (MIT, pinned, also what @node-saml/node-saml and xml-crypto
 * parse with) behind a few types of our own. Its type file pulls the
 * browser's DOM library into the whole backend (`/// <reference lib="dom" />`),
 * which changes Node's fetch types elsewhere, so it is loaded without them.
 */

export interface XNode { nodeType: number; parentNode: XNode | null; textContent: string | null; childNodes: ArrayLike<XNode> }
export interface XElement extends XNode {
  namespaceURI: string | null;
  localName: string;
  getAttribute(name: string): string | null;
  getElementsByTagNameNS(ns: string, name: string): ArrayLike<XElement>;
}
export interface XDocument { documentElement: XElement | null; getElementsByTagNameNS(ns: string, name: string): ArrayLike<XElement> }

interface ErrorHandler { warning: (m: string) => void; error: (m: string) => void; fatalError: (m: string) => void }
interface Xmldom { DOMParser: new (o: { errorHandler: ErrorHandler }) => { parseFromString(xml: string, type: string): XDocument } }

const xmldom = createRequire(__filename)('@xmldom/xmldom') as Xmldom;

/** Parses XML; null on any parser error or warning-level failure, or a DOCTYPE/ENTITY (XXE, entity expansion). */
export function parseXml(xml: string): XDocument | null {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  let failed = false;
  const parser = new xmldom.DOMParser({ errorHandler: { warning: () => undefined, error: () => { failed = true; }, fatalError: () => { failed = true; } } });
  try {
    const doc = parser.parseFromString(xml, 'text/xml');
    return failed || !doc?.documentElement ? null : doc;
  } catch {
    return null;
  }
}
