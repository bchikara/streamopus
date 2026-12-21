'use client';

import { saveSaml, type SamlCert, type SsoState } from '@/lib/sso/api';
import { BTN_SECONDARY, CHIP } from '../../ui';
import type { SsoActions } from './SsoSection';

/**
 * The SAML signing certificates Cue trusts (GitHub's organization SAML and
 * Okta's certificate list): fingerprint and expiry per row, "Expires soon"
 * within 30 days, red only once expired. Rotation is add-then-remove, so the
 * last certificate cannot be removed and sign-in never has a gap.
 */

const SOON_MS = 30 * 86_400_000;

function status(c: SamlCert, now: number): { label: string; tone: string } | null {
  const end = Date.parse(c.notAfter);
  if (end < now) return { label: 'Expired', tone: 'text-[#FF3B1F] ring-[#FF3B1F]' };
  if (end - now < SOON_MS) return { label: 'Expires soon', tone: '' };
  return null;
}

export function SamlCerts({ certs, s, a }: { certs: SamlCert[]; s: SsoState; a: SsoActions }) {
  const now = Date.now();
  const c = s.connection;
  const remove = (fingerprint: string) => {
    if (!c?.saml) return;
    const keep = c.saml.certs.filter((x) => x.fingerprint !== fingerprint).map((x) => x.pem);
    void a.act((p) => saveSaml(a.ws, { provider: c.provider, defaultRole: c.defaultRole, mfaPolicy: c.mfaPolicy, entityId: c.saml?.entityId, ssoUrl: c.saml?.ssoUrl, certs: keep }, p));
  };
  return (
    <div className="space-y-2" data-testid="saml-certs">
      <p className="text-[13px] font-medium">Trusted signing certificates</p>
      <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[14px] border border-[#E3E5E8] bg-white">
        {certs.map((cert) => {
          const st = status(cert, now);
          return (
            <li key={cert.fingerprint} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-mono text-[12px]" title={cert.fingerprint}>SHA-256 {cert.fingerprint.slice(0, 23)}...</p>
                <p className="text-[13px] text-[#4A4E55]">Valid until {new Date(cert.notAfter).toLocaleDateString()} {st && <span className={`${CHIP} ${st.tone}`}>{st.label}</span>}</p>
              </div>
              {s.canEdit && certs.length > 1 && <button type="button" className={BTN_SECONDARY} disabled={a.busy} onClick={() => remove(cert.fingerprint)}>Remove</button>}
            </li>
          );
        })}
      </ul>
      <p className="text-[12px] text-[#6B6F76]">To rotate: add the new certificate (or read the metadata again), switch it on in your provider, then remove the old one.</p>
    </div>
  );
}
