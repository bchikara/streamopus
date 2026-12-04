/**
 * The static scan of an imported pack's code (docs/THEME_PACKS.md 3.3). It
 * only warns: the sandbox (no network, opaque origin, strict CSP) is the
 * control, this tells the uploader in plain words what their pack tries and
 * that Cue blocks it. Pure; checked by utils/__checks__/pack-files.check.ts.
 */

export type ScanWhat = 'network' | 'escape' | 'storage' | 'eval' | 'external-url' | 'popup';
export interface ScanWarning { file: string; line: number; what: ScanWhat; text: string }

const RULES: Array<{ what: ScanWhat; re: RegExp }> = [
  { what: 'network', re: /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bimportScripts\s*\(|\bsendBeacon\b|\bRTCPeerConnection\b|\bWebTransport\b/ },
  { what: 'popup', re: /\bwindow\.open\s*\(|\bopen\s*\(\s*['"`]https?:/ },
  { what: 'escape', re: /\b(top|parent|opener)\s*\.\s*(location|document|postMessage|frames)\b|\bdocument\.cookie\b|\bdocument\.domain\b/ },
  { what: 'storage', re: /\b(indexedDB|caches)\b\s*\./ },
  { what: 'eval', re: /\beval\s*\(|\bnew\s+Function\s*\(/ },
  { what: 'external-url', re: /\b(https?:|wss?:)\/\/(?!www\.w3\.org\/)[^\s'"`)]+/ },
];

/** What the uploader reads for each kind of finding. */
export const SCAN_LINES: Record<ScanWhat, string> = {
  network: 'tries to reach the internet; Cue blocks that',
  'external-url': 'points at an address on the internet; Cue blocks loading it',
  escape: 'tries to reach the page around it; Cue blocks that',
  popup: 'tries to open a window; Cue blocks that',
  storage: 'tries to keep data in the browser; Cue gives it none',
  eval: 'builds code from text, which Cue blocks',
};

const CODE = /\.(m?js|css|html)$/i;
const MAX_TOTAL = 60;

/** The first line of each kind of finding per file (one calm line per kind), at most 60 in all. */
export function scanCode(files: Array<{ path: string; text: string }>): ScanWarning[] {
  const out: ScanWarning[] = [];
  for (const f of files) {
    if (!CODE.test(f.path)) continue;
    const seen = new Set<ScanWhat>();
    const lines = f.text.split('\n');
    for (let i = 0; i < lines.length && seen.size < RULES.length; i++) {
      const line = lines[i];
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      for (const r of RULES) {
        const m = seen.has(r.what) ? null : r.re.exec(line);
        if (!m) continue;
        seen.add(r.what);
        out.push({ file: f.path, line: i + 1, what: r.what, text: m[0].slice(0, 80) });
        if (out.length >= MAX_TOTAL) return out;
      }
    }
  }
  return out;
}
