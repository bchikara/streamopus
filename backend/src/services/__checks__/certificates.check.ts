// Standalone check for attendance certificates: the attendance rule and default minimum
// (utils/certificateRules.ts), heartbeat crediting (dedupe of a second tab, gaps, per-beat and
// total caps), placeholder filling and escaping (rules, PDF text, email HTML), the PDF file's
// structure (header, every xref offset, trailer, startxref, fonts, embedded JPEG and PNG with an
// alpha mask), PNG row filters, the verification code's format and normalising, the design
// sanitiser, and the attendance CSV.
//
//   run (from backend/):  npx tsx src/services/__checks__/certificates.check.ts
//
// Needs nothing running.

import { deflateSync } from 'zlib';
import {
  BEAT_SEC, CODE_SHAPE, DEFAULT_DESIGN, attendanceOf, certificatesDue, creditBeat, defaultMinMinutes, durationText, fillPlaceholders,
  liveCapSec, newCertificateCode, normalCode, sanitizeDesign, type CertificateDesign,
} from '../../utils/certificateRules';
import { PdfCanvas, winAnsi, wrapText } from '../../utils/pdf/pdfDoc';
import { jpegImage, pdfImageOf, pngImage, unfilter } from '../../utils/pdf/pdfImage';
import { certificatePdf } from '../certificatePdf';
import { certificateMail } from '../certificateEmail';
import { attendanceCsv } from '../certificateCsv';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
const MIN = 60000;

// Attendance.
check(defaultMinMinutes(60 * MIN) === 18, 'default is 30% of a one-hour show', defaultMinMinutes(60 * MIN));
check(defaultMinMinutes(45 * MIN) === 14, '30% of 45 min rounds up', defaultMinMinutes(45 * MIN));
check(defaultMinMinutes(0) === 1, 'at least one minute');
const a1 = attendanceOf({ liveSec: 18 * 60, replaySec: 0, minMinutes: 18, replayCounts: false });
check(a1.attended && a1.via === 'live' && a1.minutes === 18, 'exactly the minimum live counts', a1);
const a2 = attendanceOf({ liveSec: 18 * 60 - 1, replaySec: 0, minMinutes: 18, replayCounts: false });
check(!a2.attended && a2.via === null, 'one second short does not', a2);
const a3 = attendanceOf({ liveSec: 10 * 60, replaySec: 10 * 60, minMinutes: 18, replayCounts: false });
check(!a3.attended, 'replay does not count unless the host allows it', a3);
const a4 = attendanceOf({ liveSec: 10 * 60, replaySec: 10 * 60, minMinutes: 18, replayCounts: true });
check(a4.attended && a4.via === 'replay' && a4.minutes === 20, 'live plus replay counts when allowed', a4);
const a5 = attendanceOf({ liveSec: 0, replaySec: 30 * 60, minMinutes: 18, replayCounts: true });
check(a5.attended && a5.replayMinutes === 30 && a5.liveMinutes === 0, 'replay alone counts when allowed', a5);
check(!attendanceOf({ liveSec: -100, replaySec: 0, minMinutes: 0, replayCounts: false }).attended, 'negative watch time and a zero minimum never attend');

// Heartbeats.
const T = 1_700_000_000_000;
const first = creditBeat({ lastAt: null, now: T, totalSec: 0, capSec: 3600 });
check(first.credit === 0 && first.advance, 'first beat starts a stretch with no credit', first);
const normal = creditBeat({ lastAt: T, now: T + 30000, totalSec: 0, capSec: 3600 });
check(normal.credit === 30 && normal.advance, 'a beat 30 s later credits 30 s', normal);
const dup = creditBeat({ lastAt: T, now: T + 5000, totalSec: 0, capSec: 3600 });
check(dup.credit === 0 && !dup.advance, 'a second tab 5 s later is ignored and does not move the clock', dup);
const same = creditBeat({ lastAt: T, now: T, totalSec: 0, capSec: 3600 });
check(same.credit === 0 && !same.advance, 'the same instant twice is ignored', same);
const late = creditBeat({ lastAt: T, now: T + 50000, totalSec: 0, capSec: 3600 });
check(late.credit === BEAT_SEC, 'a late beat credits at most one interval', late);
const slept = creditBeat({ lastAt: T, now: T + 10 * MIN, totalSec: 0, capSec: 3600 });
check(slept.credit === 0 && slept.advance, 'after a long gap nothing is credited but a new stretch starts', slept);
const nearCap = creditBeat({ lastAt: T, now: T + 30000, totalSec: 3590, capSec: 3600 });
check(nearCap.credit === 10, 'credit stops at the cap', nearCap);
check(creditBeat({ lastAt: T, now: T + 30000, totalSec: 3600, capSec: 3600 }).credit === 0, 'nothing past the cap');
check(creditBeat({ lastAt: T + 60000, now: T, totalSec: 0, capSec: 3600 }).credit === 0, 'a clock going backwards credits nothing');
// A client hammering every second for 10 minutes earns no more than one beat per 20 s window.
let last: number | null = null; let total = 0;
for (let t = 0; t <= 600; t++) {
  const c = creditBeat({ lastAt: last, now: T + t * 1000, totalSec: total, capSec: 99999 });
  if (c.advance) last = T + t * 1000;
  total += c.credit;
}
check(total <= 600 && total >= 500, 'beats every second credit no more than real time', total);
const cap1 = liveCapSec({ slotStart: T, slotEnd: T + 60 * MIN, liveStartedAt: null, now: T });
check(cap1 === 75 * 60, 'live cap = booked length + 15 min', cap1);
const cap2 = liveCapSec({ slotStart: T, slotEnd: T + 60 * MIN, liveStartedAt: T, now: T + 90 * MIN });
check(cap2 === 105 * 60, 'a show that ran over raises the cap', cap2);
check(certificatesDue({ status: 'ended', live: false, slotEnd: T + MIN * 60, now: T }), 'due once ended');
check(!certificatesDue({ status: 'ended', live: true, slotEnd: T, now: T }), 'not while still streaming');
check(!certificatesDue({ status: 'scheduled', live: false, slotEnd: T, now: T + 10 * MIN }), 'not within 15 min of the booked end');
check(certificatesDue({ status: 'scheduled', live: false, slotEnd: T, now: T + 16 * MIN }), 'due 15 min after the booked end');
check(!certificatesDue({ status: 'cancelled', live: false, slotEnd: T, now: T + 99 * MIN }), 'never for a cancelled show');

// Placeholders.
const fill = { name: 'Ada Lovelace', event: 'Engines 101', date: 'November 25, 2026', duration: '52 minutes' };
check(fillPlaceholders('{name} attended {event} on {date} for {duration}.', fill) === 'Ada Lovelace attended Engines 101 on November 25, 2026 for 52 minutes.', 'all four placeholders');
check(fillPlaceholders('{ NAME } / {Event}', fill) === 'Ada Lovelace / Engines 101', 'case and spaces inside braces');
check(fillPlaceholders('{unknown} {name}', fill) === '{unknown} Ada Lovelace', 'unknown placeholders stay as typed');
const sneaky = fillPlaceholders('{name} attended {event}', { ...fill, name: '{event}\u0000\nX' });
check(sneaky === 'event X attended Engines 101', 'a name made of braces cannot pull in another value; control characters removed', sneaky);
check(durationText(52) === '52 minutes' && durationText(1) === '1 minute' && durationText(60) === '1 hour' && durationText(95) === '1 h 35 min', 'duration text');

// Design.
const d1 = sanitizeDesign({ title: 'x'.repeat(200), body: 'a\n\n\n\nb\u0007', layout: 'modern', paper: 'letter', minMinutes: 12.7, signImage: '' }, DEFAULT_DESIGN) as CertificateDesign;
check(d1.title.length === 80 && d1.body === 'a\n\nb' && d1.layout === 'modern' && d1.paper === 'letter' && d1.minMinutes === 12, 'design sanitised', d1);
check(typeof sanitizeDesign({ signImage: 'https://evil.example/x.png' }, DEFAULT_DESIGN) === 'string', 'outside signature image refused');
check(typeof sanitizeDesign({ signImage: '/api/setups/assets/12345678-1234-1234-1234-123456789abc.png' }, DEFAULT_DESIGN) === 'object', 'own uploaded image accepted');
const d2 = sanitizeDesign({ layout: 'baroque', paper: 'a3', title: '', minMinutes: -5 }, DEFAULT_DESIGN) as CertificateDesign;
check(d2.layout === 'classic' && d2.paper === 'a4' && d2.title === DEFAULT_DESIGN.title && d2.minMinutes === null, 'bad values fall back', d2);

// Verification code.
const codes = new Set<string>();
for (let i = 0; i < 2000; i++) codes.add(newCertificateCode());
check(codes.size === 2000, '2000 codes are all different');
check([...codes].every((c) => CODE_SHAPE.test(c)), 'every code has the CUE-XXXX-XXXX-XXXX shape', [...codes].find((c) => !CODE_SHAPE.test(c)));
check(newCertificateCode(Buffer.alloc(8)) === 'CUE-0000-0000-0000', 'zero bytes give the zero code');
check(normalCode('cue-7k3m-q9z2-ab4h') === 'CUE-7K3M-Q9Z2-AB4H', 'lower case read');
check(normalCode(' 7K3M Q9Z2 AB4H ') === 'CUE-7K3M-Q9Z2-AB4H', 'spaces and no prefix read');
check(normalCode('CUE-7K3M-Q9Z2-ABOI') === 'CUE-7K3M-Q9Z2-AB01', 'O and I read as 0 and 1');
check(normalCode('CUE-7K3M-Q9Z2-AB4U') === null && normalCode('CUE-7K3M') === null && normalCode({}) === null && normalCode('$ne') === null, 'non-codes refused');

// PDF text encoding.
check(winAnsi('José – “A” 中').join(',') === [74, 111, 115, 0xe9, 32, 0x96, 32, 0x93, 65, 0x94, 32, 63].join(','), 'WinAnsi mapping', winAnsi('José – “A” 中'));
const wrapped = wrapText('one two three four five six seven eight nine ten', 'Helvetica', 12, 80);
check(wrapped.length > 2 && wrapped.join(' ') === 'one two three four five six seven eight nine ten', 'wrap keeps every word', wrapped);

// Pictures.
function pngOf(width: number, height: number, colorType: number, px: Buffer, filter: number): Buffer {
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const stride = width * bpp;
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(stride + 1);
    row[0] = filter;
    for (let x = 0; x < stride; x++) {
      const v = px[y * stride + x];
      const a = x >= bpp ? px[y * stride + x - bpp] : 0;
      const b = y ? px[(y - 1) * stride + x] : 0;
      row[x + 1] = (v - (filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : 0)) & 0xff;
    }
    rows.push(row);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = colorType;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const W = 6; const H = 4;
const rgba = Buffer.alloc(W * H * 4);
for (let i = 0; i < W * H; i++) { rgba[i * 4] = (i * 37) & 255; rgba[i * 4 + 1] = (i * 91) & 255; rgba[i * 4 + 2] = (i * 13) & 255; rgba[i * 4 + 3] = i % 3 ? 255 : 40; }
for (const f of [0, 1, 2, 3]) {
  const img = pngImage(pngOf(W, H, 6, rgba, f));
  check(Boolean(img && img.smask && img.width === W && img.colorSpace === 'DeviceRGB'), `RGBA PNG (filter ${f}) decodes with an alpha mask`);
}
// Paeth by hand: encode one row pair and decode.
const paethPx = Buffer.from([10, 20, 30, 40, 50, 60]);
const paethRaw = Buffer.from([0, 10, 20, 30, 4, 30, 10, 10]); // row 2: (40,50,60) minus Paeth predictions (b=10, then a=40, a=50)
const unf = unfilter(paethRaw, 3, 2, 1);
check(Boolean(unf && unf.equals(paethPx)), 'Paeth filter undone', unf ? [...unf] : null);
const opaque = pngImage(pngOf(3, 2, 2, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]), 1));
check(Boolean(opaque && !opaque.smask), 'an opaque RGB PNG has no mask');
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x20, 0x00, 0x40, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
const ji = jpegImage(jpeg);
check(Boolean(ji && ji.width === 64 && ji.height === 32 && ji.filter === 'DCTDecode'), 'JPEG size read from its frame header', ji);
check(pdfImageOf(Buffer.from('<svg/>')) === null && pdfImageOf(Buffer.from('GIF89a')) === null, 'other formats are not embedded');

// PDF structure.
function structure(pdf: Buffer, label: string): string {
  const s = pdf.toString('latin1');
  check(s.startsWith('%PDF-1.4\n'), `${label}: header`);
  check(s.endsWith('%%EOF\n'), `${label}: ends with %%EOF`);
  const sx = /startxref\n(\d+)\n%%EOF\n$/.exec(s);
  const xrefAt = sx ? Number(sx[1]) : -1;
  check(s.slice(xrefAt, xrefAt + 5) === 'xref\n', `${label}: startxref points at the xref table`, xrefAt);
  const head = /xref\n0 (\d+)\n/.exec(s.slice(xrefAt));
  const count = head ? Number(head[1]) : 0;
  const entries = s.slice(xrefAt + (head?.[0].length ?? 0)).split('\n').slice(0, count);
  check(entries[0] === '0000000000 65535 f ', `${label}: free entry first`);
  let offsetsOk = true;
  for (let i = 1; i < count; i++) {
    const off = Number(entries[i].slice(0, 10));
    if (!entries[i].endsWith(' 00000 n ') || s.slice(off, off + `${i} 0 obj`.length) !== `${i} 0 obj`) { offsetsOk = false; check(false, `${label}: object ${i} offset`, entries[i]); break; }
  }
  check(offsetsOk && count >= 9, `${label}: every xref offset lands on its object`, count);
  check(new RegExp(`trailer\\n<< /Size ${count} /Root 1 0 R /Info 8 0 R >>`).test(s), `${label}: trailer`);
  for (const f of ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique']) check(s.includes(`/BaseFont /${f} /Encoding /WinAnsiEncoding`), `${label}: font ${f}`);
  const len = /4 0 obj\n<< \/Length (\d+) >>\nstream\n/.exec(s);
  const at = len ? s.indexOf('stream\n', len.index) + 7 : -1;
  check(Boolean(len) && s.slice(at + Number(len?.[1]), at + Number(len?.[1]) + 10) === '\nendstream', `${label}: content stream length is exact`);
  return s;
}
const sig = pngImage(pngOf(W, H, 6, rgba, 1));
const input = {
  design: { ...DEFAULT_DESIGN, signName: 'Grace Hopper', signTitle: 'Host' }, fill: { ...fill, name: 'Bobby ) Tj (Tables \\ <x>' }, code: 'CUE-7K3M-Q9Z2-AB4H',
  verifyUrl: 'https://cue.example/certificate/CUE-7K3M-Q9Z2-AB4H', issuer: 'Cue Host', accent: '#C7F000', logo: ji, signature: sig,
};
const classic = structure(certificatePdf(input), 'classic A4 with logo and signature');
check(/\/MediaBox \[0 0 841\.89 595\.28\]/.test(classic), 'A4 landscape page');
check(classic.includes('/Subtype /Image') && classic.includes('/Filter /DCTDecode') && classic.includes('/Filter /FlateDecode /SMask'), 'JPEG logo and PNG signature with its mask embedded');
check((classic.match(/\/Subtype \/Image/g) ?? []).length === 3, 'three image objects (logo, signature, mask)');
check(!classic.includes('Bobby ) Tj') && classic.includes(Buffer.from('Bobby ) Tj (Tables', 'latin1').toString('hex')), 'typed text goes in as hex, never raw');
check(classic.includes(Buffer.from('CUE-7K3M-Q9Z2-AB4H', 'latin1').toString('hex')), 'code printed on the certificate');
const modern = structure(certificatePdf({ ...input, design: { ...input.design, layout: 'modern', paper: 'letter' }, logo: null, signature: null }), 'modern Letter, no pictures');
check(/\/MediaBox \[0 0 792 612\]/.test(modern) && !modern.includes('/Subtype /Image'), 'Letter landscape, no images when none given');
const bare = new PdfCanvas(100, 100).toPdf();
check(bare.toString('latin1').includes('/XObject <<  >>'), 'an empty page still has a valid resource dictionary');

// Email escaping.
const mail = certificateMail({ host: 'A & B', title: '<b>Show</b>', name: '<script>x</script>', code: 'CUE-0000-0000-0000', verifyLink: 'https://cue.example/certificate/CUE-0000-0000-0000', unsubscribeLink: 'https://cue.example/watch/t?unsubscribe=1' });
check(!mail.html.includes('<script>') && mail.html.includes('&lt;script&gt;') && !mail.html.includes('<b>Show'), 'email HTML escapes names and titles');
check(mail.html.includes('unsubscribe=1') && mail.text.includes('CUE-0000-0000-0000'), 'email has the unsubscribe link and the code');

// CSV.
const csv = attendanceCsv([{ registrantId: '1', name: '=HYPERLINK("x")', email: 'a@example.test', liveMinutes: 20, replayMinutes: 3, attended: true, unsubscribed: false,
  certificate: { id: 'c', code: 'CUE-0000-0000-0000', url: 'https://cue.example/certificate/CUE-0000-0000-0000', issuedAt: new Date(T), emailedAt: new Date(T), revokedAt: null } }]);
check(csv.split('\r\n')[1].startsWith('"\'=HYPERLINK(""x"")","a@example.test","20","3","Yes","CUE-0000-0000-0000","Emailed"'), 'CSV row with a defused formula', csv);

process.stdout.write(`certificates: ${pass} passed, ${fail} failed\n`);
if (fail) process.exit(1);
