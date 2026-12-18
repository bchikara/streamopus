// Chat message types — single source of truth used by ChatContext and ChatSidebar

/** 'system': a line from the room itself ("Sam started recording"), saved by the server and shown centred, never as a bubble. */
export type ChatMessageType = 'text' | 'emoji' | 'sticker' | 'link' | 'system';

export interface ChatLinkPreview {
  url: string;
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
}

export interface ChatMessage {
  id: string;
  sessionId?: string;
  userId: string;
  userName: string;
  message: string;
  timestamp: number;
  isSystemMessage?: boolean;
  type?: ChatMessageType;
  linkPreview?: ChatLinkPreview;
  emojiUrl?: string;
  stickerUrl?: string;
}
