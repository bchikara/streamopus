import { createReadStream } from 'fs';
import { open, type FileHandle } from 'fs/promises';
import { crc32 } from 'zlib';

/**
 * A zip file written to disk one entry at a time, never held in memory (the
 * content export, services/contentExport/). Entries are stored, not
 * compressed: media is already compressed, and stored zips open everywhere.
 * Each local header is written with zero sizes, the data streamed after it
 * while its CRC is worked out, then the header is patched in place, so no
 * data descriptors are needed. Callers keep a file under 4 GB and fewer than
 * 65,535 entries (utils/contentExportRules.ts planParts); this writer refuses
 * anything past those limits instead of writing zip64.
 *
 * Names must already be safe (contentExportRules joinSafe); they are checked
 * again here: relative, '/'-separated, no '..', no backslash, ASCII only.
 */

const LOC = 0x04034b50;
const CEN = 0x02014b50;
const EOCD = 0x06054b50;
const MAX_U32 = 0xffffffff;
const MAX_ENTRIES = 0xffff;
const S_IFREG_644 = (0o100644 << 16) >>> 0;

interface Entry { name: Buffer; crc: number; size: number; offset: number; time: number; date: number }

function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export function checkEntryName(name: string): void {
  if (!name || name.length > 1000 || name.startsWith('/') || name.includes('\\') || /[^\x21-\x7e]/.test(name)) throw new Error(`Unsafe zip entry name: ${JSON.stringify(name)}`);
  if (name.split('/').some((p) => !p || p === '.' || p === '..')) throw new Error(`Unsafe zip entry name: ${JSON.stringify(name)}`);
}

export class ZipFileWriter {
  private entries: Entry[] = [];
  private pos = 0;
  private names = new Set<string>();

  private constructor(private readonly fh: FileHandle, private readonly at: Date) {}

  static async create(filePath: string, at = new Date()): Promise<ZipFileWriter> {
    return new ZipFileWriter(await open(filePath, 'wx', 0o600), at);
  }

  get bytesWritten(): number { return this.pos; }

  private async write(buf: Buffer, position = this.pos): Promise<void> {
    await this.fh.write(buf, 0, buf.length, position);
    if (position === this.pos) this.pos += buf.length;
  }

  private header(e: Omit<Entry, 'offset'>): Buffer {
    const h = Buffer.alloc(30);
    h.writeUInt32LE(LOC, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
    h.writeUInt16LE(e.time, 10); h.writeUInt16LE(e.date, 12); h.writeUInt32LE(e.crc, 14);
    h.writeUInt32LE(e.size, 18); h.writeUInt32LE(e.size, 22); h.writeUInt16LE(e.name.length, 26); h.writeUInt16LE(0, 28);
    return Buffer.concat([h, e.name]);
  }

  private begin(name: string): { name: Buffer; offset: number; time: number; date: number } {
    checkEntryName(name);
    if (this.names.has(name.toLowerCase())) throw new Error(`Duplicate zip entry: ${name}`);
    if (this.entries.length >= MAX_ENTRIES) throw new Error('Too many zip entries');
    this.names.add(name.toLowerCase());
    return { name: Buffer.from(name, 'utf8'), offset: this.pos, ...dosTime(this.at) };
  }

  private async finish(start: { name: Buffer; offset: number; time: number; date: number }, crc: number, size: number): Promise<void> {
    if (size > MAX_U32 || this.pos > MAX_U32) throw new Error('Zip part too large');
    const entry = { ...start, crc: crc >>> 0, size };
    await this.write(this.header(entry), start.offset);
    this.entries.push(entry);
  }

  /** Adds bytes held in memory (manifest, transcripts, JSON). */
  async addBuffer(name: string, data: Buffer): Promise<void> {
    const start = this.begin(name);
    await this.write(this.header({ ...start, crc: 0, size: 0 }));
    await this.write(data);
    await this.finish(start, crc32(data), data.length);
  }

  /** Adds a file from disk, streamed. */
  async addFile(name: string, filePath: string): Promise<number> {
    const start = this.begin(name);
    await this.write(this.header({ ...start, crc: 0, size: 0 }));
    let crc = 0; let size = 0;
    for await (const chunk of createReadStream(filePath, { highWaterMark: 1024 * 1024 })) {
      const b = chunk as Buffer;
      crc = crc32(b, crc); size += b.length;
      if (this.pos + b.length > MAX_U32) throw new Error('Zip part too large');
      await this.write(b);
    }
    await this.finish(start, crc, size);
    return size;
  }

  /** Writes the central directory and closes the file. */
  async close(): Promise<number> {
    const cdStart = this.pos;
    for (const e of this.entries) {
      const c = Buffer.alloc(46);
      c.writeUInt32LE(CEN, 0); c.writeUInt16LE((3 << 8) | 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
      c.writeUInt16LE(e.time, 12); c.writeUInt16LE(e.date, 14); c.writeUInt32LE(e.crc, 16); c.writeUInt32LE(e.size, 20); c.writeUInt32LE(e.size, 24);
      c.writeUInt16LE(e.name.length, 28); c.writeUInt16LE(0, 30); c.writeUInt16LE(0, 32); c.writeUInt16LE(0, 34); c.writeUInt16LE(0, 36);
      c.writeUInt32LE(S_IFREG_644, 38); c.writeUInt32LE(e.offset, 42);
      await this.write(Buffer.concat([c, e.name]));
    }
    const cdSize = this.pos - cdStart;
    if (this.pos > MAX_U32) throw new Error('Zip part too large');
    const end = Buffer.alloc(22);
    end.writeUInt32LE(EOCD, 0); end.writeUInt16LE(0, 4); end.writeUInt16LE(0, 6);
    end.writeUInt16LE(this.entries.length, 8); end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(cdStart, 16); end.writeUInt16LE(0, 20);
    await this.write(end);
    await this.fh.close();
    return this.pos;
  }

  /** Closes without finishing (on failure); the caller removes the file. */
  async abort(): Promise<void> {
    await this.fh.close().catch(() => undefined);
  }
}
