import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Brand, { type IBrand } from '../models/Brand';
import Setup from '../models/Setup';
import { sanitizeBrand, DEFAULT_BRAND } from '../utils/brandSchema';
import { refreshLiveSessions } from './setupController';
import { logger } from '../utils/logger';
import { actionFor, canOnDoc, VIEW_ONLY_MESSAGE, workspaceScope } from '../services/workspaceAccess';
import { can } from '../utils/workspaceRoles';

/** REST for brand kits (owner's own only). Saving a brand updates any live stream that uses it. */

const shape = (b: IBrand) => ({ id: String(b._id), name: b.name, colors: b.colors, fonts: b.fonts, nameTag: b.nameTag, frame: b.frame, logo: b.logo, handles: b.handles ?? {}, ...(b.graphics ? { graphics: b.graphics } : {}), ...(b.pack ? { pack: b.pack } : {}) });
/** The brand kit when the caller may do what the request does in its workspace (services/workspaceAccess.ts). */
async function mine(req: Request): Promise<IBrand | null> {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return null;
  const brand = await Brand.findById(req.params.id);
  return brand && (await canOnDoc(String(req.user?.userId), brand, actionFor(req))) ? brand : null;
}

export const listBrands = async (req: Request, res: Response): Promise<void> => {
  const { filter } = await workspaceScope(String(req.user?.userId));
  const brands = await Brand.find(filter).sort({ createdAt: 1 });
  res.json({ success: true, brands: brands.map(shape), defaults: DEFAULT_BRAND });
};

export const createBrand = async (req: Request, res: Response): Promise<void> => {
  try {
    const scope = await workspaceScope(String(req.user?.userId));
    if (!can(scope.role, 'edit')) { res.status(403).json({ success: false, message: VIEW_ONLY_MESSAGE }); return; }
    const brand = await Brand.create({ ...sanitizeBrand(req.body), ...scope.fields });
    res.status(201).json({ success: true, brand: shape(brand) });
  } catch (error) {
    logger.error('createBrand failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the brand.' });
  }
};

export const updateBrand = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) { res.status(404).json({ success: false, message: 'Brand not found.' }); return; }
    const brand = await mine(req);
    if (!brand) { res.status(404).json({ success: false, message: 'Brand not found.' }); return; }
    brand.set(sanitizeBrand({ ...shape(brand), ...req.body }));
    await brand.save();
    const setups = await Setup.find({ brandId: brand._id }).select('_id userId isDefault');
    await Promise.all(setups.map((s) => refreshLiveSessions(String(s._id), String(s.userId), s.isDefault)));
    res.json({ success: true, brand: shape(brand) });
  } catch (error) {
    logger.error('updateBrand failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the brand.' });
  }
};

export const deleteBrand = async (req: Request, res: Response): Promise<void> => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) { res.status(404).json({ success: false, message: 'Brand not found.' }); return; }
  const gone = await mine(req);
  if (!gone) { res.status(404).json({ success: false, message: 'Brand not found.' }); return; }
  await gone.deleteOne();
  // Setups that used it fall back to the default look.
  await Setup.updateMany({ brandId: gone._id }, { $unset: { brandId: 1 } });
  res.json({ success: true });
};
