import { NextFunction, Request, Response } from 'express';
import { auditOnDoc } from '../services/audit/auditLog';
import mongoose from 'mongoose';
import multer from 'multer';
import Brand, { type IBrand } from '../models/Brand';
import Setup from '../models/Setup';
import { sanitizeBrand, DEFAULT_BRAND, MAX_FONT_FILES, FAMILY, FONTS } from '../utils/brandSchema';
import { brandContrast } from '../utils/brandContrast';
import { refreshLiveSessions } from './setupController';
import { logger } from '../utils/logger';
import { actionFor, canOnDoc, roleForDoc, workspaceScope } from '../services/workspaceAccess';
import { canChangeKit, KIT_ADMIN_MESSAGE, setDefaultKit } from '../services/brandKits';
import { familyFrom, MAX_FONT_BYTES, storeFont } from '../services/brandFonts';
import type { WorkspaceRole } from '../utils/workspaceRoles';

/**
 * REST for brand kits (collab-brand-kit), current workspace only. Canva's
 * Brand Kit roles: owners and admins change the workspace's kits and pick the
 * default; everyone else uses them (services/brandKits.ts). Saving a kit
 * updates any live stream that uses it.
 */

const shape = (b: IBrand, role: WorkspaceRole | null) => ({
  id: String(b._id), name: b.name, colors: b.colors, fonts: b.fonts, nameTag: b.nameTag, frame: b.frame, logo: b.logo, handles: b.handles ?? {},
  ...(b.graphics ? { graphics: b.graphics } : {}), ...(b.pack ? { pack: b.pack } : {}),
  logoDark: b.logoDark ?? '', voice: b.voice ?? '', fontFiles: b.fontFiles ?? [], isDefault: Boolean(b.isDefault),
  contrast: brandContrast(sanitizeBrand(b).colors), canEdit: canChangeKit(role, b),
});
const plain = (b: IBrand) => ({ name: b.name, colors: b.colors, fonts: b.fonts, nameTag: b.nameTag, frame: b.frame, logo: b.logo, handles: b.handles, graphics: b.graphics, pack: b.pack, logoDark: b.logoDark, voice: b.voice, fontFiles: b.fontFiles });
const notFound = (res: Response) => { res.status(404).json({ success: false, message: 'Brand not found.' }); };
const refused = (res: Response) => { res.status(403).json({ success: false, message: KIT_ADMIN_MESSAGE, code: 'brand-admin-only' }); };

/** The kit and the caller's role when they may at least see it in its workspace (services/workspaceAccess.ts). */
async function found(req: Request): Promise<{ brand: IBrand; role: WorkspaceRole | null } | null> {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return null;
  const brand = await Brand.findById(req.params.id);
  const userId = String(req.user?.userId);
  if (!brand || !(await canOnDoc(userId, brand, 'view'))) return null;
  return { brand, role: await roleForDoc(userId, brand) };
}

export const listBrands = async (req: Request, res: Response): Promise<void> => {
  const { filter, role } = await workspaceScope(String(req.user?.userId));
  const brands = await Brand.find(filter).sort({ isDefault: -1, createdAt: 1 });
  res.json({ success: true, brands: brands.map((b) => shape(b, role)), defaults: DEFAULT_BRAND, canManage: canChangeKit(role, null) });
};

export const createBrand = async (req: Request, res: Response): Promise<void> => {
  try {
    const scope = await workspaceScope(String(req.user?.userId));
    // New kits never bring font files (added by upload only) and are never pack kits: only the show pack
    // code (services/packs/usePack.ts, services/packLook.ts) makes those, so a pack tag cannot be used to
    // get past the owner/admin rule (security review 2026-12-10).
    const { pack: _pack, ...asked } = (req.body ?? {}) as Record<string, unknown>;
    const kit = sanitizeBrand({ ...asked, fontFiles: [] });
    if (!canChangeKit(scope.role, null)) { refused(res); return; }
    const first = !(await Brand.exists({ ...scope.filter, pack: { $exists: false } }));
    const brand = await Brand.create({ ...kit, ...scope.fields, isDefault: first });
    auditOnDoc(String(req.user?.userId), brand, 'brand_kit.created', { kind: 'brand_kit', id: brand._id, name: brand.name });
    res.status(201).json({ success: true, brand: shape(brand, scope.role) });
  } catch (error) {
    logger.error('createBrand failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the brand.' });
  }
};

export const updateBrand = async (req: Request, res: Response): Promise<void> => {
  try {
    const f = await found(req);
    if (!f) { notFound(res); return; }
    const { brand, role } = f;
    if (!canChangeKit(role, brand)) { refused(res); return; }
    const body = (req.body ?? {}) as Record<string, unknown>;
    // The pack tag stays what it was, and font files can only be kept or dropped, never pointed elsewhere.
    const kept = (brand.fontFiles ?? []).map((x) => x.url);
    const fontFiles = Array.isArray(body.fontFiles) ? body.fontFiles.filter((x) => kept.includes(String((x as { url?: unknown })?.url))) : brand.fontFiles;
    brand.set(sanitizeBrand({ ...plain(brand), ...body, pack: brand.pack, fontFiles }));
    if (!brand.pack) brand.set('pack', undefined);
    await brand.save();
    auditOnDoc(String(req.user?.userId), brand, 'brand_kit.changed', { kind: 'brand_kit', id: brand._id, name: brand.name });
    const setups = await Setup.find({ brandId: brand._id }).select('_id userId isDefault');
    await Promise.all(setups.map((s) => refreshLiveSessions(String(s._id), String(s.userId), s.isDefault)));
    res.json({ success: true, brand: shape(brand, role) });
  } catch (error) {
    logger.error('updateBrand failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the brand.' });
  }
};

export const deleteBrand = async (req: Request, res: Response): Promise<void> => {
  const f = await found(req);
  if (!f || actionFor(req) !== 'edit') { notFound(res); return; }
  if (!canChangeKit(f.role, f.brand)) { refused(res); return; }
  await f.brand.deleteOne();
  auditOnDoc(String(req.user?.userId), f.brand, 'brand_kit.deleted', { kind: 'brand_kit', id: f.brand._id, name: f.brand.name });
  // Setups that used it fall back to the workspace's default kit.
  await Setup.updateMany({ brandId: f.brand._id }, { $unset: { brandId: 1 } });
  res.json({ success: true });
};

/** POST /api/brands/:id/default: the kit every new setup, clip, audiogram and webinar page starts from. Owners and admins. */
export const makeDefaultBrand = async (req: Request, res: Response): Promise<void> => {
  const f = await found(req);
  if (!f) { notFound(res); return; }
  if (f.brand.pack || !canChangeKit(f.role, null)) { refused(res); return; }
  await setDefaultKit(f.brand);
  auditOnDoc(String(req.user?.userId), f.brand, 'brand_kit.changed', { kind: 'brand_kit', id: f.brand._id, name: f.brand.name }, 'Made the default kit');
  res.json({ success: true });
};

const fontUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FONT_BYTES, files: 1 } }).single('file');
export function brandFontUpload(req: Request, res: Response, next: NextFunction): void {
  fontUpload(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') { res.status(413).json({ success: false, message: 'Font files can be up to 2 MB.' }); return; }
    if (error) { res.status(400).json({ success: false, message: 'Choose one font file.' }); return; }
    next();
  });
}

/** POST /api/brands/:id/fonts (multipart `file`, optional `family`): adds an uploaded font, checked by its content. */
export const addBrandFont = async (req: Request, res: Response): Promise<void> => {
  try {
    const f = await found(req);
    if (!f) { notFound(res); return; }
    if (!canChangeKit(f.role, f.brand)) { refused(res); return; }
    if (!req.file) { res.status(400).json({ success: false, message: 'Choose a font file.' }); return; }
    const files = f.brand.fontFiles ?? [];
    if (files.length >= MAX_FONT_FILES) { res.status(409).json({ success: false, message: `A brand kit holds up to ${MAX_FONT_FILES} fonts. Remove one first.` }); return; }
    const family = familyFrom((req.body as { family?: unknown } | undefined)?.family, req.file.originalname);
    const taken = [...FONTS, ...files.map((x) => x.family)].some((x) => x.toLowerCase() === family.toLowerCase());
    if (!FAMILY.test(family) || taken) { res.status(400).json({ success: false, message: 'Give the font a name of its own: letters, numbers, spaces or dashes, not one of Cue’s fonts.' }); return; }
    const stored = await storeFont(req.file.buffer);
    if (!stored.ok) { res.status(stored.status).json({ success: false, message: stored.message }); return; }
    f.brand.set('fontFiles', [...files, { family, url: stored.url }]);
    await f.brand.save();
    res.status(201).json({ success: true, brand: shape(f.brand, f.role) });
  } catch (error) {
    logger.error('addBrandFont failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not add that font. Try again.' });
  }
};
