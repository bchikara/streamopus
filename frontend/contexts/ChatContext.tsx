'use client';

import React, { createContext, useContext, useState, ReactNode } from 'react';
import type { ChatMessage } from '@/types/chat';

export type { ChatMessage } from '@/types/chat';

interface ChatContextType {
  sessionMessages: { [sessionId: string]: ChatMessage[] };
  setSessionMessages: (sessionId: string, messages: ChatMessage[]) => void;
  appendMessage: (sessionId: string, message: ChatMessage) => void;
  prependMessages: (sessionId: string, messages: ChatMessage[]) => void;
  updateMessage: (sessionId: string, messageId: string, updates: Partial<ChatMessage>) => void;
  clearSessionMessages: (sessionId: string) => void;
  /** Adds messages missed while disconnected: one copy per id, in time order. */
  mergeMessages: (sessionId: string, messages: ChatMessage[]) => void;
}

const ChatContext = createContext<ChatContextType | undefined>(undefined);

export function ChatProvider({ children }: { children: ReactNode }) {
  const [sessionMessages, setAllSessionMessages] = useState<{ [sessionId: string]: ChatMessage[] }>({});

  const setSessionMessages = (sessionId: string, messages: ChatMessage[]) => {
    setAllSessionMessages((prev) => ({
      ...prev,
      [sessionId]: messages,
    }));
  };

  const appendMessage = (sessionId: string, message: ChatMessage) => {
    setAllSessionMessages((prev) => ({
      ...prev,
      [sessionId]: [...(prev[sessionId] || []), message],
    }));
  };

  const prependMessages = (sessionId: string, messages: ChatMessage[]) => {
    setAllSessionMessages((prev) => ({
      ...prev,
      [sessionId]: [...messages, ...(prev[sessionId] || [])],
    }));
  };

  const updateMessage = (sessionId: string, messageId: string, updates: Partial<ChatMessage>) => {
    setAllSessionMessages((prev) => ({
      ...prev,
      [sessionId]: (prev[sessionId] || []).map((msg) =>
        msg.id === messageId ? { ...msg, ...updates } : msg
      ),
    }));
  };

  const mergeMessages = (sessionId: string, messages: ChatMessage[]) => {
    setAllSessionMessages((prev) => {
      const byId = new Map((prev[sessionId] || []).map((m) => [m.id, m]));
      messages.forEach((m) => byId.set(m.id, { ...byId.get(m.id), ...m }));
      return { ...prev, [sessionId]: Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp) };
    });
  };

  const clearSessionMessages = (sessionId: string) => {
    setAllSessionMessages((prev) => {
      const newState = { ...prev };
      delete newState[sessionId];
      return newState;
    });
  };

  return (
    <ChatContext.Provider
      value={{
        sessionMessages,
        setSessionMessages,
        appendMessage,
        prependMessages,
        updateMessage,
        clearSessionMessages,
        mergeMessages,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

export function useChatContext() {
  const context = useContext(ChatContext);
  if (context === undefined) {
    throw new Error('useChatContext must be used within a ChatProvider');
  }
  return context;
}
