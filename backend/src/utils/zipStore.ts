import { crc32 } from 'zlib';

/**
 * A ZIP archive with every file stored as is (no compression): enough for a
 * download pack of a few text drafts and PNG cards, which are compressed
 * already. Names are UTF-8 (flag bit 11). Checked by
 * utils/__checks__/zip-store.check.ts, which also lists the archive with the
 * system `unzip` when there is one.
 */

export interface ZipEntry { name: string; data: Buffer }

const UTF8 = 0x0800;

/** MS-DOS time and date fields (2-second steps, years from 1980). */
function dosTime(at: Date): { time: number; date: number } {
  const y = Math.max(1980, at.getFullYear());
  return {
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | Math.floor(at.getSeconds() / 2),
    date: ((y - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  };
}

function localHeader(name: Buffer, data: Buffer, crc: number, t: { time: number; date: number }): Buffer {
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(UTF8, 6); h.writeUInt16LE(0, 8);
  h.writeUInt16LE(t.time, 10); h.writeUInt16LE(t.date, 12); h.writeUInt32LE(crc, 14);
  h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
  return h;
}

function centralHeader(name: Buffer, data: Buffer, crc: number, t: { time: number; date: number }, offset: number): Buffer {
  const h = Buffer.alloc(46);
  h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(UTF8, 8); h.writeUInt16LE(0, 10);
  h.writeUInt16LE(t.time, 12); h.writeUInt16LE(t.date, 14); h.writeUInt32LE(crc, 16);
  h.writeUInt32LE(data.length, 20); h.writeUInt32LE(data.length, 24); h.writeUInt16LE(name.length, 28);
  // Extra, comment, disk, internal and external attributes stay 0.
  h.writeUInt32LE(offset, 42);
  return h;
}

/** Repeated names get " (2)", " (3)" before the extension, so no file overwrites another when unpacked. */
export function uniqueNames(names: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  return names.map((n) => {
    let out = n;
    for (let k = 2; seen.has(out.toLowerCase()); k++) {
      const dot = n.lastIndexOf('.');
      out = dot > 0 ? `${n.slice(0, dot)} (${k})${n.slice(dot)}` : `${n} (${k})`;
    }
    seen.add(out.toLowerCase());
    return out;
  });
}

export function zipStore(entries: ReadonlyArray<ZipEntry>, at = new Date()): Buffer {
  if (entries.length > 0xffff) throw new Error('Too many files for one archive');
  const t = dosTime(at);
  const names = uniqueNames(entries.map((e) => e.name));
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  entries.forEach((e, i) => {
    const name = Buffer.from(names[i], 'utf8');
    const crc = crc32(e.data) >>> 0;
    const local = localHeader(name, e.data, crc, t);
    central.push(centralHeader(name, e.data, crc, t, offset), name);
    parts.push(local, name, e.data);
    offset += local.length + name.length + e.data.length;
  });
  const cd = Buffer.concat(central);
  if (offset + cd.length > 0xffffffff) throw new Error('Archive too large');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
