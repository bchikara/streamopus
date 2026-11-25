import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';

/**
 * Recording consent over REST (backend controllers/consentController.ts):
 * the line a guest agrees to, the host's terms link, and their answer.
 */

export interface ConsentNotice { text: string; hostName: string; termsUrl: string | null; agreed: boolean; version: string }

function headers(): Record<string, string> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export async function fetchConsent(sessionId: string): Promise<ConsentNotice | null> {
  try {
    const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/consent`, { credentials: 'include', headers: headers() });
    if (!r.ok) return null;
    const d = (await r.json()) as Partial<ConsentNotice>;
    return typeof d.text === 'string'
      ? { text: d.text, hostName: d.hostName ?? '', termsUrl: d.termsUrl ?? null, agreed: Boolean(d.agreed), version: d.version ?? '' }
      : null;
  } catch (error) {
    logger.warn('Could not read the recording notice', error);
    return null;
  }
}

/** Agree (or stay backstage). 'join' from the green room's Join button, 'stage' from the studio prompt. */
export async function sendConsent(sessionId: string, agree: boolean, via: 'join' | 'stage'): Promise<boolean> {
  try {
    const r = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}/consent`, {
      method: 'POST', credentials: 'include', headers: headers(), body: JSON.stringify({ agree, via }),
    });
    return r.ok;
  } catch (error) {
    logger.warn('Could not send the recording answer', error);
    return false;
  }
}
