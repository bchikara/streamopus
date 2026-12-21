'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import type { SupportContext } from '@/lib/support/supportContext';
import { createSupportThread, listSupportThreads, sendSupportMessage, type SupportMessage, type SupportNotice, type SupportThread } from './supportApi';

/**
 * Support chat's data: the person's open conversation (loaded when the panel
 * first opens, so replies that came while the tab was shut show then), and
 * the team's replies live over the socket (event support:reply on the
 * user:<id> room) while this tab is open.
 */

export interface SendInput { body: string; context?: SupportContext; replyEmail?: string }

export interface SupportChatState {
  thread: SupportThread | null;
  /** The account's own address when Cue can email it; null for a guest (they can leave one). */
  accountEmail: string | null;
  /** A signed-in account (replies go to its own email, no email field); false for a guest or signed out; null until the first load answers. */
  signedIn: boolean | null;
  /** "a day", "a few hours": the server's SUPPORT_REPLY_HOURS in words, and the hours themselves (expected reply time per conversation). */
  replyHours: number;
  replyPromise: string;
  /** The team's status notice, when something is known to be wrong. */
  notice: SupportNotice | null;
  loaded: boolean;
  sending: boolean;
  error: string | null;
  /** Team replies that arrived while the panel was shut. */
  unread: number;
  send: (input: SendInput) => Promise<boolean>;
  markSeen: () => void;
  startNew: () => void;
}

interface ReplyEvent { threadId: string; message: SupportMessage; thread?: SupportThread }

export function useSupportChat(open: boolean): SupportChatState {
  const { socket } = useSocket();
  const [thread, setThread] = useState<SupportThread | null>(null);
  const [accountEmail, setAccountEmail] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [replyPromise, setReplyPromise] = useState('a day');
  const [replyHours, setReplyHours] = useState(24);
  const [notice, setNotice] = useState<SupportNotice | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    if (!open || loaded) return;
    let alive = true;
    void listSupportThreads().then((r) => {
      if (!alive) return;
      setLoaded(true);
      // No answer (signed out, or offline): offer the email field rather than lose the reply.
      if (!r.ok) { setSignedIn(false); return; }
      setAccountEmail(r.data.accountEmail);
      setSignedIn(r.data.signedIn);
      if (r.data.replyPromise) setReplyPromise(r.data.replyPromise);
      if (r.data.replyHours) setReplyHours(r.data.replyHours);
      setNotice(r.data.notice);
      setThread((cur) => cur ?? r.data.threads.find((t) => t.status === 'open') ?? null);
    });
    return () => { alive = false; };
  }, [open, loaded]);

  useEffect(() => {
    if (!socket) return;
    const onReply = (e: ReplyEvent) => {
      if (!e?.threadId || !e.message) return;
      setThread((cur) => {
        if (e.thread) return e.thread;
        if (!cur || cur.id !== e.threadId || cur.messages.some((m) => m.id === e.message.id)) return cur;
        return { ...cur, messages: [...cur.messages, e.message] };
      });
      if (!openRef.current) setUnread((n) => n + 1);
    };
    socket.on('support:reply', onReply);
    return () => { socket.off('support:reply', onReply); };
  }, [socket]);

  const send = useCallback(async (input: SendInput): Promise<boolean> => {
    setSending(true);
    setError(null);
    const r = thread
      ? await sendSupportMessage(thread.id, { body: input.body, ...(input.replyEmail ? { replyEmail: input.replyEmail } : {}) })
      : await createSupportThread(input);
    setSending(false);
    if (!r.ok) { setError(r.message); return false; }
    setThread(r.data);
    return true;
  }, [thread]);

  const markSeen = useCallback(() => setUnread(0), []);
  const startNew = useCallback(() => { setThread(null); setError(null); }, []);

  return { thread, accountEmail, signedIn, replyPromise, replyHours, notice, loaded, sending, error, unread, send, markSeen, startNew };
}
