'use client';

import { useCallback, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { getScim, makeScimToken, revokeScimToken, type ScimState } from '@/lib/sso/api';
import type { Result } from '@/lib/developer/api';
import { LoadFailed } from '../../states/LoadFailed';
import { LinesSkeleton } from '../../states/Skeleton';
import { ConfirmIdentity, useSudo } from '../developer/ConfirmIdentity';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, LIST_CARD } from '../../ui';
import { CopyField } from './SsoConnection';

/**
 * Settings > Single sign-on > Automatic provisioning (SCIM). Okta's and
 * Linear's SCIM setup: the base URL and a bearer token to paste into the
 * provider; the token is shown once, in place, with Copy (Stripe and GitHub
 * secrets), never again; Rotate makes a new one and the old stops at once.
 * Making, rotating and revoking ask for the password in place (sudo).
 */

function useScimActions(ws: string, setState: (s: ScimState) => void) {
  const sudo = useSudo();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState<((p?: string) => Promise<Result<ScimState>>) | null>(null);
  const act = useCallback(async (call: (p?: string) => Promise<Result<ScimState>>) => {
    setBusy(true); setProblem('');
    const r = await sudo.run(call);
    setBusy(false);
    if (!r) { setPending(() => call); return; }
    setPending(null);
    if (r.ok) setState(r.value); else setProblem(r.message);
  }, [sudo, setState]);
  const confirm = useCallback(() => { if (pending) void act(pending); }, [pending, act]);
  return { sudo, busy, problem, act, confirm, ws };
}

function TokenRow({ s, a }: { s: ScimState; a: ReturnType<typeof useScimActions> }) {
  const t = s.token;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div className="text-[14px]">
        <p className="font-medium">Token {t ? <span className={CHIP}>{t.prefix}...</span> : <span className={CHIP}>None</span>}</p>
        <p className="text-[#4A4E55]">
          {t ? `Made ${new Date(t.createdAt).toLocaleDateString()}. ${t.lastUsedAt ? `Last used ${new Date(t.lastUsedAt).toLocaleString()}.` : 'Not used yet.'}` : s.hasVerifiedDomain ? 'Make a token to paste into your provider.' : 'Verify a domain first: SCIM manages only people on your verified domains.'}
        </p>
      </div>
      {s.canEdit && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={t ? BTN_SECONDARY : BTN_PRIMARY_SM} disabled={a.busy || !s.hasVerifiedDomain} onClick={() => void a.act((p) => makeScimToken(a.ws, p))} data-testid="scim-make-token">
            {a.busy && <Loader2 size={14} className="animate-spin" aria-hidden />} {t ? 'Rotate token' : 'Make token'}
          </button>
          {t && <button type="button" className={BTN_SECONDARY} disabled={a.busy} onClick={() => void a.act((p) => revokeScimToken(a.ws, p))}>Revoke</button>}
        </div>
      )}
    </div>
  );
}

function Panel({ initial, ws }: { initial: ScimState; ws: string }) {
  const [s, setS] = useState<ScimState>(initial);
  const a = useScimActions(ws, setS);
  return (
    <div className="space-y-3" data-testid="scim-settings">
      <ConfirmIdentity sudo={a.sudo} onConfirm={a.confirm} busy={a.busy} back="/dashboard/settings?s=sso" what="To change the SCIM token" />
      {a.problem && <p role="alert" className="rounded-[12px] border-[1.5px] border-[#FF3B1F] bg-white px-3 py-2 text-[14px] text-black">{a.problem}</p>}
      <div className={LIST_CARD}>
        <div className="space-y-3 px-5 py-4"><CopyField label="SCIM base URL" value={s.baseUrl} testId="scim-base-url" /></div>
        <TokenRow s={s} a={a} />
        {s.secret && (
          <div className="space-y-2 bg-[#F6F7F8] px-5 py-4" role="status">
            <CopyField label="Your new token (shown once: copy it into your provider now)" value={s.secret} testId="scim-secret" />
            <p className="text-[13px] text-[#4A4E55]">Cue keeps only a fingerprint of it. If it is lost, rotate it.</p>
          </div>
        )}
        <p className="px-5 py-4 text-[14px] text-[#4A4E55]">
          {s.users.total ? `${s.users.active} of ${s.users.total} provisioned people are active.` : 'Nobody provisioned yet.'} Turning someone off in your provider removes them from this workspace and signs them out everywhere. The owner is never changed. Groups &quot;Cue Admins&quot;, &quot;Cue Editors&quot; and &quot;Cue Viewers&quot; set roles.
        </p>
      </div>
    </div>
  );
}

/** `verified`: how many domains are verified now, so verifying one reloads this section (the token needs one). */
export function ScimSection({ ws, verified }: { ws: string; verified: number }) {
  const data = useApiData(`scim:${ws}:${verified}`, async () => { const r = await getScim(ws); if (!r.ok) throw new Error(r.message); return r.value; });
  if (data.error && !data.data) return <LoadFailed error={data.error} what="SCIM provisioning" onRetry={data.retry} />;
  if (!data.data) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading SCIM provisioning" lines={3} /></div>;
  return <Panel key={verified} initial={data.data} ws={ws} />;
}
