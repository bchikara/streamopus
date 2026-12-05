import Session from '../models/Session';
import Brand from '../models/Brand';
import Setup, { type ISetup } from '../models/Setup';
import { sanitizeScenes, type Scene } from '../utils/sceneSchema';
import { sanitizeBrand, type BrandKit } from '../utils/brandSchema';
import { isPackSwitch, lookChangeProblem, readIntent, reuseBrand, type FindPack } from '../utils/packLookRules';
import { carriedWords, fieldValues, updatedWords, lookBrandKit, restyleScenes, themePalette, withThemePalette, writeFields, type LookIntent, type LookSummary, type PackManifest } from '../utils/packRestyle';
import { repairUseScenes } from './packs/useRepair';
import { packFinder } from './packs/packFinder';
import { setupWorkspaceId } from './setupDestinations';
import { refreshLiveSessions } from '../controllers/setupController';
import { refreshOverlay } from './overlayLink';
import { sessionOnAir } from './stageState';
import { clearPackShow } from './showControl';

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
function lookScenes(before: Scene[], intent: LookIntent, pack: PackManifest, old: Scene['pack'], find: FindPack): { scenes: Scene[]; summary: LookSummary | null } {
  const was = find(old?.id, old?.version);
  const words = intent.mode === 'change' ? carriedWords(was, pack, before) : intent.mode === 'update' ? updatedWords(was?.id === pack.id ? was : undefined, pack, before) : fieldValues(pack, before);
  const values = { ...words, ...(intent.fields ?? {}) };
  if (intent.mode === 'tune') return { scenes: withThemePalette(intent.fields ? writeFields(before, pack, values) : before, pack, intent.palette), summary: null };
  // An imported pack's palette (its theme layers' prop): the one asked for, else the one the setup already uses with this pack.
  const r = restyleScenes(before, pack, values, intent.mode);
  return { ...r, scenes: withThemePalette(r.scenes, pack, intent.palette ?? themePalette(pack, before)) };
}

/** Cue's packs and this setup's workspace packs made in the builder, for every pack the setup, its kit or the request names. */
async function finderFor(setup: ISetup, before: Scene[], body: Record<string, unknown>, current: BrandKit | null): Promise<FindPack> {
  const ids = [body.packId, current?.pack, ...before.map((s) => s.pack?.id)];
  return packFinder(await setupWorkspaceId(setup), ids);
}

export async function applyLook(setup: ISetup, body: unknown, opts: ApplyOptions = {}): Promise<LookOutcome> {
  const raw = isObj(body) ? body : {};
  // A setup made with "Use" before the server tagged its scenes gets its tags first (services/packs/useRepair.ts).
  await repairUseScenes(setup);
  // Compared in the same cleaned shape, so older rows saved before a field existed still match.
  const cleaned = sanitizeScenes(Array.isArray(setup.scenes) ? setup.scenes : []);
  const before: Scene[] = typeof cleaned === 'string' ? [] : cleaned;
  const doc = setup.brandId ? await Brand.findById(setup.brandId).lean() : null;
  const current = doc ? sanitizeBrand(doc) : null;
  const find = await finderFor(setup, before, raw, current);
  const read = readIntent(body, find);
  if (typeof read === 'string') return { ok: false, status: 400, message: read };
  const { intent, pack } = read;
  if (!opts.live && typeof raw.scenesRev === 'number' && raw.scenesRev !== (setup.scenesRev ?? 0)) {
    return { ok: false, status: 409, message: 'These scenes were changed in another tab or device.', setup };
  }
  // The pack the setup is on: the first pack scene whose pack Cue still has (a removed or turned-off pack's leftover scene is the creator's own).
  const oldPack = before.find((s) => s.pack && find(s.pack.id, s.pack.version))?.pack;
  const built = lookScenes(before, intent, pack, oldPack, find);
  const scenes = sanitizeScenes(built.scenes);
  if (typeof scenes === 'string') return { ok: false, status: 400, message: scenes };
  const problem = lookChangeProblem(before, scenes, find);
  if (problem) return { ok: false, status: 400, message: problem };
  const brand = lookBrandKit(pack, intent, current, Boolean(opts.live));
  const switched = isPackSwitch({ scenes: before, brand: current }, { scenes, brand });
  if (opts.live && switched && raw.confirm !== true) {
    const s = await Session.findById(opts.live.sessionId).select('recordingActive recordProgram audioOnly').lean();
    if (s && await sessionOnAir(opts.live.sessionId, s)) return { ok: false, status: 409, needsConfirm: true, message: 'You are on air. Viewers see the change.' };
  }
  const stored = await storeBrand(setup, brand);
  // A setup still named after the pack it was made from follows the switch, so the studio never says "Setup Neon Vice" on Signal.
  if (switched && oldPack && setup.name === find(oldPack.id, oldPack.version)?.name) setup.name = pack.name;
  setup.scenesRev = (setup.scenesRev ?? 0) + 1;
  setup.set('scenes', scenes);
  setup.markModified('scenes');
  await setup.save();
  // From the Show panel the restyled scene is what goes out now (the Setups tab keeps the on-air pin, like the scene editor).
  if (opts.live) await Session.updateOne({ _id: opts.live.sessionId }, { $unset: { 'live.pinned': 1 } });
  // A new pack takes the old pack's ticker, lower third and moment off air; the broadcast below carries it.
  if (opts.live && switched) await clearPackShow(opts.live.sessionId);
  await refreshLiveSessions(String(setup._id), String(setup.userId), setup.isDefault);
  if (setup.overlayHash) await refreshOverlay(String(setup._id));
  return { ok: true, setup, brand: stored, switched, summary: built.summary };
}
