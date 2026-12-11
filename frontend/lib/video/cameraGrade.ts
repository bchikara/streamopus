import { builtinLut, isBuiltinLook, type Lut } from '@/lib/edit/looks';
import { lutMissing, lutNow, onLutsChanged } from '@/lib/edit/looksApi';
import { bakeLook, colourNeutral, NO_GRADE, type CameraGrade, type CameraLook } from './cameraLook';

/**
 * A camera look (lib/video/cameraLook.ts) made ready for the grading stage: the look's LUT found (a
 * built-in at once; an imported .cube from the person's library, the same one the editor uses, fetched
 * once), then baked with the colour settings into one table. An imported look that cannot be loaded
 * (deleted, signed out, a guest without an account) leaves the colour settings on and the look off.
 */

const WAIT_MS = 8000;

function waitForLut(id: string): Promise<Lut | null> {
  return new Promise((resolve) => {
    const done = (lut: Lut | null) => { off(); clearTimeout(timer); resolve(lut); };
    const off = onLutsChanged(() => {
      const lut = lutNow(id);
      if (lut) done(lut);
      else if (lutMissing(id)) done(null);
    });
    const timer = setTimeout(() => done(null), WAIT_MS);
  });
}

async function lookLutOf(id: string | null): Promise<Lut | null> {
  if (!id) return null;
  if (isBuiltinLook(id)) return builtinLut(id);
  const now = lutNow(id);
  if (now) return now;
  if (lutMissing(id)) return null;
  return waitForLut(id);
}

export async function resolveGrade(look: CameraLook): Promise<CameraGrade> {
  if (colourNeutral(look)) return look.smooth > 0 || look.frame ? { lut: null, smooth: look.smooth, frame: look.frame } : NO_GRADE;
  const lookLut = await lookLutOf(look.lookAmount > 0 ? look.lookId : null);
  return { lut: bakeLook(look, lookLut), smooth: look.smooth, frame: look.frame };
}
