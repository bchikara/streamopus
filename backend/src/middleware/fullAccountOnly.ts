import { Request, Response, NextFunction } from 'express';
import User from '../models/User';
import { logger } from '../utils/logger';

/**
 * Guest identities (made when someone opens a join link without an account,
 * controllers/sessionEntryController) exist to take part in one session: be on
 * camera, record their take, produce. They cannot make things of their own
 * (shows, sessions, setups, brands, templates, AI voices): those need a real
 * account, as on Riverside and StreamYard. Without this, anyone could mint
 * unlimited throwaway accounts from a join link and use them as free storage
 * and compute. A guest never becomes a full account, so the answer is cached.
 */

const isGuest = new Map<string, boolean>();
const MAX_CACHED = 20_000;

export const fullAccountOnly = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: 'Not authorized. Please sign in.' });
      return;
    }
    let guest = isGuest.get(userId);
    if (guest === undefined) {
      const user = await User.findById(userId).select('provider').lean();
      guest = user?.provider === 'guest';
      if (isGuest.size >= MAX_CACHED) isGuest.clear();
      isGuest.set(userId, guest);
    }
    if (guest) {
      res.status(403).json({ success: false, code: 'GUEST_ACCOUNT', message: 'Create a free Cue account to make your own shows and sessions.' });
      return;
    }
    next();
  } catch (error) {
    logger.error('Full account check failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not check your account' });
  }
};
