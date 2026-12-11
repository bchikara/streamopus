import { api } from '@/lib/api';

/**
 * The studio side of "Use your phone as a camera" (backend
 * controllers/phoneCameraController.ts): make a single-use link, read and turn
 * off your own phone, list the session's connected phones.
 */

export type CameraState = 'waiting' | 'connected' | 'expired' | 'revoked';
export interface CameraLink { id: string; url: string; expiresAt: string }
export interface MyCamera { id: string; state: CameraState; expiresAt: string; onStage: boolean; seenAt: string | null }
export interface SessionPhone { userId: string; onStage: boolean }

export async function makeCameraLink(sessionId: string): Promise<CameraLink | string> {
  const r = (await api.post('/api/phone-cameras', { sessionId })) as Partial<CameraLink> & { message?: string };
  if (r.id && r.url && r.expiresAt) return { id: r.id, url: r.url, expiresAt: r.expiresAt };
  return r.message || 'Could not make a code. Try again.';
}

export async function readMyCamera(sessionId: string): Promise<MyCamera | null> {
  const r = (await api.get(`/api/phone-cameras/mine?sessionId=${encodeURIComponent(sessionId)}`)) as { camera?: MyCamera | null };
  return r.camera ?? null;
}

export async function turnOffCamera(id: string): Promise<void> {
  await api.delete(`/api/phone-cameras/${encodeURIComponent(id)}`);
}

export async function sessionPhones(sessionId: string): Promise<SessionPhone[]> {
  const r = (await api.get(`/api/phone-cameras/session/${encodeURIComponent(sessionId)}`)) as { phones?: SessionPhone[] };
  return Array.isArray(r.phones) ? r.phones : [];
}
