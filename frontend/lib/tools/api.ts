import { api } from '@/lib/api';
import type { ToolId } from './registry';

/**
 * The server side of the one-step tools (backend controllers/toolsController.ts):
 * run a tool on a recording, the Uploads show for dropped files, and the
 * automatic transcript and clips setting.
 */

export type ToolRun =
  | { ok: true; step: string; tab: string; message: string }
  | { ok: false; message: string; code?: string; limit?: boolean };

export async function runToolOn(recordingId: string, tool: ToolId): Promise<ToolRun> {
  const r = (await api.post(`/api/recordings/${recordingId}/tools/${tool}`)) as unknown as Record<string, unknown>;
  if (r.success) return { ok: true, step: String(r.step ?? ''), tab: String(r.tab ?? ''), message: String(r.message ?? '') };
  return {
    ok: false,
    message: typeof r.message === 'string' && r.message ? r.message : 'That did not start. Try again.',
    ...(typeof r.code === 'string' ? { code: r.code } : {}),
    ...(r.limit === 'ai' || r.status === 402 ? { limit: true } : {}),
  };
}

/** The "Uploads" show (made the first time); null with a reason when it cannot be had. */
export async function uploadsShow(): Promise<{ id: string; name: string } | { error: string }> {
  const r = (await api.post('/api/projects/uploads')) as unknown as { success?: boolean; show?: { id: string; name: string }; message?: string };
  return r.success && r.show ? r.show : { error: r.message || 'Could not get your Uploads show.' };
}

export async function getAutoResults(): Promise<boolean | null> {
  const r = (await api.get('/api/prefs/auto-results')) as unknown as { success?: boolean; on?: boolean };
  return r.success && typeof r.on === 'boolean' ? r.on : null;
}

export async function putAutoResults(on: boolean): Promise<boolean | null> {
  const r = (await api.put('/api/prefs/auto-results', { on })) as unknown as { success?: boolean; on?: boolean };
  return r.success && typeof r.on === 'boolean' ? r.on : null;
}
