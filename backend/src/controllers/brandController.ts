import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Brand, { type IBrand } from '../models/Brand';
import Setup from '../models/Setup';
import { sanitizeBrand, DEFAULT_BRAND } from '../utils/brandSchema';
import { refreshLiveSessions } from './setupController';
import { logger } from '../utils/logger';

/** REST for brand kits (owner's own only). Saving a brand updates any live stream that uses it. */

const shape = (b: IBrand) => ({ id: String(b._id), name: b.name, colors: b.colors, fonts: b.fonts, nameTag: b.nameTag, frame: b.frame, logo: b.logo, handles: b.handles ?? {} });
const mine = (req: Request) => ({ _id: req.params.id, userId: req.user?.userId });

export const listBrands = async (req: Request, res: Response): Promise<void> => {
  const brands = await Brand.find({ userId: req.user?.userId }).sort({ createdAt: 1 });
  res.json({ success: true, brands: brands.map(shape), defaults: DEFAULT_BRAND });
};

export const createBrand = async (req: Request, res: Response): Promise<void> => {
  try {
    const brand = await Brand.create({ ...sanitizeBrand(req.body), userId: req.user?.userId });
    res.status(201).json({ success: true, brand: shape(brand) });
  } catch (error) {
    logger.error('createBrand failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the brand.' });
  }
};

export const updateBrand = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) { res.status(404).json({ success: false, message: 'Brand not found.' }); return; }
    const brand = await Brand.findOne(mine(req));
    if (!brand) { res.status(404).json({ success: false, message: 'Brand not found.' }); return; }
    brand.set(sanitizeBrand({ ...shape(brand), ...req.body }));
    await brand.save();
    const setups = await Setup.find({ userId: req.user?.userId, brandId: brand._id }).select('_id userId isDefault');
    await Promise.all(setups.map((s) => refreshLiveSessions(String(s._id), String(s.userId), s.isDefault)));
    res.json({ success: true, brand: shape(brand) });
  } catch (error) {
    logger.error('updateBrand failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the brand.' });
  }
};

export const deleteBrand = async (req: Request, res: Response): Promise<void> => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) { res.status(404).json({ success: false, message: 'Brand not found.' }); return; }
  const gone = await Brand.findOneAndDelete(mine(req));
  if (!gone) { res.status(404).json({ success: false, message: 'Brand not found.' }); return; }
  // Setups that used it fall back to the default look.
  await Setup.updateMany({ userId: req.user?.userId, brandId: gone._id }, { $unset: { brandId: 1 } });
  res.json({ success: true });
};
