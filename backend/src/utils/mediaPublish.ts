/**
 * Cue's own media server (MediaMTX: private test streams, the webinar audience
 * feed) only lets its publish account push (deploy/mediamtx/mediamtx.yml,
 * security review 2026-12-02). The account rides on each push address as
 * ?user=&pass=, which MediaMTX reads on RTMP publish. Watchers know the HLS
 * path key, never this password, so knowing a feed's path is not enough to
 * push into it. Logs and Sentry keep only the host of an rtmp address.
 */
export function withPublishLogin(url: string, user: string, pass: string): string {
  if (!url || !pass) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}user=${encodeURIComponent(user)}&pass=${encodeURIComponent(pass)}`;
}
