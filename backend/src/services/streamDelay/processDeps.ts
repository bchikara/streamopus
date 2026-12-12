import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { logger } from '../../utils/logger';
import type { RelayDeps } from './relay';

/**
 * The machine side of a delay relay: ffmpeg as a child process (no shell, its
 * output ignored: the arguments hold the platform address and key, which must
 * never reach a log), the buffer files, the clock. `checkTarget` refuses a
 * platform address before each push (services/streamDelay/index.ts).
 */
export function processDeps(ffmpeg: string, checkTarget: RelayDeps['checkTarget']): RelayDeps {
  return {
    spawn(args, onExit) {
      const child = spawn(ffmpeg, args, { stdio: ['ignore', 'ignore', 'ignore'] });
      child.on('error', (e) => { logger.warn('Stream delay: ffmpeg could not start', { code: (e as NodeJS.ErrnoException).code ?? 'unknown' }); });
      child.on('close', (code) => onExit(code));
      return { kill: () => { child.kill('SIGTERM'); } };
    },
    async readText(file) { return fs.readFile(file, 'utf8').catch(() => null); },
    async removeDir(dir) { await fs.rm(dir, { recursive: true, force: true }); },
    async makeDir(dir) { await fs.mkdir(dir, { recursive: true }); },
    checkTarget,
    now: () => Date.now(),
  };
}
