import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { LookFile } from '../../models/LookFile';
import type { EditDoc, EditPerson } from '../../utils/editSchema';
import { logger } from '../../utils/logger';
import { amountOf, builtinLut, fileIdOf, isBuiltinLook, lutFromLevels, mixLut, type LookRef, type Lut } from '../../utils/looks';
import type { Picture } from '../../utils/picture';
import { resolveGrade } from './gradeFilter';

/**
 * A camera's look (utils/looks.ts) in the export. Before the picture is planned, every look in the edit is
 * written as a .cube file in the export's work folder, already mixed with an identity LUT by its intensity
 * (equal to mixing per pixel; looks.ts), and the file's path is put on the look (`file`). The colour chain
 * (pictureFilter.ts colorFilters) then ends its RGB stretch with ffmpeg's lut3d on that file, tetrahedral:
 *
 *   BT.709 -> RGB -> lutrgb (curves) -> colorchannelmixer (saturation) -> lut3d (look) -> BT.709
 *
 * ffmpeg's lut3d drops the fraction when it turns its result back into 8-bit levels (an identity LUT gives
 * 177 for 178; measured with ffmpeg 8.0), so the written values carry half a level more, making it round.
 * A look whose file cannot be found (an imported LUT deleted, or not the edit owner's) is left out and logged.
 */

/** A look ready for the export: the written .cube file. Set here only, never stored. */
export interface ResolvedLook extends LookRef { file?: string }

/** Half an 8-bit level: lut3d truncates, so this makes it round. */
const HALF_LEVEL = 0.5 / 255;

/** A LUT as .cube text, every value moved by `offset`. */
export function cubeText(lut: Lut, offset = 0): string {
  const lines = [`LUT_3D_SIZE ${lut.size}`];
  const d = lut.data;
  for (let i = 0; i < d.length; i += 3) lines.push(`${(d[i] + offset).toFixed(7)} ${(d[i + 1] + offset).toFixed(7)} ${(d[i + 2] + offset).toFixed(7)}`);
  return `${lines.join('\n')}\n`;
}

/** The lut3d filter for a picture's look, or null when it has none ready. */
export function lookFilter(p: Picture | undefined): string | null {
  const file = (p?.look as ResolvedLook | undefined)?.file;
  if (!file) return null;
  // Inside single quotes only a quote and a backslash need escaping in a filter graph.
  return `lut3d=file='${file.replace(/\\/g, '\\\\').replace(/'/g, "'\\''")}':interp=tetrahedral`;
}

/** The LUT of a look id for this owner: a built-in, or their imported file. Null when it is not theirs or gone. */
export async function lutOfLook(id: string, userId: string): Promise<Lut | null> {
  if (isBuiltinLook(id)) return builtinLut(id);
  const fileId = fileIdOf(id);
  if (!fileId || !mongoose.Types.ObjectId.isValid(userId)) return null;
  const row = await LookFile.findOne({ _id: fileId, userId }).select('size levels').lean<{ size: number; levels: unknown }>();
  if (!row) return null;
  const raw = row.levels as { buffer?: unknown } | Uint8Array;
  const bytes = raw instanceof Uint8Array ? raw : raw.buffer instanceof Uint8Array ? raw.buffer : new Uint8Array(0);
  return lutFromLevels(row.size, bytes);
}

/** Writes the look's mixed .cube into `workDir` (once per look and amount); null when its LUT cannot be found. */
async function writeLook(look: LookRef, userId: string, workDir: string, made: Map<string, Promise<string | null>>): Promise<string | null> {
  const amount = amountOf(look);
  const key = `${look.id}|${amount}`;
  let file = made.get(key);
  if (!file) {
    file = (async () => {
      const lut = await lutOfLook(look.id, userId);
      if (!lut) return null;
      const out = path.join(workDir, `look_${crypto.createHash('sha1').update(key).digest('hex').slice(0, 12)}.cube`);
      if (!fs.existsSync(out)) fs.writeFileSync(out, cubeText(mixLut(lut, amount), HALF_LEVEL));
      return out;
    })();
    made.set(key, file);
  }
  return file;
}

async function resolvePicture(p: Picture | undefined, userId: string, workDir: string, made: Map<string, Promise<string | null>>, secondaries: Map<string, string>): Promise<Picture | undefined> {
  p = resolveGrade(p, workDir, secondaries);
  if (!p?.look) return p;
  const file = await writeLook(p.look, userId, workDir, made);
  const next: Picture = { ...p };
  if (file) next.look = { ...p.look, file } as ResolvedLook;
  else { delete next.look; logger.warn('Export: look not found, drawn without it', { look: p.look.id }); }
  return next;
}

/** True when anyone in the edit has a look or an HSL secondary (both are written as .cube files). */
export function docHasLook(doc: EditDoc): boolean {
  const needs = (p: Picture | undefined) => Boolean(p?.look || p?.grade?.hsl);
  return Object.values(doc.people).some((p) => needs(p.camera) || needs(p.screen) || Object.values(p.bySource ?? {}).some((s) => needs(s.camera) || needs(s.screen)));
}

/** The edit with each camera look's .cube written into `workDir` and named on the look. */
export async function resolveLooks(doc: EditDoc, userId: string, workDir: string): Promise<EditDoc> {
  if (!docHasLook(doc)) return doc;
  const made = new Map<string, Promise<string | null>>();
  const secondaries = new Map<string, string>();
  const people: Record<string, EditPerson> = {};
  for (const [id, person] of Object.entries(doc.people)) {
    const next: EditPerson = { ...person };
    if (person.camera) next.camera = await resolvePicture(person.camera, userId, workDir, made, secondaries);
    if (person.screen) next.screen = resolveGrade(person.screen, workDir, secondaries);
    if (person.bySource) {
      const bySource: NonNullable<EditPerson['bySource']> = {};
      for (const [src, pic] of Object.entries(person.bySource)) {
        bySource[src] = { ...pic, ...(pic.camera ? { camera: await resolvePicture(pic.camera, userId, workDir, made, secondaries) } : {}), ...(pic.screen ? { screen: resolveGrade(pic.screen, workDir, secondaries) } : {}) };
      }
      next.bySource = bySource;
    }
    people[id] = next;
  }
  return { ...doc, people };
}
