import dotenv from 'dotenv';
import { nodeEnv } from '../envReaders';

// Every group module imports this first, so backend/.env is read before any setting is.
dotenv.config();

export const NODE_ENV = nodeEnv();
export const IS_PROD = NODE_ENV === 'production';
