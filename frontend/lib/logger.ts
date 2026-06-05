const IS_DEV = process.env.NODE_ENV === 'development';
const IS_DEBUG = IS_DEV || process.env.NEXT_PUBLIC_DEBUG === 'true';

export type LogMeta = Record<string, unknown>;

function format(level: string, message: string, meta?: unknown): string {
  const base = `[${level.toUpperCase()}] ${message}`;
  if (!meta) return base;
  if (meta instanceof Error) return `${base} — ${meta.message}`;
  return base;
}

export const logger = {
  debug(message: string, meta?: unknown): void {
    // eslint-disable-next-line no-console -- logger is the sanctioned console boundary
    if (IS_DEBUG) console.debug(format('debug', message, meta), meta ?? '');
  },

  info(message: string, meta?: unknown): void {
    // eslint-disable-next-line no-console -- logger is the sanctioned console boundary
    if (IS_DEBUG) console.info(format('info', message, meta), meta ?? '');
  },

  warn(message: string, meta?: unknown): void {
    if (IS_DEBUG) console.warn(format('warn', message, meta), meta ?? '');
  },

  error(message: string, error?: unknown): void {
    console.error(format('error', message, error), error ?? '');
  },
};
