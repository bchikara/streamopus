'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { MeshBackdrop } from './MeshBackdrop';

const EASE = [0.23, 1, 0.32, 1] as const;

/** Shared field/button styles so every auth page matches the Cue theme. */
export const authInput =
  'w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-white placeholder-white/35 transition-all focus:border-[#C7F000]/55 focus:outline-none focus:ring-2 focus:ring-[#C7F000]/30';
export const authInputError = 'border-[#FF6B60]/55';
export const authLabel = 'mb-2 block text-sm font-medium text-white/70';
export const authPrimaryBtn =
  'w-full rounded-full bg-[#C7F000] px-5 py-3 text-center text-sm font-medium text-[#0B0A0A] transition-transform hover:scale-[1.02] disabled:cursor-not-allowed disabled:opacity-50';
export const authLink = 'text-[#C7F000] transition-colors hover:text-[#d6ff3a]';

/** Cue "C" lime square + Fraunces wordmark — the shared brand mark. */
export function CueLogo({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-12 w-12 rounded-2xl text-lg' : 'h-9 w-9 rounded-lg text-base';
  const word = size === 'lg' ? 'text-2xl' : 'text-xl';
  return (
    <Link href="/" className="inline-flex items-center gap-2.5">
      <span className={`grid place-items-center bg-[#C7F000] font-display font-semibold text-[#0B0A0A] ${box}`}>C</span>
      <span className={`font-display font-medium tracking-tight text-white ${word}`}>Cue</span>
    </Link>
  );
}

/**
 * AuthShell — shared Cue-themed frame for all auth pages.
 * Mesh backdrop on warm near-black, Cue logo, and a near-black card.
 * Pass `aside` to render the split marketing layout (signup/login); omit it
 * for a focused centered card (signin, forgot, reset, verify).
 */
export function AuthShell({
  children,
  aside,
  maxWidth = 'max-w-md',
}: {
  children: React.ReactNode;
  aside?: React.ReactNode;
  maxWidth?: string;
}) {
  const split = Boolean(aside);

  // Centered (no aside): logo above a single card, both centered.
  if (!split) {
    return (
      <Shell>
        <div className="relative z-10 mx-auto flex min-h-screen flex-col items-center justify-center px-6 py-12">
          <div className={`w-full ${maxWidth}`}>
            <motion.div
              initial={{ opacity: 0, y: -16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE }}
              className="mb-8 text-center"
            >
              <CueLogo size="lg" />
            </motion.div>
            <Card>{children}</Card>
          </div>
        </div>
      </Shell>
    );
  }

  // Split (signup/login): a single logo header spanning the layout, then two
  // top-aligned columns — marketing aside (centered to the card) + form card.
  return (
    <Shell>
      <div className="relative z-10 mx-auto flex min-h-screen max-w-[1120px] flex-col px-6 py-10">
        <motion.div
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: EASE }}
          className="mb-10"
        >
          <CueLogo size="lg" />
        </motion.div>

        <div className="flex flex-1 items-center gap-16">
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.6, ease: EASE }}
            className="hidden flex-1 lg:block"
          >
            {aside}
          </motion.div>

          <div className="w-full lg:max-w-[440px]">
            <Card>{children}</Card>
          </div>
        </div>
      </div>
    </Shell>
  );
}

/** Mesh-backed full-screen wrapper shared by both layouts. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#0B0A0A] font-body text-white">
      <div className="fixed inset-0 z-0">
        <MeshBackdrop />
      </div>
      {children}
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.1, ease: EASE }}
      className="rounded-3xl border border-white/10 bg-[#161514]/80 p-8 shadow-[0_50px_120px_-50px_rgba(0,0,0,0.9)] backdrop-blur-xl sm:p-10"
    >
      {children}
    </motion.div>
  );
}
