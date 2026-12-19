import crypto from 'node:crypto';

/**
 * TEST ONLY: a self-signed X.509 certificate for a key made at run time, for
 * the in-process fake SAML IdP (fakeSaml.ts) and the checks. Node can verify
 * certificates but not issue them, so the DER is written here (RFC 5280: a
 * v3 TBSCertificate, sha256WithRSAEncryption, one CN). No key is ever stored
 * in the repository.
 */

const len = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};
const tlv = (tag: number, body: Buffer): Buffer => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...parts: Buffer[]): Buffer => tlv(0x30, Buffer.concat(parts));
const oid = (dotted: string): Buffer => {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const out = [a * 40 + b];
  for (const n of rest) {
    const chunk: number[] = [];
    for (let v = n; ; v = Math.floor(v / 128)) { chunk.unshift((v % 128) | (chunk.length ? 0x80 : 0)); if (v < 128) break; }
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
};
const name = (cn: string): Buffer => seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(0x0c, Buffer.from(cn, 'utf8')))));
const time = (d: Date): Buffer => tlv(0x18, Buffer.from(`${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`, 'ascii'));
const SHA256_RSA = seq(oid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));

export interface TestCert { key: crypto.KeyObject; keyPem: string; certPem: string }

/** A 2048-bit RSA key and its self-signed certificate, valid from an hour ago for `days`. */
export function makeTestCert(cn: string, days = 3650): TestCert {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const serial = crypto.randomBytes(16); serial[0] &= 0x7f;
  const from = new Date(Date.now() - 3_600_000);
  const until = new Date(from.getTime() + days * 86_400_000);
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), tlv(0x02, serial), SHA256_RSA, name(cn), seq(time(from), time(until)), name(cn),
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const sig = crypto.sign('sha256', tbs, privateKey);
  const der = seq(tbs, SHA256_RSA, tlv(0x03, Buffer.concat([Buffer.from([0]), sig])));
  const certPem = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g)?.join('\n')}\n-----END CERTIFICATE-----\n`;
  return { key: privateKey, keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), certPem };
}
