/**
 * Backup ingest and the reconnect notice (tracker stream-abr-delay-failover),
 * pure. YouTube gives every stream a backup server beside the main one
 * (liveStreams cdn.ingestionInfo.backupIngestionAddress, the same stream key;
 * OBS users type it as "rtmp://b.rtmp.youtube.com/live2?backup=1"). Other
 * platforms Cue streams to give none, so only YouTube has a backup.
 *
 * Modes, per destination:
 * - 'failover' (default where there is a backup): push to the main server;
 *   when it fails, the next automatic try goes to the backup, the one after
 *   back to the main, and so on. One upload from Cue's side.
 * - 'both': push to both all the time, as YouTube recommends for redundancy:
 *   YouTube switches to the backup itself, with no gap, when the main stops.
 *   Twice the upload from the egress server.
 * - 'off': the main server only.
 */

export type BackupMode = 'failover' | 'both' | 'off';
export const BACKUP_MODES: ReadonlyArray<BackupMode> = ['failover', 'both', 'off'];

export function backupModeOf(raw: unknown): BackupMode {
  return raw === 'both' || raw === 'off' ? raw : 'failover';
}

const YT_MAIN = /^(rtmps?):\/\/a\.(rtmps?)\.youtube\.com(:\d+)?\/live2\/([^/?#\s]+)$/i;

/**
 * The backup push address of a full YouTube push address (main server + key),
 * or null when the address is not YouTube's main server. `given` is the
 * backup server YouTube's API named for this stream, when Cue asked it.
 */
export function youtubeBackupOf(fullUrl: string, given?: string | null): string | null {
  const m = YT_MAIN.exec(fullUrl.trim());
  if (!m) return null;
  const key = m[4];
  if (given && /^rtmps?:\/\/b\.rtmps?\.youtube\.com(:\d+)?\/live2\?backup=1$/i.test(given.trim())) return `${given.trim()}/${key}`;
  return `${m[1].toLowerCase()}://b.${m[2].toLowerCase()}.youtube.com${m[3] ?? ''}/live2?backup=1/${key}`;
}

/** Is this push address a YouTube backup server? */
export const isYoutubeBackup = (url: string): boolean => /^rtmps?:\/\/b\.rtmps?\.youtube\.com(:\d+)?\/live2\?backup=1\//i.test(url);

/**
 * Which address the next automatic try uses: with 'failover' and a backup,
 * it alternates (the main server failed, so try the backup; the backup
 * failed, so try the main again). Otherwise the same address.
 */
export function nextAddress(current: 'main' | 'backup', mode: BackupMode, hasBackup: boolean): 'main' | 'backup' {
  if (mode !== 'failover' || !hasBackup) return 'main';
  return current === 'main' ? 'backup' : 'main';
}

/** "Reconnected to YouTube after 4 s" (under a second reads "after 1 s"; over a minute "after 2 min 5 s"). */
export function reconnectedText(platform: string, downMs: number): string {
  const s = Math.max(1, Math.round(downMs / 1000));
  const span = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
  return `Reconnected to ${platform} after ${span}.`;
}

/** How long the reconnect line stays on the destination. */
export const NOTICE_MS = 60_000;

/** The line about the backup on a live destination, or null when there is nothing to say. */
export function backupLine(mode: BackupMode, hasBackup: boolean, onBackup: boolean, backupDown: boolean): string | null {
  if (!hasBackup || mode === 'off') return null;
  if (onBackup) return 'On the backup server. The main server stopped taking the stream.';
  if (mode === 'both') return backupDown ? 'The backup server is not taking the stream. The main server is.' : 'Also sending to the backup server.';
  return null;
}
