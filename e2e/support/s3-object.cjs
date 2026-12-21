/**
 * Puts or looks up one object in the stack's storage (MinIO standing in for R2), for specs that need a
 * real stored file behind a row they write to the database (e2e/trash-export.spec.ts).
 *
 *   node e2e/support/s3-object.cjs put <key> <bytes>   writes <bytes> bytes, prints "ok"
 *   node e2e/support/s3-object.cjs head <key>          prints the size, or "missing"
 *   node e2e/support/s3-object.cjs get <key> <file>    saves a stored file (any key: read only), prints "ok"
 *
 * Reads R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME.
 */
const path = require('node:path');
const { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand } = require(require.resolve('@aws-sdk/client-s3', { paths: [path.join(__dirname, '../../backend'), path.join(__dirname, '../..')] }));

(async () => {
  const [cmd, key, size] = process.argv.slice(2);
  if (cmd !== 'get' && !/^uploads\/e2e-[A-Za-z0-9/_.-]+$/.test(key || '')) throw new Error('key must be under uploads/e2e-');
  const s3 = new S3Client({ region: 'auto', endpoint: process.env.R2_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY } });
  const Bucket = process.env.R2_BUCKET_NAME;
  if (cmd === 'get') {
    // e2e/recording-black-start.spec.ts measures a saved take with ffmpeg.
    const r = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
    require('node:fs').writeFileSync(process.argv[4], Buffer.from(await r.Body.transformToByteArray()));
    process.stdout.write('ok');
  } else if (cmd === 'putfile') {
    // node e2e/support/s3-object.cjs putfile <key> <local file>: a real file (e2e/money-products.spec.ts plays it).
    const body = require('node:fs').readFileSync(process.argv[4]);
    await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: 'video/mp4' }));
    process.stdout.write('ok');
  } else if (cmd === 'put') {
    await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: Buffer.alloc(Number(size) || 1024, 7), ContentType: 'video/webm' }));
    process.stdout.write('ok');
  } else {
    try { const r = await s3.send(new HeadObjectCommand({ Bucket, Key: key })); process.stdout.write(String(r.ContentLength)); } catch { process.stdout.write('missing'); }
  }
})().catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
