import { Request, Response, NextFunction } from 'express';
import { findSessionRole } from '../services/sessionAccess';
import { hostConnected } from '../services/hostPresence';
import { listHostSetups } from '../services/hostSetups';
import { mayReadHostSetups } from '../utils/producerControl';

/**
 * GET /api/sessions/:id/host-setups: the session host's saved setups for the
 * Go-live panel (names and platforms, never keys). Host always; a producer
 * only while the host is in the studio (409 otherwise), so a producer can go
 * live with the host's destinations but never run the show's stream alone.
 */
export const getHostSetups = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), req.user?.userId);
    const role = access?.role ?? null;
    const hostPresent = role === 'producer' && access ? await hostConnected(String(access.session._id)) : true;
    const verdict = mayReadHostSetups({ role, hostPresent });
    if (!verdict.ok || !access) {
      res.status(verdict.ok ? 403 : verdict.status).json({ success: false, hostPresent, message: verdict.ok ? 'Not on this session' : verdict.message });
      return;
    }
    res.json({ success: true, hostPresent, setups: await listHostSetups(String(access.session.userId)) });
  } catch (error) {
    next(error);
  }
};
