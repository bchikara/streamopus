'use client';

import { logger } from '@/lib/logger';

import React, { useState, useRef, useEffect } from 'react';
import { Loader2, MessageCircle, X } from 'lucide-react';
import { Socket } from 'socket.io-client';
import { Sheet } from '@/components/cue/Sheet';
import { useChatContext } from '@/contexts/ChatContext';
import { useToast } from '@/contexts/ToastContext';
import type { ChatMessage } from '@/types/chat';
import { useChatResync } from '@/hooks/useChatResync';
import { useChatRefusal } from './useChatRefusal';
import { ChatComposer } from './chat/ChatComposer';
import { ChatMessageList, TypingLine } from './chat/ChatMessageList';
import { SEGMENT, SEGMENTED } from '@/components/tape/ui';

export type { ChatMessage } from '@/types/chat';

interface ChatSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId: string;
  currentUserId: string;
  currentUserName: string;
  socket: Socket | null;
  /** False for a guest while the host has chat off for guests: they read but cannot write. */
  canSend?: boolean;
  /** One-tap messages under the box; guests get their own set (cues like "You're on next" are the crew's). */
  quick?: ReadonlyArray<string>;
  /** Host and producers: "@Sam ..." offers to go as a cue card (studio/cue/ChatCueOffer). */
  cueOffer?: (input: string, clear: () => void) => React.ReactNode;
  /**
   * Host and producers: the viewers' chat from every destination
   * (studio/streamChat/AudiencePane), a second tab, "Stream chat", beside this backstage chat.
   * Kept apart as docs/setups/04-live-chat-audience.md recommends (Restream
   * and StreamYard keep studio chat and viewer comments in separate lists), so
   * a cue to a guest is never mistaken for a viewer's message.
   */
  audience?: () => React.ReactNode;
  /** Host and producers: delete anyone's backstage message for everyone (logged in the show's activity). */
  canModerate?: boolean;
}

const MESSAGES_PER_PAGE = 20;

/** One-tap messages people send while running a live show (backstage cues). */
const QUICK = ['Can you hear me?', 'Starting in 1 minute', "You're on next", 'Please mute', 'Be right back'];

/**
 * Backstage (the studio's own chat) and Stream chat (viewers, every destination): the selected one filled black.
 * Named after Restream Studio's "Private chat" / "Chat" split and StreamYard's "Private chat" / "Comments";
 * "Stream chat" rather than "Comments" because Publish > Comments is the Engager's inbox, and not "Audience"
 * because the webinar's watch-page people are More > Attendees (Zoom Webinars' Attendees tab).
 */
function ChatTabs({ tab, onTab }: { tab: 'backstage' | 'audience'; onTab: (t: 'backstage' | 'audience') => void }) {
  return (
    <div role="tablist" aria-label="Chat" className={`ml-auto mr-2 ${SEGMENTED} !p-0.5`}>
      {(['backstage', 'audience'] as const).map((t) => (
        <button key={t} type="button" role="tab" aria-selected={tab === t} aria-pressed={tab === t} onClick={() => onTab(t)} className={`${SEGMENT} !px-3 !py-1 text-[13px]`}>
          {t === 'backstage' ? 'Backstage' : 'Stream chat'}
        </button>
      ))}
    </div>
  );
}

export default function ChatSidebar({
  isOpen,
  onClose,
  sessionId,
  currentUserId,
  currentUserName,
  socket,
  canSend = true,
  quick = QUICK, cueOffer, audience, canModerate = false,
}: ChatSidebarProps) {
  const [tab, setTab] = useState<'backstage' | 'audience'>('backstage');
  const onAudience = Boolean(audience) && tab === 'audience';
  const { sessionMessages, setSessionMessages, appendMessage, prependMessages, updateMessage, mergeMessages } = useChatContext();
  // The socket came back (hooks/useStudioSocketRejoin.ts): the next loaded page is the latest backlog, merged in.
  const resyncingRef = useChatResync(socket, sessionId, MESSAGES_PER_PAGE);
  const { showToast } = useToast();

  // Get messages for current session from context
  const messages = sessionMessages[sessionId] || [];

  const [inputValue, setInputValue] = useState('');
  const { refused, slow, noteSent } = useChatRefusal(socket, sessionId, setInputValue);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(true);
  const [typingUsers, setTypingUsers] = useState<Set<string>>(new Set());
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [showDateBadges, setShowDateBadges] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const scrollTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const previousMessageCountRef = useRef<number>(0);
  const isPaginationUpdateRef = useRef<boolean>(false);


  // Auto-scroll to bottom on new messages
  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  // Check if user is scrolled near bottom
  const isNearBottom = () => {
    if (!messagesContainerRef.current) return true;

    const { scrollTop, scrollHeight, clientHeight } = messagesContainerRef.current;
    const threshold = 150; // pixels from bottom
    return scrollHeight - scrollTop - clientHeight < threshold;
  };

  // Scroll to bottom when new messages arrive (not during load more)
  useEffect(() => {
    if (messages.length === 0) return;

    const isNewMessage = messages.length > previousMessageCountRef.current;
    const isFirstLoad = previousMessageCountRef.current === 0;

    // Skip auto-scroll if this was a pagination update
    if (isPaginationUpdateRef.current) {
      isPaginationUpdateRef.current = false;
      previousMessageCountRef.current = messages.length;
      return;
    }

    // Only scroll if we're not loading more (pagination)
    if (!isLoadingMore && isNewMessage) {
      // Check if it's the user's own message (last message)
      const lastMessage = messages[messages.length - 1];
      const isOwnMessage = lastMessage?.userId === currentUserId;

      // Auto-scroll only if:
      // 1. First load, OR
      // 2. User's own message, OR
      // 3. User is already near the bottom
      if (isFirstLoad || isOwnMessage || isNearBottom()) {
        const behavior = isFirstLoad ? 'auto' : 'smooth';
        setTimeout(() => scrollToBottom(behavior), 100);
      }
    }

    previousMessageCountRef.current = messages.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scroll logic keys off messages.length + refs; depending on the messages array identity would double-fire auto-scroll
  }, [messages.length, isLoadingMore, currentUserId]);

  // Load initial messages when sidebar opens
  useEffect(() => {
    if (isOpen && socket && isInitialLoad) {
      loadMessages();
      // Don't set isInitialLoad to false here - let the handler do it after messages load
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadMessages is a stable emitter recreated each render; gating on isOpen/socket/isInitialLoad is the intended trigger
  }, [isOpen, socket, isInitialLoad]);

  // Reset flags when sidebar closes (but keep messages in context)
  useEffect(() => {
    if (!isOpen) {
      // Reset flags but DON'T clear messages - they're cached in context
      setIsInitialLoad(messages.length === 0); // Only initial load if no messages cached
      previousMessageCountRef.current = 0;
      isPaginationUpdateRef.current = false;
      setShowDateBadges(false);
    }
  }, [isOpen, messages.length]);

  // Socket event listeners
  useEffect(() => {
    if (!socket) return;

    // Handle received messages
    const handleMessageReceived = (data: ChatMessage) => {
      appendMessage(sessionId, {
        id: data.id,
        userId: data.userId,
        userName: data.userName,
        message: data.message,
        type: data.type,
        timestamp: data.timestamp,
        linkPreview: data.linkPreview,
        emojiUrl: data.emojiUrl,
        stickerUrl: data.stickerUrl,
      });
    };

    // Handle loaded messages (pagination)
    const handleMessagesLoaded = (data: { messages: ChatMessage[]; hasMore: boolean }) => {
      if (resyncingRef.current) {
        resyncingRef.current = false;
        mergeMessages(sessionId, data.messages);
        return;
      }

      if (isLoadingMore) {
        // Mark this as a pagination update to prevent auto-scroll
        isPaginationUpdateRef.current = true;

        // Prepend older messages (pagination)
        prependMessages(sessionId, data.messages);
        setIsLoadingMore(false);
      } else {
        // Initial load - only load if we don't have messages cached
        if (messages.length === 0) {
          setSessionMessages(sessionId, data.messages);
        }
        setIsInitialLoad(false);
      }

      setHasMoreMessages(data.hasMore);
    };

    // Handle typing indicators
    const handleUserTyping = (data: { userId: string; userName: string }) => {
      if (data.userId !== currentUserId) {
        setTypingUsers((prev) => new Set(prev).add(data.userName));
      }
    };

    const handleUserStoppedTyping = (_data: { userId: string }) => {
      // Simplified: clear all typing indicators (no userId->userName map maintained yet)
      setTypingUsers(() => new Set());
    };

    // Handle message deletion
    const handleMessageDeleted = (data: { messageId: string }) => {
      const currentMessages = sessionMessages[sessionId] || [];
      setSessionMessages(sessionId, currentMessages.filter((msg) => msg.id !== data.messageId));
    };

    // Handle link preview update
    const handleLinkPreviewUpdate = (data: {
      messageId: string;
      linkPreview: {
        url: string;
        title?: string;
        description?: string;
        image?: string;
        siteName?: string;
      };
    }) => {
      updateMessage(sessionId, data.messageId, {
        linkPreview: data.linkPreview,
        type: 'link',
      });
    };

    // Handle errors
    const handleChatError = (data: { error: string }) => {
      logger.error('[Chat] Error:', data.error);
      showToast('error', data.error || 'Failed to send message. Please try again.');
    };

    // Register event listeners
    socket.on('chat-message-received', handleMessageReceived);
    socket.on('chat-messages-loaded', handleMessagesLoaded);
    socket.on('chat-user-typing', handleUserTyping);
    socket.on('chat-user-stopped-typing', handleUserStoppedTyping);
    socket.on('chat-message-deleted', handleMessageDeleted);
    socket.on('chat-link-preview-ready', handleLinkPreviewUpdate);
    socket.on('chat-error', handleChatError);

    // Cleanup
    return () => {
      socket.off('chat-message-received', handleMessageReceived);
      socket.off('chat-messages-loaded', handleMessagesLoaded);
      socket.off('chat-user-typing', handleUserTyping);
      socket.off('chat-user-stopped-typing', handleUserStoppedTyping);
      socket.off('chat-message-deleted', handleMessageDeleted);
      socket.off('chat-link-preview-ready', handleLinkPreviewUpdate);
      socket.off('chat-error', handleChatError);

      // Clear typing timeout
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }

      // Clear scroll timeout
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }
    };
  }, [socket, currentUserId, isLoadingMore, sessionId, appendMessage, prependMessages, setSessionMessages, updateMessage, mergeMessages, resyncingRef, sessionMessages, messages.length, showToast]);

  // Handle scroll to load more messages
  const handleScroll = () => {
    if (!messagesContainerRef.current) return;

    const { scrollTop } = messagesContainerRef.current;

    // Show date badges on scroll
    setShowDateBadges(true);

    // Clear existing timeout
    if (scrollTimeoutRef.current) {
      clearTimeout(scrollTimeoutRef.current);
    }

    // Hide badges after 10 seconds of no scroll
    scrollTimeoutRef.current = setTimeout(() => {
      setShowDateBadges(false);
    }, 10000);

    // Load more when scrolled to top
    if (scrollTop === 0 && hasMoreMessages && !isLoadingMore) {
      loadMoreMessages();
    }
  };

  // Load messages from backend
  const loadMessages = (before?: Date) => {
    if (!socket) return;

    socket.emit('chat-load-messages', {
      sessionId,
      before,
      limit: MESSAGES_PER_PAGE,
    });
  };

  const loadMoreMessages = () => {
    if (!hasMoreMessages || isLoadingMore || messages.length === 0) return;

    setIsLoadingMore(true);
    const oldestMessage = messages[0];
    loadMessages(new Date(oldestMessage.timestamp));
  };

  const handleSendMessage = (text?: string) => {
    const body = (text ?? inputValue).trim();
    if (!body || !socket) return;

    // Stop typing indicator
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    socket.emit('chat-typing-stop', {
      sessionId,
      userId: currentUserId,
    });

    // Send message
    noteSent(body);
    socket.emit('chat-message', {
      sessionId,
      userId: currentUserId,
      userName: currentUserName,
      message: body,
      type: 'text',
      timestamp: Date.now(),
    });

    setInputValue('');
    inputRef.current?.focus();
  };

  // Handle typing indicator
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInputValue(e.target.value);

    if (!socket) return;

    // Send typing start
    socket.emit('chat-typing-start', {
      sessionId,
      userId: currentUserId,
      userName: currentUserName,
    });

    // Clear existing timeout
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    // Set new timeout to stop typing indicator
    typingTimeoutRef.current = setTimeout(() => {
      socket.emit('chat-typing-stop', {
        sessionId,
        userId: currentUserId,
      });
    }, 2000);
  };

  // A reference surface: you read and post chat *while* running the room, so
  // this is a non-modal Sheet — no dimming, no focus trap. (It used to dim the
  // whole room with bg-black/30 just to show a message list, and the
  // `if (!isOpen) return null` guard meant its exit animation never played.)
  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      side="right"
      docked
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-black px-4 py-3.5">
          <h2 id="cue-sheet-title" className="font-tape-display text-[18px] font-medium text-black">Chat</h2>
          {audience && <ChatTabs tab={tab} onTab={setTab} />}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat"
            className="grid h-8 w-8 place-items-center max-sm:h-11 max-sm:w-11 rounded-full text-black hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      }
      // Chat owns its own scrolling: a scroll container plus a pinned composer.
      bodyClassName="flex min-h-0 flex-1 flex-col"
    >
      {onAudience && audience?.()}
      {!onAudience && (<>
        {/* Messages container with scroll */}
        <div
          ref={messagesContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto overflow-x-hidden px-3 pt-3 touch-pan-y"
          style={{
            WebkitOverflowScrolling: 'touch',
            minHeight: 0
          }}
        >
          <div className="flex min-h-full flex-col space-y-3 pb-4">
        {/* Loading indicator at top - only for pagination */}
        {isLoadingMore && messages.length > 0 && (
          <div className="flex justify-center py-3 mb-2">
            <div className="rounded-full bg-[#F6F7F8] px-4 py-2" role="status" aria-label="Loading earlier messages">
              <Loader2 className="h-5 w-5 animate-spin text-black" />
            </div>
          </div>
        )}

        {/* Empty state - only show after initial load completes */}
        {messages.length === 0 && !isInitialLoad && (
          <div className="mt-auto px-2 pb-1">
            <MessageCircle className="mb-2 h-6 w-6 text-black/30" />
            <p className="text-[14px] font-medium text-black">Talk behind the scenes</p>
            <p className="mt-0.5 text-[13px] text-[#4A4E55]">Only people in the studio see this chat. Viewers and recordings never do.</p>
          </div>
        )}

        {/* Initial loading state */}
        {messages.length === 0 && isInitialLoad && (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-6 h-6 text-black/40 animate-spin" />
          </div>
        )}

        <ChatMessageList messages={messages} currentUserId={currentUserId} showDateBadges={showDateBadges} canModerate={canModerate} onDelete={(messageId) => socket?.emit('chat-delete-message', { sessionId, messageId })} />

        <TypingLine typingUsers={typingUsers} />

        <div ref={messagesEndRef} />
          </div>
        </div>

        <ChatComposer
          canSend={canSend}
          refused={refused}
          slow={slow}
          value={inputValue}
          setValue={setInputValue}
          quick={quick}
          cueOffer={cueOffer}
          inputRef={inputRef}
          onChange={handleInputChange}
          onSend={handleSendMessage}
        />
      </>)}
    </Sheet>
  );
}
