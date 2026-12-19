import dotenv from 'dotenv';
import { nodeEnv } from '../envReaders';

// Every group module imports this first, so backend/.env is read before any setting is.
const keyFromShell = process.env.ANTHROPIC_API_KEY;
dotenv.config();
// A check (a file under __checks__) never takes the Anthropic key from backend/.env: run from a
// checkout whose .env holds a real key, it would spend money. Only a key set on purpose in the
// shell reaches a check.
if (keyFromShell === undefined && process.argv.some((a) => /[\\/]__checks__[\\/]/.test(a))) process.env.ANTHROPIC_API_KEY = '';

export const NODE_ENV = nodeEnv();
export const IS_PROD = NODE_ENV === 'production';
