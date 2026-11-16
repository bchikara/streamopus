/** Creates the test bucket in a local S3 server (MinIO in CI) standing in for R2. */
const path = require('node:path');
const { S3Client, CreateBucketCommand, HeadBucketCommand } = require(require.resolve('@aws-sdk/client-s3', { paths: [path.join(__dirname, '../../backend'), path.join(__dirname, '../..')] }));
(async () => {
  const s3 = new S3Client({ region: 'auto', endpoint: process.env.R2_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY } });
  const Bucket = process.env.R2_BUCKET_NAME;
  try { await s3.send(new HeadBucketCommand({ Bucket })); } catch { await s3.send(new CreateBucketCommand({ Bucket })); }
  process.stdout.write(`Bucket ${Bucket} ready\n`);
})().catch((e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
