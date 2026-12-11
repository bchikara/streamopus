import mongoose from 'mongoose';
import Brand from '../models/Brand';
import { publicBrand, sanitizeBrand, type BrandKit } from '../utils/brandSchema';
import { homeFilter, sameHome, workspaceScope } from './workspaceAccess';

/**
 * Which brand kit applies where (collab-brand-kit). Canva's Brand Kit
 * pattern: a team has one default kit and every surface starts from it, so
 * the look is set once. A setup, webinar or template may name another kit
 * of the same workspace; a kit of another workspace is never used.
 *
 * Roles: the workspace's own kits (no `pack`) are changed by owners and
 * admins and used by everyone; a kit a show pack made for one setup is that
 * setup's look and editors may change it.
 */

type Id = mongoose.Types.ObjectId;
interface Home { userId?: unknown; workspaceId?: unknown }
export interface KitRow extends BrandKit { _id: Id; userId: Id; workspaceId?: Id; isDefault?: boolean; updatedAt?: Date }

export { canChangeKit, KIT_ADMIN_MESSAGE } from '../utils/brandRules';

/** The default kit among documents matching `filter` (a workspace's), else the one changed last; null when it has none. */
export async function defaultKitIn(filter: Record<string, unknown>): Promise<KitRow | null> {
  const chosen = await Brand.findOne({ ...filter, isDefault: true, pack: { $exists: false } }).lean<KitRow | null>();
  // Without a chosen default, the workspace kit changed last; a pack's look for one setup is never the workspace's.
  return chosen ?? Brand.findOne({ ...filter, pack: { $exists: false } }).sort({ updatedAt: -1 }).lean<KitRow | null>();
}

/** The kit of the workspace this person works in now. */
export async function workspaceKit(userId: string): Promise<KitRow | null> {
  return defaultKitIn((await workspaceScope(userId)).filter);
}

/** The default kit of the workspace a document (setup, webinar, show) lives in. */
export async function kitForHome(doc: Home): Promise<KitRow | null> {
  return defaultKitIn(await homeFilter(doc));
}

/** A kit by id, only when it lives in the same workspace as `doc`; null otherwise (another workspace's kit is never used). */
export async function kitInHome(doc: Home, brandId: unknown): Promise<KitRow | null> {
  if (!brandId || !mongoose.Types.ObjectId.isValid(String(brandId))) return null;
  const kit = await Brand.findById(String(brandId)).lean<KitRow | null>();
  return kit && (await sameHome(doc, kit)) ? kit : null;
}

/** The kit a setup draws with: its own when set (same workspace only), else its workspace's default. */
export async function kitForSetup(setup: Home & { brandId?: unknown }): Promise<KitRow | null> {
  return (await kitInHome(setup, setup.brandId)) ?? kitForHome(setup);
}

/** As the stream renderer and overlay pages get it: cleaned, without the voice notes. */
export const stageKit = (kit: KitRow | null): BrandKit | null => (kit ? publicBrand(sanitizeBrand(kit)) : null);

/** Makes `brandId` the only default kit of its workspace. */
export async function setDefaultKit(kit: Home & { _id: unknown }): Promise<void> {
  const filter = await homeFilter(kit);
  await Brand.updateMany({ ...filter, isDefault: true, _id: { $ne: kit._id } }, { $set: { isDefault: false } });
  await Brand.updateOne({ _id: kit._id }, { $set: { isDefault: true } });
}

/** The voice notes the AI writing follows for this person's current workspace; '' when none. */
export async function brandVoiceFor(userId: string): Promise<string> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return '';
  const kit = await workspaceKit(userId);
  return typeof kit?.voice === 'string' ? kit.voice : '';
}
