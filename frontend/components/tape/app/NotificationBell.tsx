'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, AtSign, CloudOff, Bell, CheckCircle2, ClipboardList, Download, FileText, Flag, Globe, Link2Off, Lock, MessageSquare, Mic, Send, Sparkles, TimerReset, UserPlus, Users, Webhook } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useSocket } from '@/contexts/SocketContext';
import { logger } from '@/lib/logger';
import { useApiData } from '@/lib/net/useApiData';
import {
  FAILURE_KINDS, loadNotifications, markNotificationsRead, type AppNotification, type NotificationKind, type NotificationPage,
} from '@/lib/notifications/api';
import { LoadFailed } from '../states/LoadFailed';
import { RowsSkeleton } from '../states/Skeleton';
import { FOCUS, FOCUS_INSET, MENU, ICON_BTN_SM } from '../ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';

/**
 * The bell in the app bar and its inbox. Linear's inbox: a count on the bell,
 * newest first, a dot on what you have not seen, "Mark all read", and a click
 * opens the thing and reads it. Descript's export notice: the line says what
 * finished and links straight to the file; a failure says so in plain words.
 * It never pops up by itself and never toasts: background work finishing is
 * routine, so it waits here (red only on the line that failed). Live over the
 * socket, with a slow poll for when the socket is down.
 */

const POLL_MS = 60_000;

const ICONS: Record<NotificationKind, LucideIcon> = {
  export_ready: Download, export_failed: AlertCircle, take_ready: CheckCircle2, upload_failed: AlertCircle,
  transcript_ready: FileText, clips_ready: Sparkles, guest_joined: UserPlus,
  comment_mention: AtSign, comment_reply: MessageSquare, comment_new: MessageSquare,
  approval_request: CheckCircle2, approval_decision: CheckCircle2, upload_unfinished: CloudOff,
  engage_flagged: Flag, webhook_disabled: Webhook,
  post_failed: Send, account_reconnect: Link2Off, account_expiring: TimerReset, show_recap: ClipboardList, voice_consent: Mic, crm_sync_failed: Users, domain_check: Globe, review_link_locked: Lock,
  approval_due: TimerReset, access_request: UserPlus, access_decision: UserPlus, show_shared: Users,
};

export function ago(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** The inbox's data: first page by REST, new lines and reads from other tabs over the socket. */
function useInbox() {
  const q = useApiData<NotificationPage>('notifications', () => loadNotifications(), { pollMs: POLL_MS });
  const { socket } = useSocket();
  const { setData, retry } = q;
  useEffect(() => {
    if (!socket) return;
    const added = (n: AppNotification) => setData((prev) => {
      const list = prev?.notifications ?? [];
      if (list.some((x) => x.id === n.id)) return prev ?? { notifications: list, unread: 0, next: null };
      return { notifications: [n, ...list], unread: (prev?.unread ?? 0) + (n.read ? 0 : 1), next: prev?.next ?? null };
    });
    const read = ({ unread }: { unread: number }) => {
      if (unread === 0) setData((prev) => ({ notifications: (prev?.notifications ?? []).map((x) => ({ ...x, read: true })), unread: 0, next: prev?.next ?? null }));
      else retry();
    };
    socket.on('notification', added);
    socket.on('notifications-read', read);
    socket.on('connect', retry);
    // A line was retitled or taken back (an upload that finished after all): reload the page of lines.
    socket.on('notifications-changed', retry);
    return () => { socket.off('notification', added); socket.off('notifications-read', read); socket.off('connect', retry); socket.off('notifications-changed', retry); };
  }, [socket, setData, retry]);
  return q;
}

function Row({ n, onOpen }: { n: AppNotification; onOpen: (n: AppNotification) => void }) {
  const Icon = ICONS[n.kind] ?? Bell;
  const failed = FAILURE_KINDS.has(n.kind);
  return (
    <li>
      <button type="button" onClick={() => onOpen(n)} data-testid="notification-row" data-read={n.read ? 'true' : 'false'} data-kind={n.kind}
        className={`flex w-full items-start gap-3 rounded-[10px] px-3 py-2.5 text-left hover:bg-[#F6F7F8] ${FOCUS_INSET}`}>
        <Icon size={16} aria-hidden className={`mt-0.5 shrink-0 ${failed ? 'text-[#C42A14]' : 'text-black'}`} />
        <span className="min-w-0 flex-1">
          <span className={`block text-[14px] leading-snug ${n.read ? 'text-[#4A4E55]' : 'font-semibold text-black'}`}>{n.title}</span>
          {n.body && <span className="mt-0.5 block truncate text-[13px] text-[#4A4E55]">{n.body}</span>}
          <span className="mt-0.5 block text-[12px] text-[#6B6F76]">{ago(n.createdAt)}</span>
        </span>
        {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-black"><span className="sr-only">Unread</span></span>}
      </button>
    </li>
  );
}

function Panel({ q, onOpen, onAllRead, onOlder, panelRef }: {
  panelRef: React.Ref<HTMLDivElement>; q: ReturnType<typeof useInbox>; onOpen: (n: AppNotification) => void; onAllRead: () => void; onOlder: () => void;
}) {
  const data = q.data;
  // Phones: pinned under the bar across the screen, as the Getting started panel; anchored to the bell it ran off the left edge.
  return (
    <div ref={panelRef} role="dialog" aria-label="Notifications" className={`fixed inset-x-4 top-[72px] z-40 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[380px] ${MENU}`}>
      <div className="flex items-center justify-between gap-3 px-3 pb-1.5 pt-1">
        <p className="text-[15px] font-semibold">Notifications</p>
        {data && data.unread > 0 && (
          <button type="button" onClick={onAllRead} data-testid="notifications-all-read" className={`rounded-full px-2 py-1 text-[13px] font-medium text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black ${FOCUS}`}>Mark all read</button>
        )}
      </div>
      <div className="max-h-[min(440px,70vh)] overflow-y-auto border-t border-[#E3E5E8] pt-1">
        {!data && q.error && <LoadFailed compact error={q.error} what="your notifications" onRetry={q.retry} />}
        {!data && !q.error && <RowsSkeleton label="Loading your notifications" rows={3} frame={false} />}
        {data && data.notifications.length === 0 && (
          <p className="px-3 py-6 text-center text-[14px] text-[#4A4E55]" data-testid="notifications-empty">Nothing yet. Finished exports, transcripts and clip ideas show up here.</p>
        )}
        {data && data.notifications.length > 0 && (
          <ul>{data.notifications.map((n) => <Row key={n.id} n={n} onOpen={onOpen} />)}</ul>
        )}
        {data?.next && (
          <button type="button" onClick={onOlder} className={`w-full rounded-[10px] px-3 py-2 text-[13px] font-medium text-[#4A4E55] hover:bg-[#F6F7F8] ${FOCUS_INSET}`}>Show older</button>
        )}
      </div>
    </div>
  );
}

export function NotificationBell() {
  const q = useInbox();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { setData, retry } = q;
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const panel = useFocusScope(open, () => setOpen(false), { trap: false });

  const read = useCallback((target: { ids: string[] } | { all: true }) => {
    const ids = 'ids' in target ? new Set(target.ids) : null;
    setData((prev) => {
      const list = (prev?.notifications ?? []).map((x) => (!ids || ids.has(x.id) ? { ...x, read: true } : x));
      return { notifications: list, unread: ids ? Math.max(0, (prev?.unread ?? 0) - (prev?.notifications ?? []).filter((x) => ids.has(x.id) && !x.read).length) : 0, next: prev?.next ?? null };
    });
    markNotificationsRead(target).then((unread) => setData((prev) => ({ notifications: prev?.notifications ?? [], unread, next: prev?.next ?? null })))
      .catch((e: unknown) => { logger.warn('Marking notifications read failed', e); retry(); });
  }, [setData, retry]);

  const openOne = (n: AppNotification) => {
    if (!n.read) read({ ids: [n.id] });
    setOpen(false);
    if (n.link) router.push(n.link);
  };
  const older = () => {
    const next = q.data?.next;
    if (!next) return;
    loadNotifications(next).then((page) => setData((prev) => ({
      notifications: [...(prev?.notifications ?? []), ...page.notifications.filter((x) => !(prev?.notifications ?? []).some((y) => y.id === x.id))],
      unread: page.unread, next: page.next,
    }))).catch((e: unknown) => logger.warn('Older notifications did not load', e));
  };

  const unread = q.data?.unread ?? 0;
  return (
    <div ref={ref} className="relative">
      <button type="button" data-testid="notifications-bell" onClick={() => { setOpen((o) => !o); if (!open) retry(); }} aria-haspopup="dialog" aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        className={`relative ${ICON_BTN_SM}`}>
        <Bell size={16} aria-hidden />
        {unread > 0 && (
          <span data-testid="notifications-count" className="absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-black px-1 text-center text-[11px] font-semibold leading-[18px] text-white tabular-nums">{unread > 9 ? '9+' : unread}</span>
        )}
      </button>
      {open && <Panel panelRef={panel} q={q} onOpen={openOne} onAllRead={() => read({ all: true })} onOlder={older} />}
    </div>
  );
}
