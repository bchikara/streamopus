import { env } from './config/env';
import { connectDatabase } from './config/database';
import { logger } from './utils/logger';
import { createPackOrigin } from './services/packs/origin';

/**
 * The pack origin on its own host (`node dist/packOrigin.js`, docs/THEME_PACKS.md 5.2):
 * PACK_CONTENT_ORIGIN points here, on a registrable domain that is not the app's.
 * It reads pack rows from Mongo and files from storage; it holds no sign-in, no
 * sockets and no queues. Listens on PORT.
 */

if (!env.PACK_CONTENT_ORIGIN) {
  logger.error('PACK_CONTENT_ORIGIN is not set: the pack origin has nothing to serve');
  process.exit(1);
}
connectDatabase();
const app = createPackOrigin();
app.listen(env.PORT, () => logger.info(`Pack origin on ${env.PACK_CONTENT_ORIGIN} (port ${env.PORT})`));
