import type { ReactNode } from 'react';

/**
 * Nothing here yet, said once with one clear next step (Notion's empty
 * pages, Linear's empty views): a short title, one line on what will appear,
 * and at most one action. Dashed outline so it reads as a place to fill, not
 * a broken panel.
 */
export function EmptyState({ title, body, action, icon, className = '' }: { title: string; body?: string; action?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div className={`rounded-[18px] border-2 border-dashed border-[#C9CDD2] px-6 py-10 text-center ${className}`}>
      {icon && <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-full bg-[#F6F7F8] text-[#4A4E55]" aria-hidden>{icon}</div>}
      <p className="text-[17px] font-medium text-black">{title}</p>
      {body && <p className="mx-auto mt-1 max-w-[46ch] text-[15px] text-[#6B6F76]">{body}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}
