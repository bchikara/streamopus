'use client';

import type { ReactNode } from 'react';
import { MotionConfig } from 'framer-motion';
import { useReduceMotion } from '@/lib/prefs/motion';

/** Applies Settings > Accessibility > Reduce motion to every animation. */
export function MotionPreference({ children }: { children: ReactNode }) {
  const [reduce] = useReduceMotion();
  return <MotionConfig reducedMotion={reduce ? 'always' : 'user'}>{children}</MotionConfig>;
}
