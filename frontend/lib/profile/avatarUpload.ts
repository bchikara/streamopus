import { API_BASE_URL } from '@/lib/api-config';

/**
 * Profile photo upload, shared by Settings and the green room. The browser
 * crops to a centred square and shrinks it to 512 px (Slack and Discord crop
 * to a circle the same way); the server checks type and size (PNG, JPG, WebP
 * or GIF up to 5 MB) and stores it in R2 behind its served path.
 */

export const PHOTO_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

export async function squareJpeg(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(512, side);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('crop failed'))), 'image/jpeg', 0.9));
}

async function send(method: 'POST' | 'DELETE', body?: FormData): Promise<void> {
  const token = localStorage.getItem('token');
  const r = await fetch(`${API_BASE_URL}/api/user/avatar`, { method, body, credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new Error(String(r.status));
}

/** Set the signed-in person's photo (a link guest's too). Throws when refused. */
export async function uploadAvatar(file: File): Promise<void> {
  const form = new FormData();
  form.append('file', await squareJpeg(file), 'photo.jpg');
  await send('POST', form);
}

export const removeAvatar = (): Promise<void> => send('DELETE');
