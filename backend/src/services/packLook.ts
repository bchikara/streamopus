import Session from '../models/Session';
import Brand from '../models/Brand';
import Setup, { type ISetup } from '../models/Setup';
import { sanitizeScenes, type Scene } from '../utils/sceneSchema';
import { sanitizeBrand, type BrandKit } from '../utils/brandSchema';
import { isPackSwitch, lookChangeProblem, readIntent, reuseBrand } from '../utils/packLookRules';
import { carriedWords, fieldValues, lookBrandKit, packManifest, restyleScenes, writeFields, type LookIntent, type LookSummary, type PackManifest } from '../utils/packRestyle';
import { refreshLiveSessions } from '../controllers/setupController';
import { refreshOverlay } from './overlayLink';
import { sessionOnAir } from './stageState';

/**
 * Changing a setup's look (docs/THEME_PACKS.md section 11): the Setups Look
 * tab and the Show panel's Look card. The request says what the creator chose
 * (`mode`, `packId`, palette, colours, fonts, words, logo); the scenes and the
 * brand kit are built here from Cue's own pack manifests
 * (utils/packRestyle.ts) and checked (utils/packLookRules.ts) before one
 * write. From the Show panel the change goes to air at once: the on-air
 * scene's pin (services/stageState.ts onAirVersion) is dropped, so every
 * renderer gets the restyled scene through the usual stage state; a scene
 * whose pack changed plays the new pack's stinger as it arrives (frontend
 * components/stage/SceneTransition.tsx). A switch of pack on air needs
 * `confirm` (owner, 2026-12-03).
 */

export type LookOutcome =
  | { ok: true; setup: ISetup; brand: BrandKit & { id: string }; switched: boolean; summary: LookSummary | null }
  | { ok: false; status: number; message: string; needsConfirm?: boolean; setup?: ISetup };

interface ApplyOptions {
  /** The Show panel: the change goes to air, a pack switch on air must be confirmed, the creator's name and logo stay. */
  live?: { sessionId: string };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

async function storeBrand(setup: ISetup, incoming: BrandKit): Promise<BrandKit & { id: string }> {
  const doc = setup.brandId ? await Brand.findById(setup.brandId) : null;
  const others = doc ? await Setup.exists({ brandId: doc._id, _id: { $ne: setup._id } }) : null;
  if (doc && reuseBrand(doc, Boolean(others), incoming.pack)) {
    doc.set(incoming);
    await doc.save();
    return { ...incoming, id: String(doc._id) };
  }
  const made = await Brand.create({ ...incoming, userId: setup.userId, ...(setup.workspaceId ? { workspaceId: setup.workspaceId } : {}) });
  setup.set('brandId', made._id);
  return { ...incoming, id: String(made._id) };
}

/** The setup's scenes after the intent, built from the manifest. A change of pack carries only the words the creator typed. */
function lookScenes(before: Scene[], intent: LookIntent, pack: PackManifest, oldPackId: string | undefined): { scenes: Scene[]; summary: LookSummary | null } {
  const words = intent.mode === 'change' ? carriedWords(packManifest(oldPackId), pack, before) : fieldValues(pack, before);
  const values = { ...words, ...(intent.fields ?? {}) };
  if (intent.mode === 'tune') return { scenes: intent.fields ? writeFields(before, pack, values) : before, summary: null };
  return restyleScenes(before, pack, values, intent.mode);
}

export async function applyLook(setup: ISetup, body: unknown, opts: ApplyOptions = {}): Promise<LookOutcome> {
  const read = readIntent(body);
  if (typeof read === 'string') return { ok: false, status: 400, message: read };
  const { intent, pack } = read;
  const raw = isObj(body) ? body : {};
  if (!opts.live && typeof raw.scenesRev === 'number' && raw.scenesRev !== (setup.scenesRev ?? 0)) {
    return { ok: false, status: 409, message: 'These scenes were changed in another tab or device.', setup };
  }
  // Compared in the same cleaned shape, so older rows saved before a field existed still match.
  const cleaned = sanitizeScenes(Array.isArray(setup.scenes) ? setup.scenes : []);
  const before: Scene[] = typeof cleaned === 'string' ? [] : cleaned;
  const built = lookScenes(before, intent, pack, before.find((s) => s.pack)?.pack?.id);
  const scenes = sanitizeScenes(built.scenes);
  if (typeof scenes === 'string') return { ok: false, status: 400, message: scenes };
  const problem = lookChangeProblem(before, scenes);
  if (problem) return { ok: false, status: 400, message: problem };
  const doc = setup.brandId ? await Brand.findById(setup.brandId).lean() : null;
  const current = doc ? sanitizeBrand(doc) : null;
  const brand = lookBrandKit(pack, intent, current, Boolean(opts.live));
  const switched = isPackSwitch({ scenes: before, brand: current }, { scenes, brand });
  if (opts.live && switched && raw.confirm !== true) {
    const s = await Session.findById(opts.live.sessionId).select('recordingActive recordProgram audioOnly').lean();
    if (s && await sessionOnAir(opts.live.sessionId, s)) return { ok: false, status: 409, needsConfirm: true, message: 'You are on air. Viewers see the change.' };
  }
  const stored = await storeBrand(setup, brand);
  setup.scenesRev = (setup.scenesRev ?? 0) + 1;
  setup.set('scenes', scenes);
  setup.markModified('scenes');
  await setup.save();
  // From the Show panel the restyled scene is what goes out now (the Setups tab keeps the on-air pin, like the scene editor).
  if (opts.live) await Session.updateOne({ _id: opts.live.sessionId }, { $unset: { 'live.pinned': 1 } });
  await refreshLiveSessions(String(setup._id), String(setup.userId), setup.isDefault);
  if (setup.overlayHash) await refreshOverlay(String(setup._id));
  return { ok: true, setup, brand: stored, switched, summary: built.summary };
}
