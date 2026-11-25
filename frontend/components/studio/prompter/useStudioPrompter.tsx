'use client';

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Socket } from 'socket.io-client';
import type { StudioParticipant } from '@/contexts/studioTypes';
import { shareSummary } from '@/lib/studio/prompterSync';
import { usePrompterSync, useSharedScript } from './usePrompterSync';
import type { PrompterLink } from './usePrompterLink';
import { DrivenBanner, ProducerBar, ShareButton, SharePanel } from './PrompterParts';

/**
 * The shared prompter in the host's and producer's studio (views/HostView).
 * The host's window leads: it can be shared with guests and steered by a
 * producer. A producer's window shows the host's script, follows it, and
 * carries the operator bar. Guests use prompter/GuestPrompter.
 */

interface Args {
  socket: Socket | null;
  sessionId: string;
  role: 'host' | 'producer' | 'guest';
  me: string;
  participants: Map<string, StudioParticipant>;
  isOpen: boolean;
  open: () => void;
  /** Filled with "the host saved the script" so readers fetch it again. */
  onSavedRef: MutableRefObject<() => void>;
}

function useHostLink(a: Args, sync: ReturnType<typeof usePrompterSync>): PrompterLink | undefined {
  const [sharing, setSharing] = useState(false);
  const guests = useMemo(() => Array.from(a.participants.values()).filter((p) => p.role === 'guest')
    .map((p) => ({ userId: p.userId, name: p.userName || 'Guest' })), [a.participants]);
  const { view, viewRef, serverNow, report, share, drive } = sync;
  const summary = shareSummary(view?.shares, guests.length);
  const driver = view?.driverId ? view.driverName : null;
  return useMemo<PrompterLink | undefined>(() => {
    if (a.role !== 'host') return undefined;
    return {
      kind: 'lead', view, viewRef, serverNow, report, locked: driver !== null,
      status: summary ? `${summary}. Never in the recording or the stream.` : undefined,
      header: <ShareButton open={sharing} onToggle={() => setSharing((v) => !v)} summary={summary} />,
      banner: (
        <>
          {driver !== null && <DrivenBanner name={driver} onTakeBack={() => drive(false)} />}
          {sharing && <SharePanel shares={view?.shares} guests={guests} onShare={share} />}
        </>
      ),
    };
  }, [a.role, view, viewRef, serverNow, report, driver, summary, sharing, guests, share, drive]);
}

function useProducerLink(a: Args, sync: ReturnType<typeof usePrompterSync>): PrompterLink | undefined {
  const [sections, setSections] = useState<{ index: number; label: string }[]>([]);
  const { view, viewRef, serverNow, drive, command } = sync;
  return useMemo<PrompterLink | undefined>(() => {
    if (a.role !== 'producer') return undefined;
    return {
      kind: 'follow', view, viewRef, serverNow, onSections: setSections,
      status: 'The host’s prompter. Only the crew and shared guests see it.',
      controls: <ProducerBar view={view} viewRef={viewRef} serverNow={serverNow} me={a.me} sections={sections} drive={drive} command={command} />,
    };
  }, [a.role, a.me, view, viewRef, serverNow, sections, drive, command]);
}

export function useStudioPrompter(a: Args) {
  const sync = usePrompterSync({ socket: a.socket, sessionId: a.sessionId, enabled: a.role !== 'guest' });
  const hostLink = useHostLink(a, sync);
  const producerLink = useProducerLink(a, sync);
  const hostScript = useSharedScript(sync, a.role === 'producer' && a.isOpen);

  const { scriptSaved } = sync;
  const { onSavedRef, role } = a;
  useEffect(() => { onSavedRef.current = role === 'host' ? scriptSaved : () => undefined; }, [onSavedRef, role, scriptSaved]);

  // A producer takes the host's prompter: it opens on the host's screen with the banner.
  const driverId = sync.view?.driverId ?? null;
  const prevDriver = useRef<string | null>(null);
  const { isOpen, open } = a;
  useEffect(() => {
    if (role === 'host' && driverId && driverId !== prevDriver.current && !isOpen) open();
    prevDriver.current = driverId;
  }, [role, driverId, isOpen, open]);

  return { link: hostLink ?? producerLink, hostScript, error: sync.error };
}
