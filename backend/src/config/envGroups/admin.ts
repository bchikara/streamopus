import './mode';
import { num, optional } from '../envReaders';

/** Admin. One part of config/env.ts (the DEPLOY.md table group of the same name). */
export interface AdminEnv {
  /** The one account that may open Bull Board (/admin/queues) and the staff inbox. */
  ADMIN_USER_ID: string;
  /** Days old upload chunks are kept. */
  CHUNK_RETENTION_DAYS: number;
}

export const adminEnv: AdminEnv = {
  ADMIN_USER_ID: optional('ADMIN_USER_ID', ''),
  CHUNK_RETENTION_DAYS: num('CHUNK_RETENTION_DAYS', 30),
};
