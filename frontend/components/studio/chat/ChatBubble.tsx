'use client';

import { Link as LinkIcon } from 'lucide-react';
import type { ChatMessage } from '@/types/chat';
import { bubbleRadius, detectUrls, URL_SPLIT } from './chatGrouping';
import { DeleteMessage } from './DeleteMessage';

function LinkPreview({ preview }: { preview: NonNullable<ChatMessage['linkPreview']> }) {
  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer"
      className="group mb-2 block cursor-pointer overflow-hidden rounded-[12px] border border-black/10 bg-[#F6F7F8] transition-colors hover:border-black/30"
    >
      {preview.image && (
        // eslint-disable-next-line @next/next/no-img-element -- arbitrary remote preview URL with onError fallback; next/image would change layout and need remote-domain config
        <img
          src={preview.image}
          alt={preview.title || 'Link preview'}
          className="w-full h-40 object-contain bg-black/30 group-hover:scale-105 transition-transform"
          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
        />
      )}
      <div className="p-2">
        {preview.title && <p className="text-xs font-semibold line-clamp-1 group-hover:underline">{preview.title}</p>}
        {preview.description && <p className="mt-1 line-clamp-2 text-xs text-[#4A4E55]">{preview.description}</p>}
        {preview.siteName && (
          <p className="mt-1 flex items-center gap-1 text-xs text-[#6B6F76]">
            <LinkIcon className="w-3 h-3" />
            {preview.siteName}
          </p>
        )}
      </div>
    </a>
  );
}

function MessageText({ text }: { text: string }) {
  if (detectUrls(text).length === 0) {
    return <span className="text-sm leading-relaxed whitespace-pre-wrap" style={{ wordBreak: 'break-word' }}>{text}</span>;
  }
  return (
    <div className="text-sm leading-relaxed whitespace-pre-wrap" style={{ wordBreak: 'break-word' }}>
      {text.split(URL_SPLIT).map((part, i) => (/^https?:\/\//.test(part)
        ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline hover:opacity-80 break-all">{part}</a>
        : <span key={i}>{part}</span>))}
    </div>
  );
}

/** One message: the sender's initial on the last of a group, the bubble, a link preview, the time; delete when allowed (own, or crew). */
export function ChatBubble({ msg, fromMe, index, count, onDelete }: { msg: ChatMessage; fromMe: boolean; index: number; count: number; onDelete?: () => void }) {
  const isLastInGroup = index === count - 1;
  return (
    <div className={`flex items-end gap-2 ${fromMe ? 'flex-row-reverse justify-end' : 'flex-row justify-start'}`}>
      <div className="w-8 h-8 flex-shrink-0">
        {isLastInGroup && (
          <div className="w-full h-full rounded-full border-[1.5px] border-black bg-white flex items-center justify-center text-black text-xs font-semibold">
            {msg.userName.charAt(0).toUpperCase()}
          </div>
        )}
      </div>
      <div className={`flex items-end gap-2 group/message ${fromMe ? 'justify-end' : 'justify-start'}`}>
        <div
          className={`relative ${bubbleRadius(fromMe, index, count)} ${
            fromMe
              ? 'bg-[#C7F000] text-black border-[1.5px] border-black px-3 pt-2 pb-2'
              : 'bg-[#F6F7F8] text-black border-[1.5px] border-black/10 px-3 pt-2 pb-2'
          }`}
          style={{ maxWidth: '250px', width: 'max-content' }}
        >
          {msg.linkPreview && <LinkPreview preview={msg.linkPreview} />}
          <div className="pr-9"><MessageText text={msg.message} /></div>
          <span
            className={`absolute text-[10px] opacity-60 select-none pointer-events-none ${fromMe ? 'bottom-1 right-2' : 'bottom-1 right-3'}`}
            style={{ lineHeight: '1' }}
          >
            {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
          </span>
        </div>
        {onDelete && <DeleteMessage onDelete={onDelete} label={fromMe ? 'Delete your message' : `Delete message from ${msg.userName}`} />}
      </div>
    </div>
  );
}
