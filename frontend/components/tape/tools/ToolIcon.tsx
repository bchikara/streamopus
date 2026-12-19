import { AudioLines, Captions, FileText, Languages, ListOrdered, Scissors, type LucideIcon } from 'lucide-react';
import type { Tool } from '@/lib/tools/registry';

const ICONS: Record<Tool['icon'], LucideIcon> = { FileText, Scissors, Captions, AudioLines, ListOrdered, Languages };

export function ToolIcon({ icon, size = 18 }: { icon: Tool['icon']; size?: number }) {
  const Icon = ICONS[icon];
  return <Icon size={size} aria-hidden />;
}
