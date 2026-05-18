import mongoose from 'mongoose';
import { logger } from '../utils/logger';

export async function connectDatabase(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not defined');

  try {
    const conn = await mongoose.connect(uri);
    logger.info('MongoDB connected', { host: conn.connection.host, db: conn.connection.name });
  } catch (error) {
    logger.error('MongoDB connection failed', error as Error);
    process.exit(1);
  }
}

mongoose.connection.on('disconnected', () => {
  logger.warn('MongoDB disconnected');
});

mongoose.connection.on('error', (err: Error) => {
  logger.error('MongoDB error', err);
});
