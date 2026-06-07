'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { motion, useSpring, useReducedMotion } from 'framer-motion';
import { SPRING_SNAPPY } from './motion';

const MotionLink = motion(Link);

/**
 * MagneticButton — primary CTA that tracks the cursor within its radius and
 * springs back on leave (Family/Cosmos move). Disabled on touch + reduced-motion.
 * Renders an <a>/Link when `href` is given, otherwise a <button>.
 */
export function MagneticButton({
  children, className = '', strength = 0.25, href, onClick,
}: {
  children: React.ReactNode;
  className?: string;
  strength?: number;
  href?: string;
  onClick?: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const x = useSpring(0, SPRING_SNAPPY);
  const y = useSpring(0, SPRING_SNAPPY);

  const onMove = (e: React.MouseEvent) => {
    if (reduce) return;
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    x.set((e.clientX - (r.left + r.width / 2)) * strength);
    y.set((e.clientY - (r.top + r.height / 2)) * strength);
  };
  const reset = () => { x.set(0); y.set(0); };

  const shared = {
    style: { x, y },
    onMouseMove: onMove,
    onMouseLeave: reset,
    whileHover: reduce ? undefined : { scale: 1.03 },
    whileTap: { scale: 0.97 },
    className,
  } as const;

  if (href) {
    return (
      <MotionLink href={href} ref={ref as React.Ref<HTMLAnchorElement>} {...shared} onClick={onClick}>
        {children}
      </MotionLink>
    );
  }

  return (
    <motion.button ref={ref as React.Ref<HTMLButtonElement>} {...shared} onClick={onClick}>
      {children}
    </motion.button>
  );
}
