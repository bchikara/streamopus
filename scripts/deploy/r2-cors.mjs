#!/usr/bin/env node
// Shows or sets the CORS rules of the media bucket (docs/DEPLOY.md section 7). Uses the same R2 settings
// as the backend (R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME); the key needs
// admin rights on the bucket to change its rules.
//
//   node scripts/deploy/r2-cors.mjs                                  print the current rules
//   node scripts/deploy/r2-cors.mjs --set https://app.example.com    allow exactly these origins (replaces the rules)
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const { S3Client, GetBucketCorsCommand, PutBucketCorsCommand } = require(require.resolve('@aws-sdk/client-s3', { paths: [path.join(root, 'backend'), root] }));

const need = ['R2_ENDPOINT', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME'];
const missing = need.filter((k) => !process.env[k]);
if (missing.length) { process.stderr.write(`Set ${missing.join(', ')}\n`); process.exit(1); }

/** The rules the web app needs: presigned multipart PUTs (ETag read back) and ranged GETs. */
export function corsRules(origins) {
  return [{
    AllowedOrigins: origins,
    AllowedMethods: ['GET', 'HEAD', 'PUT'],
    AllowedHeaders: ['*'],
    ExposeHeaders: ['ETag', 'Content-Length', 'Content-Range', 'Accept-Ranges'],
    MaxAgeSeconds: 3600,
  }];
}

const s3 = new S3Client({
  region: 'auto',
  endpoint: process.env.R2_ENDPOINT,
  credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY },
});
const Bucket = process.env.R2_BUCKET_NAME;
const at = process.argv.indexOf('--set');

if (at !== -1) {
  const origins = process.argv.slice(at + 1).filter((a) => !a.startsWith('--'));
  const bad = origins.filter((o) => !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o));
  if (!origins.length || bad.length) { process.stderr.write(`Give https origins without a path${bad.length ? `, not: ${bad.join(' ')}` : ''}\n`); process.exit(1); }
  await s3.send(new PutBucketCorsCommand({ Bucket, CORSConfiguration: { CORSRules: corsRules(origins) } }));
  process.stdout.write(`${Bucket}: CORS now allows ${origins.join(', ')}\n`);
} else {
  const r = await s3.send(new GetBucketCorsCommand({ Bucket })).catch((e) => ({ error: e.name }));
  process.stdout.write(`${JSON.stringify(r.CORSRules ?? r, null, 2)}\n`);
}
