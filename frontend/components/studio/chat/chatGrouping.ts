import type { ChatMessage } from '@/types/chat';

/** Consecutive messages from one person within 5 minutes, shown as one block (ChatSidebar). */
export interface MessageGroup {
  userId: string;
  userName: string;
  messages: ChatMessage[];
  startTime: number;
}

const MAX_GROUP_TIME = 5 * 60 * 1000;

const startOfDay = (date: Date): number => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** "Today", "Yesterday", or a short date (with the year when it is not this year). */
export function getDateLabel(timestamp: number): string {
  const messageDate = new Date(timestamp);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const day = startOfDay(messageDate);
  if (day === startOfDay(today)) return 'Today';
  if (day === startOfDay(yesterday)) return 'Yesterday';
  return messageDate.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    year: messageDate.getFullYear() !== today.getFullYear() ? 'numeric' : undefined,
  });
}

export function groupMessagesByDay(messages: ChatMessage[]): Record<string, ChatMessage[]> {
  const dayGroups: Record<string, ChatMessage[]> = {};
  messages.forEach((msg) => {
    const dayKey = new Date(msg.timestamp).toDateString();
    (dayGroups[dayKey] ??= []).push(msg);
  });
  return dayGroups;
}

/** A line from the room itself (recording started or stopped), never grouped with anyone's messages. */
export const isSystemLine = (m: ChatMessage): boolean => m.type === 'system' || m.isSystemMessage === true;

export function groupMessages(messages: ChatMessage[]): MessageGroup[] {
  const groups: MessageGroup[] = [];
  messages.forEach((msg) => {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && !isSystemLine(msg) && !isSystemLine(lastGroup.messages[0]) && lastGroup.userId === msg.userId && msg.timestamp - lastGroup.messages[lastGroup.messages.length - 1].timestamp < MAX_GROUP_TIME) {
      lastGroup.messages.push(msg);
    } else {
      groups.push({ userId: msg.userId, userName: msg.userName, messages: [msg], startTime: msg.timestamp });
    }
  });
  return groups;
}

/** Bubble corners by position in the group: the side facing the sender is squared between messages. */
export function bubbleRadius(fromMe: boolean, index: number, count: number): string {
  const first = index === 0;
  const last = index === count - 1;
  if (count > 1) {
    if (fromMe) {
      if (first) return 'rounded-2xl rounded-tr-md';
      if (last) return 'rounded-2xl rounded-br-md';
      return 'rounded-2xl rounded-tr-md rounded-br-md';
    }
    if (first) return 'rounded-2xl rounded-tl-md';
    if (last) return 'rounded-2xl rounded-bl-md';
    return 'rounded-2xl rounded-tl-md rounded-bl-md';
  }
  return fromMe ? 'rounded-2xl rounded-br-md' : 'rounded-2xl rounded-bl-md';
}

export const URL_SPLIT = /(https?:\/\/[^\s]+)/g;

export function detectUrls(text: string): string[] {
  return text.match(URL_SPLIT) || [];
}
